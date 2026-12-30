// 影片分鏡工作室 actions：專案與固定 9 格分鏡的 CRUD、圖片 blob、範例專案種子。
// 權限：寫入只允許 owner 或 edit 角色；view/use 分享者只能讀。
// 一致性：建專案/種子/刪除用 db.batch 交易；換圖用條件更新＋失敗補償，
// blob 刪不掉時寫入 blob_cleanup 待清理清單，後續寫入會重試。
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { EXAMPLE_PROJECT, EXAMPLE_SHOTS } from "./example";
import { collectReferencedKeys, scanDeleteBlobs } from "./blobCleanupScan";

const statusSchema = z.enum(schema.PROJECT_STATUSES);
const dialogueTypeSchema = z.enum(schema.DIALOGUE_TYPES);

const projectFields = {
  title: z.string().trim().min(1, "請輸入專案標題").max(100),
  style: z.string().trim().max(100).default(""),
  durationSec: z.number().positive().max(3600).nullable().default(null),
  aspectRatio: z.string().trim().max(20).default(""),
  status: statusSchema.default("分鏡確認中"),
  titleCard: z.string().trim().max(500).default(""),
  storyStart: z.string().trim().max(2000).default(""),
  storyTurn: z.string().trim().max(2000).default(""),
  storyEnd: z.string().trim().max(2000).default(""),
  endingProps: z.string().trim().max(2000).default(""),
  invariants: z.string().trim().max(3000).default(""),
  notes: z.string().trim().max(3000).default(""),
};

const shotFields = {
  shotLabel: z.string().max(50).default(""),
  timeRange: z.string().max(50).default(""),
  composition: z.string().max(1000).default(""),
  camera: z.string().max(500).default(""),
  action: z.string().max(2000).default(""),
  continuity: z.string().max(2000).default(""),
  speed: z.string().max(1000).default(""),
  invariants: z.string().max(2000).default(""),
  dialogueSpeaker: z.string().max(100).default(""),
  dialogueText: z.string().max(1000).default(""),
  dialogueType: dialogueTypeSchema.default("無台詞"),
  silentActors: z.string().max(1000).default(""),
  soundSubtitle: z.string().max(1000).default(""),
  prompt: z.string().max(4000).default(""),
};

/** 台詞交叉驗證：畫內/畫外說話者與台詞都要填；無台詞時兩者必須清空。 */
function refineDialogue(
  args: { dialogueType: string; dialogueSpeaker: string; dialogueText: string },
  ctx: z.RefinementCtx,
) {
  if (args.dialogueType === "無台詞") {
    if (args.dialogueSpeaker.trim() || args.dialogueText.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "選「無台詞」時請清空說話者與台詞內容，避免日後切回出現舊值。",
        path: ["dialogueType"],
      });
    }
  } else {
    if (!args.dialogueSpeaker.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "有台詞時請填說話者。",
        path: ["dialogueSpeaker"],
      });
    }
    if (!args.dialogueText.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "有台詞時請填台詞內容。",
        path: ["dialogueText"],
      });
    }
  }
}

const projectSummarySchema = z.object({
  id: z.number(),
  title: z.string(),
  style: z.string(),
  durationSec: z.number().nullable(),
  aspectRatio: z.string(),
  status: statusSchema,
  filledCount: z.number(),
  isExample: z.boolean(),
  gridImageUrl: z.string().nullable(),
  version: z.number(),
  updatedAt: z.string(),
});

const projectDetailSchema = projectSummarySchema.extend({
  titleCard: z.string(),
  storyStart: z.string(),
  storyTurn: z.string(),
  storyEnd: z.string(),
  endingProps: z.string(),
  invariants: z.string(),
  notes: z.string(),
  keyframeImageUrl: z.string().nullable(),
  createdAt: z.string(),
});

const shotSchema = z.object({
  id: z.number(),
  projectId: z.number(),
  position: z.number(),
  shotLabel: z.string(),
  timeRange: z.string(),
  composition: z.string(),
  camera: z.string(),
  action: z.string(),
  continuity: z.string(),
  speed: z.string(),
  invariants: z.string(),
  dialogueSpeaker: z.string(),
  dialogueText: z.string(),
  dialogueType: dialogueTypeSchema,
  silentActors: z.string(),
  soundSubtitle: z.string(),
  prompt: z.string(),
  imageUrl: z.string().nullable(),
  filled: z.boolean(),
  version: z.number(),
});

type ProjectRow = typeof schema.projects.$inferSelect;
type ShotRow = typeof schema.shots.$inferSelect;

/**
 * 「已填」標準（明定）：核心欄位齊全才算——時間段、構圖、運鏡、動作、
 * 接續上一格、速度、本格不能變的都要有內容，且台詞完整
 *（無台詞需寫不說話者；畫內/畫外需說話者＋台詞）。
 * 只填不說話者、只改台詞類型、只上傳圖片都不算已填。
 */
function shotFilled(shot: ShotRow): boolean {
  const core = [
    shot.timeRange,
    shot.composition,
    shot.camera,
    shot.action,
    shot.continuity,
    shot.speed,
    shot.invariants,
  ];
  if (core.some((t) => t.trim().length === 0)) return false;
  if (shot.dialogueType === "無台詞") return shot.silentActors.trim().length > 0;
  return shot.dialogueSpeaker.trim().length > 0 && shot.dialogueText.trim().length > 0;
}

/** 與前端 JS trim 一致的空白集合（含全形空白 U+3000 等）。 */
const TRIM_CHARS =
  "' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(5760) || char(8192) || char(8193) || char(8194) || char(8195) || char(8196) || char(8197) || char(8198) || char(8199) || char(8200) || char(8201) || char(8202) || char(8232) || char(8233) || char(8239) || char(8287) || char(12288) || char(65279)";
function trimSql(col: string): string {
  return `trim(${col}, ${TRIM_CHARS})`;
}

/** 與 shotFilled 相同標準的 SQL 聚合，列表不載入全部 shots。 */
const filledCountSql = sql.raw(`(
  SELECT COUNT(*) FROM shots s
  WHERE s.project_id = projects.id
    AND ${trimSql("s.time_range")} <> '' AND ${trimSql("s.composition")} <> ''
    AND ${trimSql("s.camera")} <> '' AND ${trimSql("s.action")} <> ''
    AND ${trimSql("s.continuity")} <> '' AND ${trimSql("s.speed")} <> ''
    AND ${trimSql("s.invariants")} <> ''
    AND (
      (s.dialogue_type = '無台詞' AND ${trimSql("s.silent_actors")} <> '')
      OR (s.dialogue_type <> '無台詞' AND ${trimSql("s.dialogue_speaker")} <> '' AND ${trimSql("s.dialogue_text")} <> '')
    )
)`) as ReturnType<typeof sql<number>>;

/* ---------------- 權限 ---------------- */

function canWrite(ctx: Ctx): boolean {
  const viewer = ctx.viewer;
  // 無 viewer 一律拒絕寫入（與 line 貼圖工作室一致）；
  // owner 在頁面上操作必帶 viewer，不受影響。
  if (!viewer) return false;
  if (viewer.isOwner) return true;
  if (viewer.source === "peer") return viewer.role === "edit";
  if (viewer.source === "local") return viewer.onBehalfOf?.role === "edit";
  return false;
}

function requireWrite(ctx: Ctx): void {
  if (!canWrite(ctx)) {
    throw new Error("你目前是唯讀權限，無法新增、修改或刪除。請聯絡專案擁有者調整分享權限。");
  }
}

/* ---------------- 工具 ---------------- */

function randomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function blobUrl(ctx: Ctx, key: string | null): Promise<string | null> {
  if (!key) return null;
  try {
    return await ctx.blobs.getUrl(key);
  } catch {
    return null;
  }
}

async function loadProject(ctx: Ctx, id: number): Promise<ProjectRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw new Error("找不到這個專案，可能已被刪除。");
  return row;
}

async function loadShot(ctx: Ctx, id: number): Promise<ShotRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.shots).where(eq(schema.shots.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw new Error("找不到這一格分鏡，可能已被刪除。");
  return row;
}

async function runBatch(ctx: Ctx, statements: BatchItem<"sqlite">[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** 修復格數不足的既有專案：缺哪一格補哪一格到 9 格（不動既有內容）。 */
async function repairShots(ctx: Ctx, projectId?: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const statements: BatchItem<"sqlite">[] = Array.from({ length: 9 }, (_, i) =>
    db.run(sql`
      INSERT OR IGNORE INTO shots (project_id, position, shot_label, version, updated_at)
      SELECT p.id, ${i + 1}, ${`鏡${i + 1}`}, 1, ${now}
      FROM projects p
      WHERE (${projectId ?? null} IS NULL OR p.id = ${projectId ?? null})
        AND NOT EXISTS (
          SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = ${i + 1}
        )
    `),
  );
  await runBatch(ctx, statements);
}

/** 刪 blob，失敗寫入待清理清單；回傳是否已清掉。 */
async function deleteBlobTracked(ctx: Ctx, key: string, reason: string): Promise<boolean> {
  try {
    await ctx.blobs.delete(key);
    return true;
  } catch {
    const db = ctx.db<typeof schema>();
    try {
      await db
        .insert(schema.blobCleanup)
        .values({ blobKey: key, reason })
        .onConflictDoNothing();
    } catch {
      // 個別記錄寫不進：改記 scan: 前綴重掃記錄補救（之後寫入重掃該範圍），
      // 主操作不顯示失敗、不暴露 blob key。
      const match = key.match(/^(projects\/\d+\/).*/);
      if (match?.[1]) {
        await db
          .insert(schema.blobCleanup)
          .values({ blobKey: `scan:${match[1]}`, reason: `${reason}（記錄補救重掃）` })
          .onConflictDoNothing()
          .catch(() => undefined);
      }
    }
    return false;
  }
}

/** 專案目前引用的全部 image key（重掃時保留活圖，SB5-01）。 */
async function referencedImageKeys(ctx: Ctx, prefix: string): Promise<Set<string>> {
  const match = prefix.match(/^projects\/(\d+)\/$/);
  if (!match?.[1]) return new Set();
  const projectId = Number(match[1]);
  const db = ctx.db<typeof schema>();
  const projectRows = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))
    .limit(1);
  const project = projectRows[0];
  if (!project) return new Set(); // 專案已刪除：全部可清
  const shotRows = await db
    .select()
    .from(schema.shots)
    .where(eq(schema.shots.projectId, projectId));
  return collectReferencedKeys(project, shotRows);
}

/** 重試待清理清單（寫入操作開頭呼叫）。scan: 前綴列代表掃描未完成，重新掃描該 prefix。 */

const BLOB_GRACE_MS = 5 * 60 * 1000;

/**
 * 刪除前再確認引用與建立時間（W-SB6-02/03）：併發上傳的新 blob 在 DB
 * 切換前不在引用清單快照內，建立時間太新先跳過保留重掃；已被引用不刪。
 */
async function guardedDelete(ctx: Ctx, key: string, prefix: string): Promise<boolean | "skip"> {
  const referenced = await referencedImageKeys(ctx, prefix);
  if (referenced.has(key)) return "skip";
  let meta;
  try {
    meta = await ctx.blobs.head(key);
  } catch {
    return "skip"; // head 失敗無法確認建立時間，保留重掃不直接刪（W-SB7-03）
  }
  if (meta === null) return "skip"; // list 有、head 無：不一致，保留一輪再確認（W-SB9-03）
  if (Date.now() - meta.createdAtMs < BLOB_GRACE_MS) return "skip";
  return deleteBlobTracked(ctx, key, "待清理重掃");
}

/**
 * 分區掃描（W-SB6-01）：list 無游標分頁，第一頁全活圖無法推進；
 * 以 grid-/keyframe-/shot- 子前綴分區掃描（每區至多一張活圖），
 * 後頁孤兒掃得到、待清理能清零。根掃描補未知命名，其 incomplete
 * 若僅因活圖頁且分區已涵蓋，不視為未完成；寬限期 skip 仍保留重掃。
 */
async function scanProjectPrefix(ctx: Ctx, prefix: string) {
  const keepKeys = await referencedImageKeys(ctx, prefix);
  const projectId = Number(prefix.match(/^projects\/(\d+)\/$/)?.[1] ?? NaN);
  const db = ctx.db<typeof schema>();
  const shotIds = Number.isFinite(projectId)
    ? (await db
        .select({ id: schema.shots.id })
        .from(schema.shots)
        .where(eq(schema.shots.projectId, projectId))
        .catch(() => [])).map((row) => row.id)
    : [];
  // shot-<shotId>- 細分：每區至多一張活圖，list 頁再小也能推進（W-SB7-01）；
  // 專案已刪除查不到 shot id 時退回 shot- 根掃描（無活圖，刪除可推進）。
  const partitionIds = [...new Set([...shotIds, 1, 2, 3, 4, 5, 6, 7, 8, 9])];
  const partitions = [
    `${prefix}grid-`,
    `${prefix}keyframe-`,
    ...(shotIds.length > 0
      ? partitionIds.map((id) => `${prefix}shot-${id}-`)
      : [`${prefix}shot-`]),
  ];
  let deleted = 0;
  let failed = 0;
  let scanFailed = false;
  let scanIncomplete = false;
  // 成本控制（W-SB8-01）：先根 list 一次，只掃有列出 key 的分區；
  // 根 list 達 12 筆（超過活圖上限 11）可能被分頁截斷時全分區掃描。無待清理時
  // processCleanup 本就因 blob_cleanup 無列而略過。
  const rootListed = await ctx.blobs.list(prefix).catch(() => null);
  // 有 scan 待清理就全分區掃描，不依賴根 list 門檻（W-SB10-01）；
  // 成本由「無待清理列不掃描」控制。
  const activePartitions = partitions;
  const deletedKeys = new Set<string>();
  for (const part of activePartitions) {
    const scan = await scanDeleteBlobs({
      list: async () => (await ctx.blobs.list(part)).map((item) => item.key),
      deleteOne: async (key) => {
        const result = await guardedDelete(ctx, key, prefix);
        if (result === true) deletedKeys.add(key);
        return result;
      },
      keepKeys,
    });
    deleted += scan.deleted;
    failed += scan.failed;
    scanFailed = scanFailed || scan.scanFailed;
    scanIncomplete = scanIncomplete || scan.scanIncomplete;
  }
  let rootListUsed = false;
  const root = await scanDeleteBlobs({
    list: async () => {
      if (!rootListUsed && rootListed !== null) {
        rootListUsed = true;
        return rootListed.map((item) => item.key).filter((key) => !deletedKeys.has(key));
      }
      return (await ctx.blobs.list(prefix)).map((item) => item.key);
    },
    deleteOne: (key) => guardedDelete(ctx, key, prefix),
    keepKeys,
  });
  deleted += root.deleted;
  failed += root.failed;
  scanFailed = scanFailed || root.scanFailed;
  if (root.scanIncomplete && root.failed === 0 && !scanIncomplete) {
    const listed = await ctx.blobs.list(prefix).catch(() => []);
    const uncovered = listed.filter(
      (item) =>
        !partitions.some((part) => item.key.startsWith(part)) &&
        !keepKeys.has(item.key) &&
        Date.now() - item.createdAtMs >= BLOB_GRACE_MS,
    );
    if (uncovered.length > 0) scanIncomplete = true;
  } else {
    scanIncomplete = scanIncomplete || root.scanIncomplete;
  }
  return { deleted, failed, scanFailed, scanIncomplete };
}

async function processCleanup(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.blobCleanup).limit(20).catch(() => []);
  const ordered = [...rows].sort((a, b) =>
    a.blobKey.startsWith("scan:") === b.blobKey.startsWith("scan:") ? 0 : a.blobKey.startsWith("scan:") ? -1 : 1,
  );
  const scannedPrefixes: string[] = [];
  for (const row of ordered) {
    // 已被 scan 重掃涵蓋的個別 key 不重複嘗試（scan 成功會清掉，失敗已記錄）。
    if (
      !row.blobKey.startsWith("scan:") &&
      scannedPrefixes.some((prefix) => row.blobKey.startsWith(prefix))
    ) {
      continue;
    }
    try {
      if (row.blobKey.startsWith("scan:")) {
        const prefix = row.blobKey.slice("scan:".length);
        if (row.attempts >= 10) {
          // 長期不一致（head null 等）上限策略（W-SB10-03）：轉個別 key 待清理後清 scan 列。
          const keep = await referencedImageKeys(ctx, prefix);
          const listed = await ctx.blobs.list(prefix).catch(() => null);
          if (listed === null) continue; // list 失敗保留 scan 列重試，不遺失
          let converted = true;
          for (const item of listed) {
            if (!keep.has(item.key)) {
              const ok = await db
                .insert(schema.blobCleanup)
                .values({ blobKey: item.key, reason: "scan 上限轉個別待清理" })
                .onConflictDoNothing()
                .then(() => true)
                .catch(() => false);
              if (!ok) converted = false;
            }
          }
          if (converted) {
            await db.delete(schema.blobCleanup).where(eq(schema.blobCleanup.blobKey, row.blobKey));
          }
          continue;
        }
        const scan = await scanProjectPrefix(ctx, prefix);
        scannedPrefixes.push(prefix);
        if (!scan.scanFailed && !scan.scanIncomplete && scan.failed === 0) {
          await db.delete(schema.blobCleanup).where(eq(schema.blobCleanup.blobKey, row.blobKey));
        } else {
          await db
            .update(schema.blobCleanup)
            .set({ attempts: row.attempts + 1 })
            .where(eq(schema.blobCleanup.blobKey, row.blobKey));
        }
        continue;
      }
      const projectPrefix = row.blobKey.match(/^projects\/\d+\//)?.[0];
      if (projectPrefix) {
        const referenced = await referencedImageKeys(ctx, projectPrefix);
        if (referenced.has(row.blobKey)) {
          await db.delete(schema.blobCleanup).where(eq(schema.blobCleanup.blobKey, row.blobKey));
          continue;
        }
        let meta = null;
        let headFailed = false;
        try {
          meta = await ctx.blobs.head(row.blobKey);
        } catch {
          headFailed = true;
        }
        if ((headFailed && row.attempts < 20) || (meta && Date.now() - meta.createdAtMs < BLOB_GRACE_MS)) {
          await db
            .update(schema.blobCleanup)
            .set({ attempts: row.attempts + 1 })
            .where(eq(schema.blobCleanup.blobKey, row.blobKey));
          continue;
        }
      }
      if (projectPrefix) {
        const latest = await referencedImageKeys(ctx, projectPrefix);
        if (latest.has(row.blobKey)) {
          await db.delete(schema.blobCleanup).where(eq(schema.blobCleanup.blobKey, row.blobKey));
          continue;
        }
      }
      await ctx.blobs.delete(row.blobKey);
      await db.delete(schema.blobCleanup).where(eq(schema.blobCleanup.blobKey, row.blobKey));
    } catch {
      await db
        .update(schema.blobCleanup)
        .set({ attempts: row.attempts + 1 })
        .where(eq(schema.blobCleanup.blobKey, row.blobKey))
        .catch(() => undefined);
    }
  }
}

async function pendingCleanupCount(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.blobCleanup)
    .catch(() => [{ n: 0 }]);
  return rows[0]?.n ?? 0;
}

/* ---------------- 範例種子 ----------------
 * 行為明定：範例只種一次（app_meta.example_seeded 旗標）；
 * 使用者刪除範例後不會補回。全新 DB 第一次 listProjects（owner/edit）自動種入；
 * 唯讀分享者開啟不會觸發寫入，無 viewer 拒寫。
 */
async function ensureExample(ctx: Ctx): Promise<{ created: boolean; projectId: number | null }> {
  const db = ctx.db<typeof schema>();
  const meta = await db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, "example_seeded"))
    .limit(1);
  const existing = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.isExample, 1))
    .limit(1);
  const found = existing[0];
  if (meta[0]) return { created: false, projectId: found?.id ?? null };
  if (found) {
    await db
      .insert(schema.appMeta)
      .values({ key: "example_seeded", value: "1" })
      .onConflictDoNothing();
    return { created: false, projectId: found.id };
  }
  const token = `example-${randomToken()}`;
  const now = Date.now();
  const statements: BatchItem<"sqlite">[] = [
    db.insert(schema.appMeta).values({ key: "example_seeded", value: "1" }),
    db.insert(schema.projects).values({
      ...EXAMPLE_PROJECT,
      isExample: 1,
      createToken: token,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    }),
    ...EXAMPLE_SHOTS.map((shot, i) =>
      db.run(sql`
        INSERT INTO shots (
          project_id, position, shot_label, time_range, composition, camera,
          action, continuity, speed, invariants, dialogue_speaker, dialogue_text,
          dialogue_type, silent_actors, sound_subtitle, prompt, version, updated_at
        )
        SELECT id, ${i + 1}, ${shot.shotLabel}, ${shot.timeRange}, ${shot.composition},
          ${shot.camera}, ${shot.action}, ${shot.continuity}, ${shot.speed},
          ${shot.invariants}, ${shot.dialogueSpeaker}, ${shot.dialogueText},
          ${shot.dialogueType}, ${shot.silentActors}, ${shot.soundSubtitle},
          ${shot.prompt}, 1, ${now}
        FROM projects WHERE create_token = ${token}
      `),
    ),
  ];
  try {
    await runBatch(ctx, statements);
  } catch {
    // 併發種子：另一邊已種好（旗標/範例 unique 擋下這邊，交易整批回滾）。
    const again = await db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.isExample, 1))
      .limit(1);
    if (again[0]) return { created: false, projectId: again[0].id };
    throw new Error("建立範例專案失敗，請重新整理再試。");
  }
  const inserted = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.createToken, token))
    .limit(1);
  return { created: true, projectId: inserted[0]?.id ?? null };
}

/* ---------------- 圖片驗證（magic bytes＋尺寸） ---------------- */

const IMAGE_MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_EDGE = 8000;
const MAX_IMAGE_PIXELS = 40_000_000;
export function oversizeMessage(format: string, w: number, h: number): string {
  return `${format} 超過上限：長邊 ${MAX_IMAGE_EDGE}px、像素 ${MAX_IMAGE_PIXELS.toLocaleString()}（目前 ${w}×${h}），請縮小尺寸再上傳。`;
}


function decodeBase64(data: string): Uint8Array {
  const compact = data.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new Error("圖片資料格式不正確（base64 無效），請重新上傳。");
  }
  let binary: string;
  try {
    binary = atob(compact);
  } catch {
    throw new Error("圖片資料格式不正確（base64 解碼失敗），請重新上傳。");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function readU16LE(b: Uint8Array, o: number): number {
  return (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
}
function readU16BE(b: Uint8Array, o: number): number {
  return ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
}
function readU32BE(b: Uint8Array, o: number): number {
  return (((b[o] ?? 0) << 24) | ((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0)) >>> 0;
}

/** 從檔頭解析寬高；解析不到回 null（交由 magic bytes 把關）。 */
function imageDimensions(bytes: Uint8Array, mime: string): { w: number; h: number } | null {
  if (mime === "image/png" && bytes.length >= 24) {
    return { w: readU32BE(bytes, 16), h: readU32BE(bytes, 20) };
  }
  if (mime === "image/gif" && bytes.length >= 10) {
    return { w: readU16LE(bytes, 6), h: readU16LE(bytes, 8) };
  }
  if (mime === "image/webp" && bytes.length >= 30) {
    const kind = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
    if (kind === "VP8X") {
      const w = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
      const h = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));
      return { w, h };
    }
    if (kind === "VP8L" && bytes.length >= 25) {
      const bits =
        (bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24);
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (kind === "VP8 " && bytes.length >= 30) {
      return { w: readU16LE(bytes, 26) & 0x3fff, h: readU16LE(bytes, 28) & 0x3fff };
    }
    return null;
  }
  if (mime === "image/jpeg") {
    let o = 2;
    while (o + 9 < bytes.length) {
      if (bytes[o] !== 0xff) return null;
      const marker = bytes[o + 1] ?? 0;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: readU16BE(bytes, o + 5), w: readU16BE(bytes, o + 7) };
      }
      const len = readU16BE(bytes, o + 2);
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  return null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = (CRC_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 串流 inflate 並計數，超過上限立即中止（防解壓炸彈）。 */
async function inflateZlibCapped(data: Uint8Array, cap: number): Promise<number | null> {
  try {
    const stream = new Blob([data.slice().buffer as ArrayBuffer])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    const reader = stream.getReader();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value?.length ?? 0;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
    }
    return total;
  } catch {
    return null;
  }
}


/** GIF LZW 解碼驗證：code stream 必須能解出恰好 expectedPixels 個像素。 */
function validateGifLzw(data: Uint8Array, minCodeSize: number, expectedPixels: number): boolean {
  if (minCodeSize < 2 || minCodeSize > 8 || expectedPixels <= 0) return false;
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let table: number[][] = [];
  const resetTable = () => {
    table = Array.from({ length: clearCode }, (_, i) => [i]);
    table.push([], []); // clear / eoi placeholders
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };
  resetTable();
  let bitPos = 0;
  const readCode = (): number | null => {
    const bytePos = Math.floor(bitPos / 8);
    if (bytePos >= data.length) return null;
    let value = 0;
    for (let i = 0; i < codeSize; i++) {
      const bitIndex = bitPos + i;
      const byte = data[Math.floor(bitIndex / 8)] ?? 0;
      if ((byte >> (bitIndex % 8)) & 1) value |= 1 << i;
    }
    bitPos += codeSize;
    return value;
  };
  let prev: number[] | null = null;
  let pixels = 0;
  for (;;) {
    const code = readCode();
    if (code === null) return false;
    if (code === clearCode) {
      resetTable();
      prev = null;
      continue;
    }
    if (code === eoiCode) break;
    let entry: number[];
    if (prev === null) {
      const first = table[code];
      if (!first) return false;
      entry = first;
    } else if (code < nextCode && table[code]) {
      entry = table[code] as number[];
    } else if (code === nextCode) {
      entry = [...prev, prev[0] ?? 0];
    } else {
      return false;
    }
    pixels += entry.length;
    if (pixels > expectedPixels) return false;
    if (prev !== null && nextCode < 4096) {
      table[nextCode] = [...prev, entry[0] ?? 0];
      nextCode++;
      if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
    }
    prev = entry;
  }
  return pixels === expectedPixels;
}

/**
 * 結構深驗證：PNG chunk CRC＋IDAT inflate 尺寸、JPEG segment/entropy 掃描、
 * GIF block 結構、WebP chunk 結構。完整像素解碼由 client 上傳前執行。
 */
async function validateImageStructure(bytes: Uint8Array, mime: string): Promise<void> {
  const bad = () => {
    throw new Error("圖片結構不完整或已損壞，請換一張完整的圖片再上傳。");
  };
  if (mime === "image/png") {
    let o = 8;
    let seenIhdr = false;
    let seenIend = false;
    const idatParts: Uint8Array[] = [];
    let width = 0;
    let height = 0;
    let bitDepth = 8;
    let colorType = 6;
    let interlace = 0;
    while (o + 12 <= bytes.length) {
      const len = readU32BE(bytes, o);
      const type = String.fromCharCode(bytes[o + 4] ?? 0, bytes[o + 5] ?? 0, bytes[o + 6] ?? 0, bytes[o + 7] ?? 0);
      if (o + 12 + len > bytes.length) bad();
      const expectedCrc = readU32BE(bytes, o + 8 + len);
      if (crc32(bytes, o + 4, o + 8 + len) !== expectedCrc) bad();
      if (!seenIhdr && type !== "IHDR") bad();
      if (type === "IHDR") {
        if (len !== 13) bad();
        width = readU32BE(bytes, o + 8);
        height = readU32BE(bytes, o + 12);
        bitDepth = bytes[o + 16] ?? 0;
        colorType = bytes[o + 17] ?? 0;
        interlace = bytes[o + 20] ?? 0;
        seenIhdr = true;
      }
      if (type === "IDAT") idatParts.push(bytes.slice(o + 8, o + 8 + len));
      if (type === "IEND") {
        seenIend = true;
        break;
      }
      o += 12 + len;
    }
    if (!seenIhdr || !seenIend || idatParts.length === 0) bad();
    const idat = new Uint8Array(idatParts.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of idatParts) {
      idat.set(part, offset);
      offset += part.length;
    }
    // 先查尺寸上限再 inflate，串流計數上限中止。
    if (width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE || width * height > MAX_IMAGE_PIXELS) {
      throw new Error(
        oversizeMessage("PNG", width, height),
      );
    }
    const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
    const rowBytes = (w: number) => Math.ceil((w * channels * bitDepth) / 8);
    let expected: number;
    if (interlace === 1) {
      // Adam7 七個 pass 的原始資料量
      const passes: Array<[number, number, number, number]> = [
        [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
        [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
      ];
      expected = 0;
      for (const [x0, y0, dx, dy] of passes) {
        const pw = Math.max(0, Math.ceil((width - x0) / dx));
        const ph = Math.max(0, Math.ceil((height - y0) / dy));
        if (pw > 0 && ph > 0) expected += ph * (1 + rowBytes(pw));
      }
    } else {
      expected = height * (1 + rowBytes(width));
    }
    const rawLength = await inflateZlibCapped(idat, expected);
    if (rawLength === null || rawLength !== expected) bad();
  } else if (mime === "image/jpeg") {
    let o = 2;
    let seenSof = false;
    let seenSos = false;
    let seenEoi = false;
    while (o + 2 <= bytes.length) {
      if (bytes[o] !== 0xff) bad();
      let marker = bytes[o + 1] ?? 0;
      while (marker === 0xff) {
        o++;
        marker = bytes[o + 1] ?? 0;
      }
      if (marker === 0xd9) {
        seenEoi = true;
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        o += 2;
        continue;
      }
      const len = readU16BE(bytes, o + 2);
      if (len < 2 || o + 2 + len > bytes.length) bad();
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        seenSof = true;
      }
      o += 2 + len;
      if (marker === 0xda) {
        if (!seenSof) bad();
        seenSos = true;
        // entropy 掃描：FF00 是跳脫、FFD0-D7 是 restart，其餘 FFxx 是下一個 marker。
        while (o + 1 < bytes.length) {
          if (bytes[o] === 0xff) {
            const next = bytes[o + 1] ?? 0;
            if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
              o += 2;
              continue;
            }
            break;
          }
          o++;
        }
      }
    }
    if (!seenSof || !seenSos || !seenEoi) bad();
  } else if (mime === "image/gif") {
    if (bytes.length < 14) bad();
    let o = 13;
    const packed = bytes[10] ?? 0;
    if (packed & 0x80) o += 3 * 2 ** ((packed & 0x07) + 1);
    let images = 0;
    let totalPixels = 0;
    let seenTrailer = false;
    const skipSubBlocks = () => {
      while (o < bytes.length) {
        const size = bytes[o] ?? 0;
        o++;
        if (size === 0) return;
        o += size;
        if (o > bytes.length) bad();
      }
      bad();
    };
    while (o < bytes.length) {
      const introducer = bytes[o] ?? 0;
      o++;
      if (introducer === 0x3b) {
        seenTrailer = true;
        break;
      }
      if (introducer === 0x21) {
        o++; // extension label
        skipSubBlocks();
      } else if (introducer === 0x2c) {
        if (o + 9 > bytes.length) bad();
        const imgPacked = bytes[o + 8] ?? 0;
        const imgW = readU16LE(bytes, o + 4);
        const imgH = readU16LE(bytes, o + 6);
        o += 9;
        if (imgPacked & 0x80) o += 3 * 2 ** ((imgPacked & 0x07) + 1);
        const minCodeSize = bytes[o] ?? 0;
        o++;
        // 先擋大幀與總量上限，再收集 sub-blocks 做 LZW 驗證（W-SB6-04）。
        if (imgW > MAX_IMAGE_EDGE || imgH > MAX_IMAGE_EDGE || imgW * imgH > MAX_IMAGE_PIXELS) {
          throw new Error(
            oversizeMessage("GIF 單幀", imgW, imgH),
          );
        }
        totalPixels += imgW * imgH;
        if (images >= 200) {
          throw new Error(`GIF 幀數超過上限 200 幀（目前至少 ${images + 1} 幀），請減少幀數再上傳。`);
        }
        if (totalPixels > MAX_IMAGE_PIXELS) {
          throw new Error(
            `GIF 總像素超過上限 ${MAX_IMAGE_PIXELS.toLocaleString()}（目前 ${totalPixels.toLocaleString()}），請縮小尺寸或減少幀數再上傳。`,
          );
        }
        const chunks: Uint8Array[] = [];
        let dataLength = 0;
        while (o < bytes.length) {
          const size = bytes[o] ?? 0;
          o++;
          if (size === 0) break;
          if (o + size > bytes.length) bad();
          chunks.push(bytes.subarray(o, o + size));
          dataLength += size;
          o += size;
        }
        const data = new Uint8Array(dataLength);
        let writeAt = 0;
        for (const chunk of chunks) {
          data.set(chunk, writeAt);
          writeAt += chunk.length;
        }
        if (!validateGifLzw(data, minCodeSize, imgW * imgH)) bad();
        images++;
      } else {
        bad();
      }
    }
    if (!seenTrailer || images === 0) bad();
  } else if (mime === "image/webp") {
    const riffSize =
      (bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8) | ((bytes[6] ?? 0) << 16) | ((bytes[7] ?? 0) << 24);
    if (riffSize + 8 > bytes.length) bad();
    let o = 12;
    let seenImageChunk = false;
    while (o + 8 <= riffSize + 8) {
      const type = String.fromCharCode(bytes[o] ?? 0, bytes[o + 1] ?? 0, bytes[o + 2] ?? 0, bytes[o + 3] ?? 0);
      const size =
        (bytes[o + 4] ?? 0) | ((bytes[o + 5] ?? 0) << 8) | ((bytes[o + 6] ?? 0) << 16) | ((bytes[o + 7] ?? 0) << 24);
      if (o + 8 + size > riffSize + 8) bad();
      if (type === "VP8 " || type === "VP8L" || type === "VP8X" || type === "ANIM") {
        seenImageChunk = true;
      }
      o += 8 + size + (size % 2);
    }
    if (!seenImageChunk) bad();
  }
}

export async function validateImage(bytes: Uint8Array, declaredMime: string): Promise<string> {
  if (bytes.length === 0) throw new Error("圖片內容是空的，請換一張再試。");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("圖片太大（上限 12MB），請縮小後再上傳。");
  const actual = sniffImageMime(bytes);
  if (!actual) {
    throw new Error("這不是支援的圖片內容（只接受 JPG、PNG、WebP、GIF），請換一張再試。");
  }
  if (actual !== declaredMime) {
    throw new Error("圖片內容與宣告的格式不一致，請重新上傳原始圖片檔。");
  }
  await validateImageStructure(bytes, actual);
  const dims = imageDimensions(bytes, actual);
  if (!dims) {
    throw new Error("圖片檔頭損壞或尺寸無法驗證，請換一張完整的圖片再上傳。");
  }
  if (dims) {
    if (dims.w <= 0 || dims.h <= 0) throw new Error("圖片尺寸讀取失敗，請換一張再試。");
    if (dims.w > MAX_IMAGE_EDGE || dims.h > MAX_IMAGE_EDGE || dims.w * dims.h > MAX_IMAGE_PIXELS) {
      throw new Error(
        oversizeMessage(actual === "image/jpeg" ? "JPEG" : actual === "image/webp" ? "WebP" : "圖片", dims.w, dims.h),
      );
    }
  }
  return actual;
}

/* ---------------- Actions ---------------- */

export const Actions = {
  listProjects: defineAction({
    description: "列出所有分鏡專案（最近更新在前），含已填格數與狀態；全新資料庫會自動種入範例專案一次。",
    request: z.object({}),
    response: z.object({ projects: z.array(projectSummarySchema) }),
    async handler(ctx) {
      // 種子是寫入：只有 owner/edit 觸發（無 viewer 拒寫），唯讀分享者不寫入。
      if (canWrite(ctx)) {
        await ensureExample(ctx);
        await repairShots(ctx);
        await processCleanup(ctx);
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.projects.id,
          title: schema.projects.title,
          style: schema.projects.style,
          durationSec: schema.projects.durationSec,
          aspectRatio: schema.projects.aspectRatio,
          status: schema.projects.status,
          isExample: schema.projects.isExample,
          gridImageKey: schema.projects.gridImageKey,
          version: schema.projects.version,
          updatedAt: schema.projects.updatedAt,
          filledCount: filledCountSql,
        })
        .from(schema.projects)
        .orderBy(desc(schema.projects.updatedAt), desc(schema.projects.id));
      const projects = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          title: row.title,
          style: row.style,
          durationSec: row.durationSec,
          aspectRatio: row.aspectRatio,
          status: row.status,
          filledCount: row.filledCount,
          isExample: row.isExample === 1,
          gridImageUrl: await blobUrl(ctx, row.gridImageKey),
          version: row.version,
          updatedAt: row.updatedAt.toISOString(),
        })),
      );
      return { projects };
    },
  }),

  getProject: defineAction({
    description: "取得單一專案的全部欄位與 9 格分鏡（含圖片網址與版本號）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ project: projectDetailSchema, shots: z.array(shotSchema) }),
    async handler(ctx, args) {
      if (canWrite(ctx)) await repairShots(ctx, args.id);
      const db = ctx.db<typeof schema>();
      const row = await loadProject(ctx, args.id);
      const shotRows = await db
        .select()
        .from(schema.shots)
        .where(eq(schema.shots.projectId, args.id))
        .orderBy(asc(schema.shots.position));
      const shots = await Promise.all(
        shotRows.map(async (s) => ({
          id: s.id,
          projectId: s.projectId,
          position: s.position,
          shotLabel: s.shotLabel,
          timeRange: s.timeRange,
          composition: s.composition,
          camera: s.camera,
          action: s.action,
          continuity: s.continuity,
          speed: s.speed,
          invariants: s.invariants,
          dialogueSpeaker: s.dialogueSpeaker,
          dialogueText: s.dialogueText,
          dialogueType: s.dialogueType,
          silentActors: s.silentActors,
          soundSubtitle: s.soundSubtitle,
          prompt: s.prompt,
          imageUrl: await blobUrl(ctx, s.imageKey),
          filled: shotFilled(s),
          version: s.version,
        })),
      );
      return {
        project: {
          id: row.id,
          title: row.title,
          style: row.style,
          durationSec: row.durationSec,
          aspectRatio: row.aspectRatio,
          status: row.status,
          filledCount: shotRows.filter(shotFilled).length,
          isExample: row.isExample === 1,
          gridImageUrl: await blobUrl(ctx, row.gridImageKey),
          keyframeImageUrl: await blobUrl(ctx, row.keyframeImageKey),
          titleCard: row.titleCard,
          storyStart: row.storyStart,
          storyTurn: row.storyTurn,
          storyEnd: row.storyEnd,
          endingProps: row.endingProps,
          invariants: row.invariants,
          notes: row.notes,
          version: row.version,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
        shots,
      };
    },
  }),

  createProject: defineAction({
    description: "新增專案，並在同一交易內自動產生 9 格空白分鏡（owner/edit 限定）。",
    request: z.object(projectFields),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      requireWrite(ctx);
      await processCleanup(ctx);
      const db = ctx.db<typeof schema>();
      const token = `create-${randomToken()}`;
      const now = Date.now();
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.projects).values({
          ...args,
          createToken: token,
          createdAt: new Date(now),
          updatedAt: new Date(now),
        }),
        ...Array.from({ length: 9 }, (_, i) =>
          db.run(sql`
            INSERT INTO shots (project_id, position, shot_label, version, updated_at)
            SELECT id, ${i + 1}, ${`鏡${i + 1}`}, 1, ${now}
            FROM projects WHERE create_token = ${token}
          `),
        ),
      ];
      await runBatch(ctx, statements);
      const inserted = await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.createToken, token))
        .limit(1);
      const row = inserted[0];
      if (!row) throw new Error("新增專案失敗，請再試一次。");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateProject: defineAction({
    description: "更新專案欄位（需帶 expectedVersion 做衝突檢查；owner/edit 限定）。",
    request: z.object({
      id: z.number().int().positive(),
      expectedVersion: z.number().int().positive(),
      ...projectFields,
    }),
    response: z.object({ ok: z.literal(true), version: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; version: number }> {
      requireWrite(ctx);
      const db = ctx.db<typeof schema>();
      const { id, expectedVersion, ...fields } = args;
      const updated = await db
        .update(schema.projects)
        .set({ ...fields, version: expectedVersion + 1, updatedAt: new Date() })
        .where(and(eq(schema.projects.id, id), eq(schema.projects.version, expectedVersion)))
        .returning();
      if (!updated[0]) {
        await loadProject(ctx, id); // 不存在會在這裡丟「找不到」
        throw new Error("專案已被其他裝置或分頁更新，你的修改沒有存入。請重新載入後再改一次。");
      }
      ctx.invalidateQueries();
      return { ok: true, version: expectedVersion + 1 };
    },
  }),

  deleteProject: defineAction({
    description: "刪除專案，連同 9 格分鏡與所有上傳圖片一併刪除，不可復原（owner/edit 限定）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), pendingCleanup: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; pendingCleanup: number }> {
      requireWrite(ctx);
      await processCleanup(ctx);
      const row = await loadProject(ctx, args.id);
      const db = ctx.db<typeof schema>();
      const shotRows = await db
        .select()
        .from(schema.shots)
        .where(eq(schema.shots.projectId, args.id));
      const keys = [
        row.gridImageKey,
        row.keyframeImageKey,
        ...shotRows.map((s) => s.imageKey),
      ].filter((k): k is string => k != null);
      await runBatch(ctx, [
        db.delete(schema.shots).where(eq(schema.shots.projectId, args.id)),
        db.delete(schema.projects).where(eq(schema.projects.id, args.id)),
      ]);
      // 刪列後分頁掃描該專案的 blob：逐批刪除 list 回傳項目（包含已知
      // keys）後再掃描，直到掃不到為止；同時上傳在讀 keys 後、刪列前完成
      // 切換的新圖也會被掃到。刪除失敗記錄待清理並繼續掃下一批。
      const scan = await scanProjectPrefix(ctx, `projects/${args.id}/`);
      // 已知 keys 若不在掃描範圍內（例如掃描失敗），也逐一嘗試清理。
      let failed = scan.failed + (scan.scanFailed ? 1 : 0) + (scan.scanIncomplete ? 1 : 0);
      if (scan.scanIncomplete || scan.scanFailed) {
        // 記錄掃描未完成，之後的寫入會重新掃描該專案 prefix 清理孤兒。
        await db
          .insert(schema.blobCleanup)
          .values({
            blobKey: `scan:projects/${args.id}/`,
            reason: "刪除專案後掃描未完成，待重掃",
          })
          .onConflictDoNothing()
          .catch(() => undefined);
      }
      if (scan.scanFailed) {
        for (const key of keys) {
          if (!(await deleteBlobTracked(ctx, key, "刪除專案後清理圖片（掃描失敗）"))) failed++;
        }
      }
      ctx.invalidateQueries();
      return { ok: true, pendingCleanup: Math.max(failed, await pendingCleanupCount(ctx)) };
    },
  }),

  updateShot: defineAction({
    description: "更新單格分鏡的全部欄位（需帶 expectedVersion；台詞交叉驗證；owner/edit 限定）。",
    request: z
      .object({
        id: z.number().int().positive(),
        expectedVersion: z.number().int().positive(),
        ...shotFields,
      })
      .superRefine(refineDialogue),
    response: z.object({ ok: z.literal(true), version: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; version: number }> {
      requireWrite(ctx);
      const db = ctx.db<typeof schema>();
      const { id, expectedVersion, ...fields } = args;
      const now = Date.now();
      // 交易內：條件更新該格＋（成功時才）更新專案時間。
      const results = await db.batch([
        db
          .update(schema.shots)
          .set({ ...fields, version: expectedVersion + 1, updatedAt: new Date(now) })
          .where(and(eq(schema.shots.id, id), eq(schema.shots.version, expectedVersion)))
          .returning(),
        db.run(sql`
          UPDATE projects SET updated_at = ${now}
          WHERE id = (SELECT project_id FROM shots WHERE id = ${id} AND version = ${expectedVersion + 1})
        `),
      ]);
      const updated = results[0] as unknown[];
      if (!updated[0]) {
        await loadShot(ctx, id);
        throw new Error("這一格已被其他裝置或分頁更新，你的修改沒有存入。請重新載入後再改一次。");
      }
      ctx.invalidateQueries();
      return { ok: true, version: expectedVersion + 1 };
    },
  }),

  uploadImage: defineAction({
    description:
      "上傳圖片到專案的九宮格分鏡圖、乾淨關鍵畫面，或某一格的畫面圖（base64；驗證實際內容；owner/edit 限定）。",
    request: z.object({
      target: z.enum(["grid", "keyframe", "shot"]),
      projectId: z.number().int().positive(),
      shotId: z.number().int().positive().nullable().default(null),
      dataBase64: z.string().min(1).max(16_000_000),
      mimeType: z.string().max(100),
    }),
    response: z.object({
      ok: z.literal(true),
      imageUrl: z.string().nullable(),
      pendingCleanup: z.number(),
    }),
    async handler(ctx, args): Promise<{ ok: true; imageUrl: string | null; pendingCleanup: number }> {
      requireWrite(ctx);
      await processCleanup(ctx);
      if (!IMAGE_MIME_EXT[args.mimeType]) throw new Error("只支援 JPG、PNG、WebP、GIF 圖片。");
      const bytes = decodeBase64(args.dataBase64);
      const mime = await validateImage(bytes, args.mimeType);
      const ext = IMAGE_MIME_EXT[mime] ?? "bin";
      const project = await loadProject(ctx, args.projectId);
      const db = ctx.db<typeof schema>();
      let shot: ShotRow | undefined;
      if (args.target === "shot") {
        if (args.shotId == null) throw new Error("缺少要上傳的分鏡格。");
        shot = await loadShot(ctx, args.shotId);
        if (shot.projectId !== args.projectId) {
          throw new Error("找不到這一格分鏡，可能已被刪除。");
        }
      }
      const oldKey =
        args.target === "grid"
          ? project.gridImageKey
          : args.target === "keyframe"
            ? project.keyframeImageKey
            : (shot?.imageKey ?? null);
      const key =
        args.target === "shot"
          ? `projects/${args.projectId}/shot-${args.shotId}-${Date.now()}-${randomToken()}.${ext}`
          : `projects/${args.projectId}/${args.target}-${Date.now()}-${randomToken()}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: mime });
      // 條件更新：舊 key 沒被別人換掉、專案/格子還在，才指向新圖。
      let updatedCount = 0;
      try {
        if (args.target === "grid" || args.target === "keyframe") {
          const column =
            args.target === "grid" ? schema.projects.gridImageKey : schema.projects.keyframeImageKey;
          const updated = await db
            .update(schema.projects)
            .set(
              args.target === "grid"
                ? { gridImageKey: key, version: project.version + 1, updatedAt: new Date() }
                : { keyframeImageKey: key, version: project.version + 1, updatedAt: new Date() },
            )
            .where(
              and(
                eq(schema.projects.id, args.projectId),
                eq(schema.projects.version, project.version),
                oldKey == null ? isNull(column) : eq(column, oldKey),
              ),
            )
            .returning();
          updatedCount = updated.length;
        } else if (shot) {
          // 交易內：條件更新該格圖片＋（成功時才）更新專案 updated_at，
          // 列表排序即時且失敗整批回滾，不吞錯誤。
          const now = Date.now();
          const results = await db.batch([
            db
              .update(schema.shots)
              .set({ imageKey: key, version: shot.version + 1, updatedAt: new Date(now) })
              .where(
                and(
                  eq(schema.shots.id, shot.id),
                  eq(schema.shots.version, shot.version),
                  oldKey == null ? isNull(schema.shots.imageKey) : eq(schema.shots.imageKey, oldKey),
                ),
              )
              .returning(),
            db.run(sql`
              UPDATE projects SET updated_at = ${now}
              WHERE id = ${args.projectId}
                AND EXISTS (SELECT 1 FROM shots WHERE id = ${shot.id} AND version = ${shot.version + 1} AND image_key = ${key})
            `),
          ]);
          updatedCount = (results[0] as unknown[]).length;
        }
      } catch (e) {
        await deleteBlobTracked(ctx, key, "上傳寫入失敗後清理新圖");
        throw e;
      }
      if (updatedCount === 0) {
        await deleteBlobTracked(ctx, key, "上傳衝突後清理新圖");
        throw new Error("圖片剛被其他裝置或分頁更換（或專案已刪除），這次上傳沒有存入，請重新整理後再試。");
      }
      let pendingCleanup = 0;
      if (oldKey && oldKey !== key) {
        if (!(await deleteBlobTracked(ctx, oldKey, "換圖後清理舊圖"))) {
          pendingCleanup++;
          await db
            .insert(schema.blobCleanup)
            .values({ blobKey: `scan:projects/${args.projectId}/`, reason: "換圖後清理舊圖（納入重掃）" })
            .onConflictDoNothing()
            .catch(() => undefined);
        }
      }
      ctx.invalidateQueries();
      return { ok: true, imageUrl: await blobUrl(ctx, key), pendingCleanup: Math.max(pendingCleanup, await pendingCleanupCount(ctx)) };
    },
  }),

  removeImage: defineAction({
    description: "移除專案九宮格圖、乾淨關鍵畫面或某一格的畫面圖（owner/edit 限定）。",
    request: z.object({
      target: z.enum(["grid", "keyframe", "shot"]),
      projectId: z.number().int().positive(),
      shotId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true), pendingCleanup: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; pendingCleanup: number }> {
      requireWrite(ctx);
      await processCleanup(ctx);
      const project = await loadProject(ctx, args.projectId);
      const db = ctx.db<typeof schema>();
      let oldKey: string | null = null;
      let updatedCount = 0;
      if (args.target === "grid" || args.target === "keyframe") {
        oldKey = args.target === "grid" ? project.gridImageKey : project.keyframeImageKey;
        const column =
          args.target === "grid" ? schema.projects.gridImageKey : schema.projects.keyframeImageKey;
        const updated = await db
          .update(schema.projects)
          .set(
            args.target === "grid"
              ? { gridImageKey: null, version: project.version + 1, updatedAt: new Date() }
              : { keyframeImageKey: null, version: project.version + 1, updatedAt: new Date() },
          )
          .where(
            and(
              eq(schema.projects.id, args.projectId),
              eq(schema.projects.version, project.version),
              oldKey == null ? isNull(column) : eq(column, oldKey),
            ),
          )
          .returning();
        updatedCount = updated.length;
      } else {
        if (args.shotId == null) throw new Error("缺少要移除圖片的分鏡格。");
        const shot = await loadShot(ctx, args.shotId);
        if (shot.projectId !== args.projectId) {
          throw new Error("找不到這一格分鏡，可能已被刪除。");
        }
        oldKey = shot.imageKey;
        const now = Date.now();
        const results = await db.batch([
          db
            .update(schema.shots)
            .set({ imageKey: null, version: shot.version + 1, updatedAt: new Date(now) })
            .where(
              and(
                eq(schema.shots.id, shot.id),
                eq(schema.shots.version, shot.version),
                oldKey == null ? isNull(schema.shots.imageKey) : eq(schema.shots.imageKey, oldKey),
              ),
            )
            .returning(),
          db.run(sql`
            UPDATE projects SET updated_at = ${now}
            WHERE id = ${args.projectId}
              AND EXISTS (SELECT 1 FROM shots WHERE id = ${shot.id} AND version = ${shot.version + 1} AND image_key IS NULL)
          `),
        ]);
        updatedCount = (results[0] as unknown[]).length;
      }
      if (updatedCount === 0) {
        throw new Error("圖片剛被其他裝置或分頁更換，這次移除沒有生效，請重新整理後再試。");
      }
      let pendingCleanup = 0;
      if (oldKey) {
        if (!(await deleteBlobTracked(ctx, oldKey, "移除圖片後清理"))) {
          pendingCleanup++;
          await db
            .insert(schema.blobCleanup)
            .values({ blobKey: `scan:projects/${args.projectId}/`, reason: "移除圖片後清理（納入重掃）" })
            .onConflictDoNothing()
            .catch(() => undefined);
        }
      }
      ctx.invalidateQueries();
      return { ok: true, pendingCleanup: Math.max(pendingCleanup, await pendingCleanupCount(ctx)) };
    },
  }),

  seedExample: defineAction({
    description:
      "確保內建範例專案「哥吉虎大戰金剛肚」已種入（只種一次，刪除後不補回；owner/edit 限定，無 viewer 拒寫）。",
    request: z.object({}),
    response: z.object({ created: z.boolean(), projectId: z.number().nullable() }),
    async handler(ctx) {
      requireWrite(ctx);
      const result = await ensureExample(ctx);
      if (result.created) ctx.invalidateQueries();
      return result;
    },
  }),
} satisfies ActionsModule;
