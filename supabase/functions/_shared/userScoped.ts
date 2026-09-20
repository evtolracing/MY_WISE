// supabase/functions/_shared/userScoped.ts
//
// Acting for one person with a key that can see everyone.
//
// The agent runner has always been handed a client built from the signed-in
// person's JWT, so row-level security does the scoping and the code can write
// `supabase.from('tasks').select(...)` without saying whose tasks. That is
// the right shape and it should not change.
//
// The scheduler has no JWT. Nobody is signed in at 7am; a sweep runs on the
// service key, which bypasses RLS entirely and can read every account in the
// system. Handing that client to the runner unchanged would turn thirteen
// unscoped queries into thirteen ways to put another person's tasks into
// somebody's morning briefing.
//
// The alternative to this file is adding `.eq('user_id', userId)` to every one
// of those call sites and hoping nobody adds a fourteenth without it. That is
// a rule you cannot enforce and cannot see. This is one wrapper, in one file,
// with its own tests — and a query against a table with no `user_id` column
// FAILS rather than returning everybody's rows, which is the right way round.
//
// It is deliberately not a general-purpose proxy. It covers the five verbs the
// runner uses and nothing else, so an unscoped call is a TypeError at the
// first use rather than a silent leak.

type Rows = Record<string, unknown> | Record<string, unknown>[]

/** Stamp the owner onto whatever is being written. */
function withUser(rows: Rows, userId: string): Rows {
  if (Array.isArray(rows)) return rows.map((r) => ({ ...r, user_id: userId }))
  return { ...rows, user_id: userId }
}

export interface ScopedClient {
  from(table: string): {
    select: (...args: unknown[]) => any
    insert: (rows: Rows) => any
    update: (patch: Record<string, unknown>) => any
    upsert: (rows: Rows, options?: unknown) => any
    delete: () => any
  }
}

/**
 * A client that can only see, and only write, one person's rows.
 *
 * Reads, updates and deletes are filtered by `user_id`; inserts have it
 * stamped on, overriding whatever the caller passed, so a bug elsewhere
 * cannot file a row under the wrong owner.
 *
 * `.eq()` is applied immediately and the real builder is returned, so every
 * other method — order, limit, single, the rest — works untouched and this
 * file does not have to keep up with supabase-js.
 */
export function userScoped(admin: any, userId: string): ScopedClient {
  if (!userId) throw new Error('userScoped needs a user id')

  return {
    from(table: string) {
      return {
        select: (...args: unknown[]) => admin.from(table).select(...args).eq('user_id', userId),
        insert: (rows: Rows) => admin.from(table).insert(withUser(rows, userId)),
        update: (patch: Record<string, unknown>) => admin.from(table).update(patch).eq('user_id', userId),
        upsert: (rows: Rows, options?: unknown) => admin.from(table).upsert(withUser(rows, userId), options),
        delete: () => admin.from(table).delete().eq('user_id', userId),
      }
    },
  }
}
