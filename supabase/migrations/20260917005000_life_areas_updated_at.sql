-- life_areas was missing updated_at even though the initial schema attaches
-- the generic set_updated_at trigger to it, which fails on any UPDATE.
ALTER TABLE life_areas ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
