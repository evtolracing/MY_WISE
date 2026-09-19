-- ============================================================
-- MY WISE — practice: prayer, rhythm, stillness
-- 20260918070000_practice.sql
--
-- Four things people actually do, as opposed to four things that demo well:
--
--   prayer_requests   who and what they are carrying, and what was answered
--   rhythm_settings   the time of day they mean to show up
--   rhythm_log        the days they did
--   stillness_sessions time sat in silence
--   lectio_sessions   a slow four-step reading of one passage
--
-- A NOTE ON THE LOG, because it shapes several decisions below.
--
--   rhythm_log records days someone SHOWED UP. It does not record days they
--   did not. That sounds like a distinction without a difference — you can
--   derive absence from presence either way — but it decides what is easy to
--   build next. A table of misses invites a "you broke your streak" feature.
--   A table of presences invites "here is what you did". Only one of those
--   makes someone open the app again after a hard fortnight.
-- ============================================================

-- ── Prayer ───────────────────────────────────────────────────────────────────
-- The most-used feature in every app of this kind, and the one people describe
-- as most meaningful — not while praying, but months later, reading back.

CREATE TABLE IF NOT EXISTS prayer_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Who or what. `subject` is a free-text name rather than a contact link:
  -- most of the people someone prays for are not in their address book, and
  -- requiring a contact would be a barrier at exactly the wrong moment.
  subject       TEXT NOT NULL,
  detail        TEXT,
  category      TEXT DEFAULT 'general'
                CHECK (category IN ('general','family','friend','health','work',
                                    'guidance','gratitude','world','self')),

  status        TEXT NOT NULL DEFAULT 'open'
                CHECK (status IN ('open','answered','released')),

  -- 'released' is not 'closed' and not 'unanswered'. Some things are laid
  -- down rather than resolved, and a list that only offers "answered" quietly
  -- tells people the rest were failures.
  answered_note TEXT,
  answered_at   TIMESTAMPTZ,

  -- Nudged into the daily rhythm when true.
  is_daily      BOOLEAN NOT NULL DEFAULT FALSE,
  -- How many times they have marked having prayed for this. Not a score:
  -- shown as "you have held this 40 times", which reads very differently.
  times_prayed  INT NOT NULL DEFAULT 0,
  last_prayed_at TIMESTAMPTZ,

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS prayer_requests_user_idx ON prayer_requests(user_id, status);
CREATE INDEX IF NOT EXISTS prayer_requests_daily_idx ON prayer_requests(user_id) WHERE is_daily;

DROP TRIGGER IF EXISTS set_updated_at ON prayer_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON prayer_requests
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

/**
 * Record having prayed for something.
 *
 * Counts once per day per request. Tapping five times while scrolling should
 * not read back as five days of faithfulness — the number is only worth
 * anything if it is true.
 */
CREATE OR REPLACE FUNCTION public.mark_prayed(target UUID)
RETURNS TABLE (times_prayed INT, counted BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r prayer_requests%ROWTYPE;
  already BOOLEAN;
BEGIN
  SELECT * INTO r FROM prayer_requests WHERE id = target;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such request'; END IF;
  IF r.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not yours' USING ERRCODE = 'insufficient_privilege';
  END IF;

  already := r.last_prayed_at IS NOT NULL
         AND r.last_prayed_at::DATE = CURRENT_DATE;

  IF already THEN
    RETURN QUERY SELECT r.times_prayed, FALSE;
    RETURN;
  END IF;

  UPDATE prayer_requests
     SET times_prayed = prayer_requests.times_prayed + 1,
         last_prayed_at = NOW()
   WHERE id = target
   RETURNING prayer_requests.times_prayed INTO r.times_prayed;

  RETURN QUERY SELECT r.times_prayed, TRUE;
END;
$$;

-- ── Rhythm ───────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS rhythm_settings (
  user_id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id      UUID REFERENCES accounts(id) ON DELETE CASCADE,

  enabled         BOOLEAN NOT NULL DEFAULT FALSE,
  -- Local wall-clock time, with the zone stored beside it. A timestamptz would
  -- be wrong: "7am" means 7am wherever they wake up, not a fixed instant.
  time_of_day     TIME NOT NULL DEFAULT '07:00',
  timezone        TEXT NOT NULL DEFAULT 'UTC',
  -- ISO weekdays, 1 = Monday. Default every day; some people keep a sabbath.
  days            INT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5,6,7],

  -- What the daily card offers.
  include_step    BOOLEAN NOT NULL DEFAULT TRUE,
  include_passage BOOLEAN NOT NULL DEFAULT TRUE,
  include_prayer  BOOLEAN NOT NULL DEFAULT TRUE,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at ON rhythm_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON rhythm_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

/**
 * One row per day someone engaged. Presence only — see the header.
 *
 * `on_date` is a DATE in the person's own timezone, resolved by the caller.
 * Storing an instant and converting at read time would move a 11pm entry into
 * tomorrow for anyone west of UTC, which is a small bug that makes the whole
 * calendar look wrong.
 */
CREATE TABLE IF NOT EXISTS rhythm_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  on_date     DATE NOT NULL,
  -- What they did. Several kinds can land on one day.
  kinds       TEXT[] NOT NULL DEFAULT '{}',
  minutes     INT NOT NULL DEFAULT 0,
  note        TEXT,

  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, on_date)
);

CREATE INDEX IF NOT EXISTS rhythm_log_user_date_idx ON rhythm_log(user_id, on_date DESC);

/**
 * Record that today happened, merging with whatever is already there.
 *
 * Idempotent per day and additive in `kinds`: reading a passage and then
 * praying an hour later is one day with two kinds, not two days.
 */
CREATE OR REPLACE FUNCTION public.log_rhythm(
  kind        TEXT,
  on_day      DATE DEFAULT NULL,
  add_minutes INT DEFAULT 0
)
RETURNS DATE
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d DATE := COALESCE(on_day, CURRENT_DATE);
  uid UUID := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  INSERT INTO rhythm_log (user_id, on_date, kinds, minutes)
  VALUES (uid, d, ARRAY[kind], GREATEST(COALESCE(add_minutes, 0), 0))
  ON CONFLICT (user_id, on_date) DO UPDATE
    SET kinds = (
          SELECT ARRAY(SELECT DISTINCT unnest(rhythm_log.kinds || EXCLUDED.kinds) ORDER BY 1)
        ),
        minutes = rhythm_log.minutes + EXCLUDED.minutes;

  RETURN d;
END;
$$;

/**
 * The calendar, as counts per day over a window.
 *
 * Returns only days with something on them. The client fills the gaps, which
 * keeps a year of history to a few dozen rows instead of 365.
 */
CREATE OR REPLACE FUNCTION public.rhythm_calendar(days_back INT DEFAULT 120)
RETURNS TABLE (on_date DATE, kinds TEXT[], minutes INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT l.on_date, l.kinds, l.minutes
    FROM rhythm_log l
   WHERE l.user_id = auth.uid()
     AND l.on_date >= CURRENT_DATE - GREATEST(LEAST(days_back, 730), 1)
   ORDER BY l.on_date;
$$;

-- ── Stillness ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS stillness_sessions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  kind          TEXT NOT NULL DEFAULT 'silence'
                CHECK (kind IN ('silence','prayer','meditation','breath')),
  planned_minutes INT NOT NULL DEFAULT 10,
  -- What they actually sat. Recorded separately because stopping early is
  -- normal and should not be recorded as the full session.
  actual_seconds  INT NOT NULL DEFAULT 0,
  completed     BOOLEAN NOT NULL DEFAULT FALSE,

  intention     TEXT,
  note          TEXT,
  prayer_id     UUID REFERENCES prayer_requests(id) ON DELETE SET NULL,

  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS stillness_user_idx ON stillness_sessions(user_id, started_at DESC);

-- ── Lectio divina ────────────────────────────────────────────────────────────
-- Read, reflect, respond, rest. Four movements over one short passage, slowly.
-- The steps are a fixed sequence rather than free-form because the constraint
-- is the practice: the value is in not moving on yet.

CREATE TABLE IF NOT EXISTS lectio_sessions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- The passage, copied rather than linked, for the same reason path steps
  -- copy theirs: a session someone returns to next month should still have
  -- its text even if the source was removed.
  reference     TEXT,
  passage       TEXT NOT NULL,
  source_title  TEXT,
  chunk_id      UUID REFERENCES knowledge_chunks(id) ON DELETE SET NULL,

  stage         TEXT NOT NULL DEFAULT 'lectio'
                CHECK (stage IN ('lectio','meditatio','oratio','contemplatio','done')),

  -- One note per movement.
  lectio_note       TEXT,   -- what the words say
  meditatio_note    TEXT,   -- what they say to me
  oratio_note       TEXT,   -- what I want to say back
  contemplatio_note TEXT,   -- what remains when I stop talking

  -- A word or phrase that stood out. The heart of the practice.
  word_that_stood_out TEXT,

  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,

  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS lectio_user_idx ON lectio_sessions(user_id, started_at DESC);

-- ── Stamping and RLS ─────────────────────────────────────────────────────────

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'prayer_requests','rhythm_settings','rhythm_log','stillness_sessions','lectio_sessions'
  ] LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS stamp_account_id ON public.%I;
      CREATE TRIGGER stamp_account_id
        BEFORE INSERT ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.stamp_account_id();
    ', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_own ON public.%I', t, t);
    EXECUTE format('
      CREATE POLICY %I_own ON public.%I
        FOR ALL USING (user_id = auth.uid())
        WITH CHECK (user_id = auth.uid())
    ', t, t);
  END LOOP;
END $$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- These are called from the browser by the person they belong to, and each
-- checks auth.uid() itself.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mark_prayed(UUID) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_rhythm(TEXT, DATE, INT) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.rhythm_calendar(INT) TO authenticated';
  END IF;
END $$;
