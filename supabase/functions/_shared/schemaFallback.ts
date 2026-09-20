// supabase/functions/_shared/schemaFallback.ts
//
// Writing columns that may not exist yet.
//
// The client has the same idea in src/lib/pendingMigration.js, and it exists
// because of a real outage: a column was added to a `select()` on the same day
// its migration was written, and PostgREST does not skip a column it does not
// know — it rejects the ENTIRE statement with a 400. The Goals page, which had
// worked for months, rendered nothing until the migration ran.
//
// The edge functions have the sharper version of the same exposure. A missing
// column in a SELECT loses a display field; a missing column in an INSERT
// loses the row. If `create_task` writes `milestone_id` against a database
// that has not run 20260919020000 yet, creating a task from chat fails
// outright — and creating tasks from chat is the feature.
//
// So: write the full shape, and if the database has not caught up, write the
// part it does understand and say what was dropped. A task that exists but is
// not yet linked to its milestone is worth far more than no task.

/**
 * Does this error mean "the schema does not have that yet"?
 *
 * Matched on the SQLSTATE where there is one — message text is reworded
 * between PostgREST versions. PGRST204/205 are its own codes for a column or
 * table missing from the cached schema, which is what comes back in the
 * window after a migration before the cache reloads.
 */
export function isMissingSchema(error: any): boolean {
  if (!error) return false

  const code = String(error.code ?? '')
  if (code === '42703') return true    // undefined_column
  if (code === '42P01') return true    // undefined_table
  if (code === 'PGRST204') return true // column not in the schema cache
  if (code === 'PGRST205') return true // table not in the schema cache

  const text = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase()
  return /does not exist|could not find the .* (column|table)|schema cache/.test(text)
}

/**
 * Insert a row whose optional columns may not exist yet.
 *
 * `row` is written first. If that fails because the schema is behind, the keys
 * in `optional` are dropped and it is tried again.
 *
 * Returns the usual { data, error } plus `degraded`: the names of the columns
 * that had to be dropped, so the caller can tell the model — and through it
 * the person — that the link was not made. Silently returning a half-written
 * row is how you end up with tasks that claim to belong to a milestone and do
 * not.
 *
 * Anything that is NOT a missing-schema error comes back untouched. A
 * permission failure must not be mistaken for an old schema and retried as a
 * narrower write that then succeeds.
 */
export async function insertWithOptional<T extends Record<string, unknown>>(
  // A factory, not a builder. supabase-js query builders are mutated by each
  // chained call and are thenable, so awaiting one spends it — reusing the
  // same object for the retry sends the FIRST statement again and the retry
  // fails identically, which looks exactly like the fallback not working.
  table: () => any,
  row: T,
  optional: readonly string[],
): Promise<{ data: any; error: any; degraded: string[] }> {
  const first = await table().insert(row).select().single()
  if (!first.error) return { ...first, degraded: [] }
  if (!isMissingSchema(first.error)) return { ...first, degraded: [] }

  const dropped = optional.filter((k) => k in row && row[k] !== undefined && row[k] !== null)
  // Nothing optional was being written, so the missing column is one we
  // cannot do without. Report the original failure rather than retrying an
  // identical statement.
  if (dropped.length === 0) return { ...first, degraded: [] }

  const narrowed: Record<string, unknown> = { ...row }
  for (const key of optional) delete narrowed[key]

  const second = await table().insert(narrowed).select().single()
  return { ...second, degraded: second.error ? [] : dropped }
}

/**
 * The same idea for an UPDATE.
 *
 * `apply` takes the builder and attaches the filters, so the caller keeps
 * ownership of the `.eq()` chain and this stays agnostic about how the row is
 * found. Called twice, once per attempt, for the same reason the insert takes
 * a factory.
 */
export async function updateWithOptional<T extends Record<string, unknown>>(
  table: () => any,
  patch: T,
  optional: readonly string[],
  apply: (q: any) => any,
): Promise<{ data: any; error: any; degraded: string[] }> {
  const first = await apply(table().update(patch)).select().single()
  if (!first.error) return { ...first, degraded: [] }
  if (!isMissingSchema(first.error)) return { ...first, degraded: [] }

  const dropped = optional.filter((k) => k in patch && patch[k] !== undefined && patch[k] !== null)
  if (dropped.length === 0) return { ...first, degraded: [] }

  const narrowed: Record<string, unknown> = { ...patch }
  for (const key of optional) delete narrowed[key]

  const second = await apply(table().update(narrowed)).select().single()
  return { ...second, degraded: second.error ? [] : dropped }
}
