-- ============================================================================
-- The four defects an adversarial review found in the retirement fix.
--
-- Each assertion here is a bug that shipped and was caught before a user saw
-- it. They are the cheapest tests in the suite to keep and the most expensive
-- to rediscover.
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
  n BIGINT; p model_prices%ROWTYPE;
BEGIN
  -- ── 1. The trap door: quarantine had no way out ───────────────────────────
  --
  -- The admin panel enables a model with a partial-column upsert. Postgres
  -- fires BEFORE INSERT triggers on the proposed tuple, where every omitted
  -- column takes its DEFAULT — so price_verified read as FALSE and the guard
  -- rejected the write, for a model verified long ago. Switching OFF worked;
  -- switching back ON never did.

  PERFORM public.mark_model_unavailable('claude-sonnet-5', 'test quarantine');
  PERFORM assert_eq(
    (SELECT active::TEXT FROM model_prices WHERE model = 'claude-sonnet-5'),
    'false', 'a model can be quarantined');

  -- What the fixed admin panel sends for a row that already exists.
  UPDATE model_prices SET active = TRUE WHERE model = 'claude-sonnet-5';
  PERFORM assert_eq(
    (SELECT active::TEXT FROM model_prices WHERE model = 'claude-sonnet-5'),
    'true', 'and switched back on again');

  -- And the trigger itself no longer judges an upsert by column defaults.
  -- price_verified is omitted here, so on the PROPOSED insert tuple it reads
  -- FALSE — which is what used to raise 'price_unverified' against a model
  -- verified long ago. (A truly column-minimal upsert cannot work at all:
  -- Postgres checks NOT NULL on that same proposed tuple, so the admin panel
  -- now sends an UPDATE for an existing row rather than an upsert.)
  UPDATE model_prices SET active = FALSE WHERE model = 'claude-sonnet-5';
  INSERT INTO model_prices
    (model, display_name, input_micros_per_mtok, output_micros_per_mtok, active)
  VALUES ('claude-sonnet-5', 'Claude Sonnet 5', 2000000, 10000000, TRUE)
  ON CONFLICT (model) DO UPDATE SET active = EXCLUDED.active;

  PERFORM assert_eq(
    (SELECT active::TEXT FROM model_prices WHERE model = 'claude-sonnet-5'),
    'true', 'an upsert is judged on the merged row, not on column defaults');

  PERFORM assert_eq(
    (SELECT (unavailable_since IS NULL)::TEXT FROM model_prices WHERE model = 'claude-sonnet-5'),
    'true', 'switching it on clears the quarantine');

  -- The verification rule itself must still hold for a genuinely new row.
  BEGIN
    INSERT INTO model_prices (model, display_name, provider_id, active, price_verified,
                              input_micros_per_mtok, output_micros_per_mtok)
    VALUES ('test/brand-new', 'New', 'anthropic', TRUE, FALSE, 1, 1);
    RAISE EXCEPTION 'FAIL  an unverified new model was activated';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a genuinely new unverified model is still refused';
  END;

  -- And that must not become a way around the retirement guard.
  BEGIN
    INSERT INTO model_prices
      (model, display_name, input_micros_per_mtok, output_micros_per_mtok, active)
    VALUES ('claude-sonnet-4-20250514', 'Claude Sonnet 4', 3000000, 15000000, TRUE)
    ON CONFLICT (model) DO UPDATE SET active = EXCLUDED.active;
    RAISE EXCEPTION 'FAIL  an upsert reactivated a retired model';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  an upsert cannot reactivate a retired model either';
  END;

  -- ── 2. Deactivating a model must not reprice it ───────────────────────────
  --
  -- price_for_model matched on `active`, so taking Sonnet 4 out of service
  -- made every historical cost recomputation return Opus 5's price instead:
  -- 67% too high, on the exact rows the migration said it was preserving.

  p := public.price_for_model('claude-sonnet-4-20250514');
  PERFORM assert_eq(p.model, 'claude-sonnet-4-20250514',
    'a retired model is still priced as itself');
  PERFORM assert_eq(p.input_micros_per_mtok::TEXT, '3000000',
    'at its own $3.00/MTok, not at the most expensive live model');

  PERFORM assert_eq(
    public.compute_cost_micros('claude-sonnet-4-20250514', 1000000, 0)::TEXT,
    '3000000', 'so a June ledger row still costs what it cost in June');

  -- Same bug, visibly: the inactive comparison models showed Opus-derived
  -- rates, erasing the whole reason they are in the table.
  PERFORM assert_eq(
    (SELECT input_micros_per_mtok::TEXT FROM admin_models WHERE model = 'openai/gpt-5.6-luna'),
    '200000', 'an inactive comparison model shows its real cost');

  -- The rule that matters is still intact: an unknown model is never free.
  PERFORM assert_eq(
    (public.compute_cost_micros('nobody/has-ever-priced-this', 1000000, 0) > 0)::TEXT,
    'true', 'a genuinely unknown model still costs something');

  -- ── 3. model_blocked: ask the registry before dialling ────────────────────
  --
  -- The hot path sent a hardcoded model ID to the API without ever checking.
  -- The registry knew it was retired; nothing consulted it.

  PERFORM assert_eq(public.model_blocked('claude-sonnet-4-20250514')::TEXT, 'true',
    'a retired model is known to be blocked before we call it');

  PERFORM assert_eq(public.model_blocked('claude-opus-5')::TEXT, 'false',
    'a working model is not');

  -- A model nobody has added is NOT blocked: the registry is a record, not a
  -- whitelist, and refusing unknown models would make adding one impossible.
  PERFORM assert_eq(public.model_blocked('some/model-we-never-added')::TEXT, 'false',
    'an unknown model is not blocked');

  PERFORM public.mark_model_unavailable('claude-haiku-4-5-20251001', 'test');
  PERFORM assert_eq(public.model_blocked('claude-haiku-4-5-20251001')::TEXT, 'true',
    'a quarantined model is blocked too');
  UPDATE model_prices SET active = TRUE WHERE model = 'claude-haiku-4-5-20251001';

  -- ── 4. alternate_model: the free plan had a chain of one ──────────────────
  --
  -- default_model(tier) could return the very model already being tried, so
  -- after deduplication a free-plan user had no fallback at all — the exact
  -- population the original incident hit.

  PERFORM assert_eq(
    (public.alternate_model('standard', 'claude-sonnet-5') <> 'claude-sonnet-5')::TEXT,
    'true', 'the alternate is never the model we are already trying');

  PERFORM assert_eq(
    (public.alternate_model('standard', NULL) IS NOT NULL)::TEXT,
    'true', 'and there is one when nothing is excluded');

  PERFORM assert_eq(public.alternate_model('fast', 'claude-opus-5'),
    'claude-haiku-4-5-20251001', 'the cheap alternate is the cheapest live model');

  -- It must never name something we already know is dead.
  PERFORM assert_eq(
    public.model_blocked(public.alternate_model('standard', NULL))::TEXT,
    'false', 'the alternate is never a blocked model');

  -- ── 5. The RPCs were reachable with the anon key ──────────────────────────
  --
  -- SECURITY DEFINER bypasses RLS, Postgres grants EXECUTE to PUBLIC by
  -- default, and PostgREST publishes every public function. Anyone holding the
  -- key that ships in the frontend bundle could have switched off every model
  -- in the product and wiped the surface configuration on the way out.

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    SELECT COUNT(*) INTO n
      FROM pg_proc pr JOIN pg_namespace ns ON ns.oid = pr.pronamespace
     WHERE ns.nspname = 'public'
       AND pr.proname IN ('mark_model_unavailable', 'mark_model_ok', 'add_credits',
                         'charge_usage', 'set_spend_cap', 'default_model',
                         'alternate_model', 'model_blocked')
       AND (has_function_privilege('anon', pr.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', pr.oid, 'EXECUTE'));

    PERFORM assert_eq(n::TEXT, '0',
      'no billing or model-control function is callable from the browser');
  ELSE
    RAISE NOTICE 'skip  browser roles not present in this harness';
  END IF;

  -- The service role still has to be able to do its job.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    SELECT COUNT(*) INTO n
      FROM pg_proc pr JOIN pg_namespace ns ON ns.oid = pr.pronamespace
     WHERE ns.nspname = 'public'
       AND pr.proname IN ('mark_model_unavailable', 'mark_model_ok', 'charge_usage',
                         'default_model', 'alternate_model', 'model_blocked')
       AND NOT has_function_privilege('service_role', pr.oid, 'EXECUTE');

    PERFORM assert_eq(n::TEXT, '0', 'and the edge functions can still call them');
  END IF;

  -- ── 6. base_url decides where an API key is sent ──────────────────────────
  --
  -- secret_name was constrained so a row could not name any environment
  -- variable. base_url — the address the key is sent TO — was free text.

  BEGIN
    UPDATE providers SET base_url = 'https://attacker.example.com/v1' WHERE id = 'openrouter';
    RAISE EXCEPTION 'FAIL  a provider could be pointed at an arbitrary host';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  a provider cannot be pointed at a host off the allowlist';
  END;

  BEGIN
    UPDATE providers SET base_url = 'http://api.openai.com/v1' WHERE id = 'openai';
    RAISE EXCEPTION 'FAIL  a key could be sent over plain http';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'pass  plain http is refused outright';
  END;

  -- A legitimate change still works.
  UPDATE providers SET base_url = 'https://openrouter.ai/api/v1' WHERE id = 'openrouter';
  RAISE NOTICE 'pass  a real provider URL is still accepted';

  DELETE FROM model_prices WHERE model LIKE 'test/%';

  RAISE NOTICE '';
  RAISE NOTICE 'All hardening tests passed.';
END $$;
