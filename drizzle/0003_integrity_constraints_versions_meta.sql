CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE blob_cleanup (
  blob_key TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
UPDATE projects SET is_example = 0
WHERE is_example = 1
  AND id NOT IN (SELECT MIN(id) FROM projects WHERE is_example = 1);
--> statement-breakpoint
DELETE FROM shots
WHERE position < 1 OR position > 9
  OR project_id NOT IN (SELECT id FROM projects);
--> statement-breakpoint
DELETE FROM shots
WHERE id NOT IN (SELECT MIN(id) FROM shots GROUP BY project_id, position);
--> statement-breakpoint
CREATE TABLE projects_new (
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
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  create_token TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO projects_new (
  id, title, style, duration_sec, aspect_ratio, status, title_card,
  story_start, story_turn, story_end, ending_props, invariants, notes,
  grid_image_key, keyframe_image_key, is_example, version, create_token,
  created_at, updated_at
)
SELECT
  id, title, style, duration_sec, aspect_ratio, status, title_card,
  story_start, story_turn, story_end, ending_props, invariants, notes,
  grid_image_key, keyframe_image_key, is_example, 1, NULL,
  created_at, updated_at
FROM projects;
--> statement-breakpoint
CREATE TABLE shots_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects_new(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 9),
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
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, position)
);
--> statement-breakpoint
INSERT INTO shots_new (
  id, project_id, position, shot_label, time_range, composition, camera,
  action, continuity, speed, invariants, dialogue_speaker, dialogue_text,
  dialogue_type, silent_actors, sound_subtitle, prompt, image_key,
  version, updated_at
)
SELECT
  id, project_id, position, shot_label, time_range, composition, camera,
  action, continuity, speed, invariants, dialogue_speaker, dialogue_text,
  dialogue_type, silent_actors, sound_subtitle, prompt, image_key,
  1, updated_at
FROM shots;
--> statement-breakpoint
DROP TABLE shots;
--> statement-breakpoint
DROP TABLE projects;
--> statement-breakpoint
ALTER TABLE projects_new RENAME TO projects;
--> statement-breakpoint
ALTER TABLE shots_new RENAME TO shots;
--> statement-breakpoint
CREATE UNIQUE INDEX projects_single_example ON projects (is_example) WHERE is_example = 1;
--> statement-breakpoint
CREATE INDEX shots_project_position ON shots (project_id, position);
--> statement-breakpoint
INSERT OR IGNORE INTO app_meta (key, value)
SELECT 'example_seeded', '1' WHERE EXISTS (SELECT 1 FROM projects WHERE is_example = 1);
