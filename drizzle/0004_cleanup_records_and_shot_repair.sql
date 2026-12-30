INSERT OR IGNORE INTO blob_cleanup (blob_key, reason, attempts, created_at)
SELECT image_key, 'migration 清理重複/非法/孤兒分鏡格的圖片', 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM shots
WHERE image_key IS NOT NULL
  AND (
    position < 1 OR position > 9
    OR project_id NOT IN (SELECT id FROM projects)
    OR id NOT IN (SELECT MIN(id) FROM shots GROUP BY project_id, position)
  );
--> statement-breakpoint
DELETE FROM shots
WHERE position < 1 OR position > 9
  OR project_id NOT IN (SELECT id FROM projects);
--> statement-breakpoint
DELETE FROM shots
WHERE id NOT IN (SELECT MIN(id) FROM shots GROUP BY project_id, position);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 1, '鏡1', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 1);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 2, '鏡2', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 2);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 3, '鏡3', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 3);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 4, '鏡4', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 4);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 5, '鏡5', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 5);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 6, '鏡6', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 6);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 7, '鏡7', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 7);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 8, '鏡8', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 8);
--> statement-breakpoint
INSERT INTO shots (project_id, position, shot_label, version, updated_at)
SELECT p.id, 9, '鏡9', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM shots s WHERE s.project_id = p.id AND s.position = 9);
