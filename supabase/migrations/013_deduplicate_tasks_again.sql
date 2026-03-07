-- ════════════════════════════════════════════════════════════════════════════
-- Migration 013: Deduplicate tasks again (AI kept calling create_task).
-- Same logic as 012: keep best row per (user_id, title), delete the rest.
-- ════════════════════════════════════════════════════════════════════════════

DELETE FROM tasks
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY user_id, lower(trim(title))
        ORDER BY
          (scheduled_at IS NOT NULL) DESC,
          updated_at DESC NULLS LAST,
          created_at DESC NULLS LAST
      ) AS rn
    FROM tasks
  ) ranked
  WHERE rn > 1
);
