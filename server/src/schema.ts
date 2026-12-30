import { integer, real, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

export const PROJECT_STATUSES = ["分鏡確認中", "已確認", "生成中", "完成"] as const;
export const DIALOGUE_TYPES = ["畫內", "畫外", "無台詞"] as const;

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  style: text("style").notNull().default(""),
  durationSec: real("duration_sec"),
  aspectRatio: text("aspect_ratio").notNull().default(""),
  status: text("status", { enum: PROJECT_STATUSES }).notNull().default("分鏡確認中"),
  titleCard: text("title_card").notNull().default(""),
  storyStart: text("story_start").notNull().default(""),
  storyTurn: text("story_turn").notNull().default(""),
  storyEnd: text("story_end").notNull().default(""),
  endingProps: text("ending_props").notNull().default(""),
  invariants: text("invariants").notNull().default(""),
  notes: text("notes").notNull().default(""),
  gridImageKey: text("grid_image_key"),
  keyframeImageKey: text("keyframe_image_key"),
  isExample: integer("is_example").notNull().default(0),
  // 樂觀鎖版本：每次寫入 +1，表單存檔帶 expectedVersion 比對，避免同時編輯互覆蓋。
  version: integer("version").notNull().default(1),
  // 建立專案的冪等 token，讓「建專案＋建 9 格」能在同一個 batch 交易內完成。
  createToken: text("create_token").unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const shots = sqliteTable(
  "shots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    shotLabel: text("shot_label").notNull().default(""),
    timeRange: text("time_range").notNull().default(""),
    composition: text("composition").notNull().default(""),
    camera: text("camera").notNull().default(""),
    action: text("action").notNull().default(""),
    continuity: text("continuity").notNull().default(""),
    speed: text("speed").notNull().default(""),
    invariants: text("invariants").notNull().default(""),
    dialogueSpeaker: text("dialogue_speaker").notNull().default(""),
    dialogueText: text("dialogue_text").notNull().default(""),
    dialogueType: text("dialogue_type", { enum: DIALOGUE_TYPES }).notNull().default("無台詞"),
    silentActors: text("silent_actors").notNull().default(""),
    soundSubtitle: text("sound_subtitle").notNull().default(""),
    prompt: text("prompt").notNull().default(""),
    imageKey: text("image_key"),
    version: integer("version").notNull().default(1),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [unique("shots_project_position_unique").on(table.projectId, table.position)],
);

/** 系統旗標（例如 example_seeded：範例已種過，刪除後不再補回）。 */
export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** blob 刪除失敗的待清理清單，之後的寫入操作會重試，不讓孤兒圖片無聲消失。 */
export const blobCleanup = sqliteTable("blob_cleanup", {
  blobKey: text("blob_key").primaryKey(),
  reason: text("reason").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
