-- ════════════════════════════════════════════════════════════════════════════
-- Migration 012: Deduplicate tasks created by AI (rescheduling bug).
-- For each (user_id, title) group with >1 row, keep the "best" row
-- (prefers: has scheduled_at > latest updated_at > latest created_at)
-- and delete the rest.
-- ════════════════════════════════════════════════════════════════════════════

DELETE FROM tasks
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY user_id, lower(trim(title))
        ORDER BY
          -- prefer the row that actually has a scheduled_at
          (scheduled_at IS NOT NULL) DESC,
          -- then the most recently updated
          updated_at DESC NULLS LAST,
          -- then the most recently created
          created_at DESC NULLS LAST
      ) AS rn
    FROM tasks
  ) ranked
  WHERE rn > 1
);
