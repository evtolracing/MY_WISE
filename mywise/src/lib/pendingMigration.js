// src/lib/pendingMigration.js
//
// Surviving the gap between deploying code and running its migration.
//
// This exists because of a real outage. A column was added to a `select()` on
// the same day the migration that creates it was written — and PostgREST does
// not skip a column it does not know, it rejects the ENTIRE query with a 400.
// So the Goals page, which had worked for months, stopped rendering anything
// until the migration was applied. One optional display field took out the
// whole screen.
//
// The gap is normal. Code ships, the migration runs a few minutes later, and
// on a hosted database it may be done by hand. What is not acceptable is a
// page that dies during it.
//
// The rule these helpers support: a query asks for the new shape, and if the
// database has not caught up, it asks again for the old one and the feature
// that needed the new column simply does not appear yet.

/**
 * Does this PostgREST error mean "the schema does not have that yet"?
 *
 * Matched on the SQLSTATE where there is one, because the message text is
 * localised and reworded between versions. PGRST204/205 are PostgREST's own
 * codes for a column or table missing from its cached schema, which is what
 * comes back before the cache reloads after a migration.
 */
export function isMissingSchema(error) {
  if (!error) return false

  const code = String(error.code ?? '')
  if (code === '42703') return true   // undefined_column
  if (code === '42P01') return true   // undefined_table
  if (code === 'PGRST202') return true // function not in the schema cache
  if (code === 'PGRST204') return true // column not in the schema cache
  if (code === 'PGRST205') return true // table not in the schema cache

  // Last resort, for a client that flattens the error before we see it.
  const text = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase()
  return /does not exist|could not find the .* (column|table)|schema cache/.test(text)
}

/**
 * Run a query with the new shape, falling back to the old one.
 *
 * `onFallback` fires once per process the first time the fallback is taken, so
 * a caller can note it in the console without printing on every refetch.
 *
 * Anything that is NOT a missing-schema error is rethrown untouched — a
 * permission failure or a network drop must not be quietly swallowed and
 * presented as an older schema.
 */
export async function withSchemaFallback({ preferred, fallback, onFallback }) {
  const first = await preferred()
  if (!first.error) return first

  if (!isMissingSchema(first.error)) throw first.error

  onFallback?.(first.error)

  const second = await fallback()
  if (second.error) throw second.error
  return second
}
