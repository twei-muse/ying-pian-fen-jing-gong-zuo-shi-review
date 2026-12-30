import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const shots = sqliteTable("shots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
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
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
