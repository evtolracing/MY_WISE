-- ============================================================================
-- Model retirement and quarantine.
--
-- Written after claude-sonnet-4-20250514 — retired by Anthropic on 2026-06-15
-- — stayed configured for three months and answered every free-plan chat with
-- a 404. Nothing here would have prevented the wrong string being typed. All
-- of it would have stopped the wrong string surviving the first request.
-- ============================================================================

\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION assert_eq(actual TEXT, expected TEXT, label TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL  %: expected %, got %', label, expected, actual;
  END IF;
  RAISE NOTICE 'pass  %', label;
END $$;

DO $$
DECLARE
  r RECORD; v RECORD; m TEXT;
BEGIN
  -- ── The actual incident ───────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT active::TEXT FROM model_prices WHERE model = 'claude-sonnet-4-20250514'),
    'false', 'the retired Sonnet 4 is out of service');

  PERFORM assert_eq(
    (SELECT retired_at::TEXT FROM model_prices WHERE model = 'claude-sonnet-4-20250514'),
    '2026-06-15', 'and carries the date its provider switched it off');

  -- It is kept, not deleted: the credit ledger names it on every historical
  -- row, and a margin report for June still has to know what it cost.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM model_prices WHERE model = 'claude-sonnet-4-20250514'),
    '1', 'the row survives, so historical billing still resolves');

  PERFORM assert_eq(
    (public.compute_cost_micros('claude-sonnet-4-20250514', 1000000, 0) > 0)::TEXT,
    'true', 'and an old ledger row can still be costed');

  -- ── The current models ────────────────────────────────────────────────────

  FOREACH m IN ARRAY ARRAY['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'] LOOP
    PERFORM assert_eq(
      (SELECT (active AND price_verified)::TEXT FROM model_prices WHERE model = m),
      'true', format('%s is live and price-checked', m));
  END LOOP;

  PERFORM assert_eq(
    (SELECT input_micros_per_mtok::TEXT FROM model_prices WHERE model = 'claude-sonnet-5'),
    '2000000', 'Sonnet 5 is priced at $2.00/MTok in, as published');

  -- Opus 5 is the same $5/$25 as Opus 4.6 on purpose: fixing a dead model ID
  -- must not reprice anybody.
  PERFORM assert_eq(
    (SELECT (a.input_micros_per_mtok = b.input_micros_per_mtok
         AND a.output_micros_per_mtok = b.output_micros_per_mtok)::TEXT
       FROM model_prices a, model_prices b
      WHERE a.model = 'claude-opus-5' AND b.model = 'claude-opus-4-6'),
    'true', 'Opus 5 costs exactly what Opus 4.6 did');

  PERFORM assert_eq(
    (SELECT reference_model FROM billing_settings WHERE id),
    'claude-opus-5', 'the billing reference moved to a current model');

  -- So every inherited rate is unchanged by this migration.
  UPDATE billing_settings SET billing_mode = 'normalized';
  SELECT * INTO r FROM public.bill_rates_for_model('claude-opus-5');
  PERFORM assert_eq(r.input_micros_per_mtok::TEXT, '6500000',
    'and the frontier bill rate did not move');
  UPDATE billing_settings SET billing_mode = 'cost_plus';

  -- ── The guard ─────────────────────────────────────────────────────────────

  BEGIN
    UPDATE model_prices SET active = TRUE WHERE model = 'claude-sonnet-4-20250514';
    RAISE EXCEPTION 'FAIL  a retired model was allowed back into service';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a retired model cannot be switched back on';
  END;

  -- A future retirement date is fine: Opus 4.6 still serves until 2027-02-05,
  -- and the guard starts refusing it on the day rather than a user finding out.
  PERFORM assert_eq(
    (SELECT (active AND retired_at > CURRENT_DATE)::TEXT
       FROM model_prices WHERE model = 'claude-opus-4-6'),
    'true', 'a model retiring later still runs today');

  -- ── Runtime quarantine ────────────────────────────────────────────────────

  INSERT INTO model_prices (model, display_name, provider_id, active, price_verified,
                            quality_tier, input_micros_per_mtok, output_micros_per_mtok)
  VALUES ('test/vanishes', 'Vanishes', 'anthropic', TRUE, TRUE, 'fast', 100000, 500000);

  UPDATE billing_settings SET chat_model = 'test/vanishes';

  PERFORM public.mark_model_unavailable('test/vanishes', 'anthropic: model: test/vanishes');

  PERFORM assert_eq(
    (SELECT active::TEXT FROM model_prices WHERE model = 'test/vanishes'),
    'false', 'a model that answered not-found takes itself out of service');

  PERFORM assert_eq(
    (SELECT (unavailable_since IS NOT NULL)::TEXT FROM model_prices WHERE model = 'test/vanishes'),
    'true', 'and records when');

  PERFORM assert_eq(
    (SELECT (last_error LIKE '%test/vanishes%')::TEXT FROM model_prices WHERE model = 'test/vanishes'),
    'true', 'and what the provider actually said');

  -- The important half: a surface pointed at it is unpinned, or every single
  -- request keeps resolving to a model known not to work.
  PERFORM assert_eq(
    (SELECT COALESCE(chat_model, '<null>') FROM billing_settings WHERE id),
    '<null>', 'and the surface stops pointing at it');

  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('chat')),
    '0', 'so nothing resolves to it any more');

  -- Recovery, without anyone having to remember.
  PERFORM public.mark_model_ok('test/vanishes');
  PERFORM assert_eq(
    (SELECT (unavailable_since IS NULL AND last_error IS NULL)::TEXT
       FROM model_prices WHERE model = 'test/vanishes'),
    'true', 'a later success clears the doubt');

  -- Re-enabling by hand also clears it, because switching a model on is a
  -- statement that you believe it works.
  UPDATE model_prices SET unavailable_since = NOW() WHERE model = 'test/vanishes';
  UPDATE model_prices SET active = TRUE WHERE model = 'test/vanishes';
  PERFORM assert_eq(
    (SELECT (unavailable_since IS NULL)::TEXT FROM model_prices WHERE model = 'test/vanishes'),
    'true', 'and so does switching it back on');

  -- A quarantined model is never handed to a surface.
  UPDATE model_prices SET unavailable_since = NOW() WHERE model = 'test/vanishes';
  UPDATE billing_settings SET chat_model = 'test/vanishes';
  PERFORM assert_eq((SELECT COUNT(*)::TEXT FROM public.model_for_surface('chat')),
    '0', 'model_for_surface skips a quarantined model even when pinned');
  UPDATE billing_settings SET chat_model = NULL;

  -- ── default_model: the fallback that cannot go stale ──────────────────────

  PERFORM assert_eq(
    (public.default_model('frontier') IS NOT NULL)::TEXT,
    'true', 'there is always a default model to fall back to');

  PERFORM assert_eq(public.default_model('frontier'), 'claude-opus-5',
    'the frontier default is the current Opus');

  -- test/vanishes is the cheapest fast model but is currently quarantined, so
  -- it must not be offered — a fallback that names a broken model is worse
  -- than no fallback, because it looks like it worked.
  PERFORM assert_eq(public.default_model('fast'), 'claude-haiku-4-5-20251001',
    'a quarantined model is not offered as a default');

  -- Clear the quarantine and it wins on price: a fallback is for keeping the
  -- lights on, not for spending more than you meant to.
  UPDATE model_prices SET unavailable_since = NULL WHERE model = 'test/vanishes';
  PERFORM assert_eq(public.default_model('fast'), 'test/vanishes',
    'the cheapest working model in the tier wins');

  DELETE FROM model_prices WHERE model LIKE 'test/%';
  PERFORM assert_eq(public.default_model('fast'), 'claude-haiku-4-5-20251001',
    'and Haiku is the cheapest real one');

  -- It must never name something the API would reject.
  PERFORM assert_eq(
    (SELECT (active AND (retired_at IS NULL OR retired_at > CURRENT_DATE)
             AND unavailable_since IS NULL)::TEXT
       FROM model_prices WHERE model = public.default_model('frontier')),
    'true', 'the default is always a model we believe actually works');

  -- ── admin_models.status ───────────────────────────────────────────────────

  PERFORM assert_eq(
    (SELECT status FROM admin_models WHERE model = 'claude-sonnet-4-20250514'),
    'retired', 'the view reports retirement plainly');

  PERFORM assert_eq(
    (SELECT status FROM admin_models WHERE model = 'claude-opus-5'),
    'live', 'and reports what is working');

  PERFORM assert_eq(
    (SELECT status FROM admin_models WHERE model = 'openai/gpt-5.6-luna'),
    'provider_off', 'and why something is not');

  -- No live model anywhere in the registry is one the API would 404 on.
  PERFORM assert_eq(
    (SELECT COUNT(*)::TEXT FROM admin_models
      WHERE status = 'live'
        AND (retired_at IS NOT NULL AND retired_at <= CURRENT_DATE)),
    '0', 'nothing is both live and retired');

  RAISE NOTICE '';
  RAISE NOTICE 'All retirement tests passed.';
END $$;
