// supabase/functions/_shared/providers/secrets.ts
//
// Which environment variables a database row is allowed to name.
//
// `providers.secret_name` is admin-writable and its value is handed straight to
// the environment. That is a deliberate design — the key itself must never sit
// in a table — but it does mean a row decides what gets read. Without a
// constraint, a row naming SUPABASE_SERVICE_ROLE_KEY would send the credential
// that bypasses every RLS policy in the database to whatever base_url that row
// also specifies, as a bearer token.
//
// Kept in its own file with no Deno imports so it can be unit-tested.

/** Provider key names look like this and nothing else. Anchored at both ends. */
export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{2,48}_API_KEY$/

/** Names that fit the pattern but must never be readable this way. */
export const FORBIDDEN_SECRETS = new Set([
  'SUPABASE_API_KEY',
  'SUPABASE_SERVICE_ROLE_API_KEY',
  'STRIPE_API_KEY',
  'STRIPE_SECRET_API_KEY',
  // A tool's credential, not a model provider's. A custom provider pointed at
  // another host must not be able to name it.
  'BRAVE_SEARCH_API_KEY',
])

export function isAllowedSecretName(name: string | null | undefined): boolean {
  if (!name) return false
  if (FORBIDDEN_SECRETS.has(name)) return false
  return SECRET_NAME_PATTERN.test(name)
}
