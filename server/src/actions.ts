// 影片分鏡工作室 actions：專案與固定 9 格分鏡的 CRUD、圖片 blob、範例專案種子。
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import { EXAMPLE_PROJECT, EXAMPLE_SHOTS } from "./example";

const statusSchema = z.enum(schema.PROJECT_STATUSES);
const dialogueTypeSchema = z.enum(schema.DIALOGUE_TYPES);

const projectFields = {
  title: z.string().trim().min(1, "請輸入專案標題").max(100),
  style: z.string().max(100).default(""),
  durationSec: z.number().positive().max(3600).nullable().default(null),
  aspectRatio: z.string().max(20).default(""),
  status: statusSchema.default("分鏡確認中"),
  titleCard: z.string().max(500).default(""),
  storyStart: z.string().max(2000).default(""),
  storyTurn: z.string().max(2000).default(""),
  storyEnd: z.string().max(2000).default(""),
  endingProps: z.string().max(2000).default(""),
  invariants: z.string().max(3000).default(""),
  notes: z.string().max(3000).default(""),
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
});

type ProjectRow = typeof schema.projects.$inferSelect;
type ShotRow = typeof schema.shots.$inferSelect;

function shotFilled(shot: ShotRow): boolean {
  const texts = [
    shot.timeRange,
    shot.composition,
    shot.camera,
    shot.action,
    shot.continuity,
    shot.speed,
    shot.invariants,
    shot.dialogueSpeaker,
    shot.dialogueText,
    shot.silentActors,
    shot.soundSubtitle,
    shot.prompt,
  ];
  return texts.some((t) => t.trim().length > 0) || shot.imageKey != null;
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

async function touchProject(ctx: Ctx, id: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.projects)
    .set({ updatedAt: new Date() })
    .where(eq(schema.projects.id, id));
}

async function insertBlankShots(ctx: Ctx, projectId: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.shots).values(
    Array.from({ length: 9 }, (_, i) => ({
      projectId,
      position: i + 1,
      shotLabel: `鏡${i + 1}`,
    })),
  );
}

const IMAGE_MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const Actions = {
  listProjects: defineAction({
    description: "列出所有分鏡專案（最近更新在前），含已填格數與狀態。",
    request: z.object({}),
    response: z.object({ projects: z.array(projectSummarySchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.projects)
        .orderBy(desc(schema.projects.updatedAt), desc(schema.projects.id));
      const allShots = await db.select().from(schema.shots);
      const projects = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          title: row.title,
          style: row.style,
          durationSec: row.durationSec,
          aspectRatio: row.aspectRatio,
          status: row.status,
          filledCount: allShots.filter((s) => s.projectId === row.id && shotFilled(s)).length,
          isExample: row.isExample === 1,
          gridImageUrl: await blobUrl(ctx, row.gridImageKey),
          updatedAt: row.updatedAt.toISOString(),
        })),
      );
      return { projects };
    },
  }),

  getProject: defineAction({
    description: "取得單一專案的全部欄位與 9 格分鏡（含圖片網址）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ project: projectDetailSchema, shots: z.array(shotSchema) }),
    async handler(ctx, args) {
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
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
        shots,
      };
    },
  }),

  createProject: defineAction({
    description: "新增專案，並自動產生 9 格空白分鏡。",
    request: z.object(projectFields),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.projects)
        .values({ ...args, updatedAt: new Date() })
        .returning();
      if (!inserted) throw new Error("新增專案失敗，請再試一次。");
      await insertBlankShots(ctx, inserted.id);
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateProject: defineAction({
    description: "更新專案欄位（標題、風格、時長、比例、狀態、開始／轉折／落點等）。",
    request: z.object({ id: z.number().int().positive(), ...projectFields }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await loadProject(ctx, args.id);
      const db = ctx.db<typeof schema>();
      const { id, ...fields } = args;
      await db
        .update(schema.projects)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(schema.projects.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteProject: defineAction({
    description: "刪除專案，連同 9 格分鏡與所有上傳圖片一併刪除，不可復原。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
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
      await db.delete(schema.shots).where(eq(schema.shots.projectId, args.id));
      await db.delete(schema.projects).where(eq(schema.projects.id, args.id));
      await Promise.all(keys.map((k) => ctx.blobs.delete(k).catch(() => undefined)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateShot: defineAction({
    description: "更新單格分鏡的全部欄位（鏡號、時間段、構圖、運鏡、動作、台詞、提示詞等）。",
    request: z.object({ id: z.number().int().positive(), ...shotFields }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.shots).where(eq(schema.shots.id, args.id)).limit(1);
      const shot = rows[0];
      if (!shot) throw new Error("找不到這一格分鏡，可能已被刪除。");
      const { id, ...fields } = args;
      await db
        .update(schema.shots)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(schema.shots.id, id));
      await touchProject(ctx, shot.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  uploadImage: defineAction({
    description:
      "上傳圖片到專案的九宮格分鏡圖、乾淨關鍵畫面，或某一格的畫面圖（base64）。",
    request: z.object({
      target: z.enum(["grid", "keyframe", "shot"]),
      projectId: z.number().int().positive(),
      shotId: z.number().int().positive().nullable().default(null),
      dataBase64: z.string().min(1).max(16_000_000),
      mimeType: z.string().max(100),
    }),
    response: z.object({ ok: z.literal(true), imageUrl: z.string().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; imageUrl: string | null }> {
      const ext = IMAGE_MIME_EXT[args.mimeType];
      if (!ext) throw new Error("只支援 JPG、PNG、WebP、GIF 圖片。");
      const project = await loadProject(ctx, args.projectId);
      const db = ctx.db<typeof schema>();
      let shot: ShotRow | undefined;
      if (args.target === "shot") {
        if (args.shotId == null) throw new Error("缺少要上傳的分鏡格。");
        const rows = await db
          .select()
          .from(schema.shots)
          .where(eq(schema.shots.id, args.shotId))
          .limit(1);
        shot = rows[0];
        if (!shot || shot.projectId !== args.projectId) {
          throw new Error("找不到這一格分鏡，可能已被刪除。");
        }
      }
      const binary = atob(args.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (bytes.length === 0) throw new Error("圖片內容是空的，請換一張再試。");
      if (bytes.length > 12 * 1024 * 1024) throw new Error("圖片太大（上限 12MB），請縮小後再上傳。");
      const key =
        args.target === "shot"
          ? `projects/${args.projectId}/shot-${args.shotId}-${Date.now()}.${ext}`
          : `projects/${args.projectId}/${args.target}-${Date.now()}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const oldKey =
        args.target === "grid"
          ? project.gridImageKey
          : args.target === "keyframe"
            ? project.keyframeImageKey
            : (shot?.imageKey ?? null);
      if (args.target === "grid") {
        await db
          .update(schema.projects)
          .set({ gridImageKey: key, updatedAt: new Date() })
          .where(eq(schema.projects.id, args.projectId));
      } else if (args.target === "keyframe") {
        await db
          .update(schema.projects)
          .set({ keyframeImageKey: key, updatedAt: new Date() })
          .where(eq(schema.projects.id, args.projectId));
      } else if (shot) {
        await db
          .update(schema.shots)
          .set({ imageKey: key, updatedAt: new Date() })
          .where(eq(schema.shots.id, shot.id));
        await touchProject(ctx, args.projectId);
      }
      if (oldKey && oldKey !== key) {
        await ctx.blobs.delete(oldKey).catch(() => undefined);
      }
      ctx.invalidateQueries();
      return { ok: true, imageUrl: await blobUrl(ctx, key) };
    },
  }),

  removeImage: defineAction({
    description: "移除專案九宮格圖、乾淨關鍵畫面或某一格的畫面圖。",
    request: z.object({
      target: z.enum(["grid", "keyframe", "shot"]),
      projectId: z.number().int().positive(),
      shotId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const project = await loadProject(ctx, args.projectId);
      const db = ctx.db<typeof schema>();
      let oldKey: string | null = null;
      if (args.target === "grid") {
        oldKey = project.gridImageKey;
        await db
          .update(schema.projects)
          .set({ gridImageKey: null, updatedAt: new Date() })
          .where(eq(schema.projects.id, args.projectId));
      } else if (args.target === "keyframe") {
        oldKey = project.keyframeImageKey;
        await db
          .update(schema.projects)
          .set({ keyframeImageKey: null, updatedAt: new Date() })
          .where(eq(schema.projects.id, args.projectId));
      } else {
        if (args.shotId == null) throw new Error("缺少要移除圖片的分鏡格。");
        const rows = await db
          .select()
          .from(schema.shots)
          .where(eq(schema.shots.id, args.shotId))
          .limit(1);
        const shot = rows[0];
        if (!shot || shot.projectId !== args.projectId) {
          throw new Error("找不到這一格分鏡，可能已被刪除。");
        }
        oldKey = shot.imageKey;
        await db
          .update(schema.shots)
          .set({ imageKey: null, updatedAt: new Date() })
          .where(eq(schema.shots.id, shot.id));
        await touchProject(ctx, args.projectId);
      }
      if (oldKey) await ctx.blobs.delete(oldKey).catch(() => undefined);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  seedExample: defineAction({
    description: "內建範例專案「哥吉虎大戰金剛肚」（9 格填滿）；已存在時不重複建立。",
    request: z.object({}),
    response: z.object({ created: z.boolean(), projectId: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.isExample, 1))
        .limit(1);
      const found = existing[0];
      if (found) return { created: false, projectId: found.id };
      const [inserted] = await db
        .insert(schema.projects)
        .values({ ...EXAMPLE_PROJECT, isExample: 1, updatedAt: new Date() })
        .returning();
      if (!inserted) throw new Error("建立範例專案失敗。");
      await db.insert(schema.shots).values(
        EXAMPLE_SHOTS.map((shot, i) => ({
          ...shot,
          projectId: inserted.id,
          position: i + 1,
        })),
      );
      ctx.invalidateQueries();
      return { created: true, projectId: inserted.id };
    },
  }),
} satisfies ActionsModule;
