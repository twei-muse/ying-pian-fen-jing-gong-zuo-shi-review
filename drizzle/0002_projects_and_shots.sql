DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  style TEXT NOT NULL DEFAULT '',
  duration_sec REAL,
  aspect_ratio TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '分鏡確認中',
  title_card TEXT NOT NULL DEFAULT '',
  story_start TEXT NOT NULL DEFAULT '',
  story_turn TEXT NOT NULL DEFAULT '',
  story_end TEXT NOT NULL DEFAULT '',
  ending_props TEXT NOT NULL DEFAULT '',
  invariants TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  grid_image_key TEXT,
  keyframe_image_key TEXT,
  is_example INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE shots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  shot_label TEXT NOT NULL DEFAULT '',
  time_range TEXT NOT NULL DEFAULT '',
  composition TEXT NOT NULL DEFAULT '',
  camera TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  continuity TEXT NOT NULL DEFAULT '',
  speed TEXT NOT NULL DEFAULT '',
  invariants TEXT NOT NULL DEFAULT '',
  dialogue_speaker TEXT NOT NULL DEFAULT '',
  dialogue_text TEXT NOT NULL DEFAULT '',
  dialogue_type TEXT NOT NULL DEFAULT '無台詞',
  silent_actors TEXT NOT NULL DEFAULT '',
  sound_subtitle TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX shots_project_position ON shots (project_id, position);
