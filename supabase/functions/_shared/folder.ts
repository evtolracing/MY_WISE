// supabase/functions/_shared/folder.ts
//
// Turning a folder somebody said out loud into a folder id.
//
// "Put that under the kitchen remodel" has to land in the one folder they
// meant. Three ways that goes wrong, and all three are handled here rather
// than in the tool:
//
//   - the name matches nothing, and the task is filed nowhere while the
//     assistant reports that it filed it;
//   - the name matches two folders, and it picks whichever Postgres returned
//     first;
//   - the name matches an archived folder, and the task disappears into work
//     that finished last year.
//
// Out here rather than inside chat/index.ts so it can be tested without a
// database, exactly like _shared/taskLink.ts.

export interface FolderMatch {
  projectId: string | null
  name: string | null
  /** Set instead of the others when the name could not be resolved. */
  error?: string
  /**
   * Why it could not be resolved, for a caller that has to act differently
   * on each. The message alone is not enough to branch on: WISE proposing a
   * folder needs to know that "nothing is called that" means *offer to make
   * it*, while "that matches two of yours" means drop the suggestion and say
   * nothing. Matching on the wording of `error` would be a string comparison
   * that breaks the day somebody improves the sentence.
   */
  reason?: 'none' | 'ambiguous' | 'archived' | 'bad_input'
}

/** A folder or section row, as little of it as matching needs. */
export interface NamedRow {
  id: string
  name: string
  status?: string
}

/**
 * Escape a string for use inside a LIKE/ILIKE pattern.
 *
 * `%` and `_` are wildcards, so a folder literally called "50% week" would
 * otherwise match almost everything. Backslash first, or it escapes the
 * escapes that follow.
 */
export function escapeLike(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/[%_]/g, (c) => `\\${c}`)
    // PostgREST rewrites `*` to `%` in a like/ilike value before it reaches
    // SQL, and there is no escape for it at that layer. So a folder name
    // containing an asterisk cannot be searched for literally; the nearest
    // honest thing is a single-character wildcard, and the exact-name check
    // in the caller decides what actually matches.
    .replace(/\*/g, '_')
}

/** Fold to something comparable: case and outer whitespace do not count. */
function normalise(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * Is there already a folder with exactly this name?
 *
 * Separate from resolveFolder because they answer different questions.
 * resolveFolder is deliberately forgiving — "kitchen" should find "Kitchen
 * remodel" — and that is exactly wrong for deciding whether to create one:
 * somebody with "Product launch" asking for a folder called "Launch" would be
 * told they already have it, and every task meant for the new folder would go
 * into the old one.
 */
export async function findFolderByExactName(supabaseClient: any, name: string): Promise<FolderMatch> {
  const wanted = normalise(name)
  if (!wanted) return { projectId: null, name: null }

  const { data, error } = await supabaseClient
    .from('projects')
    .select('id, name, status')
    .eq('status', 'active')
    .ilike('name', escapeLike(wanted))
    .limit(5)

  if (error) return { projectId: null, name: null, error: 'Folders are not set up on this account yet.' }

  const hit = ((data ?? []) as Array<{ id: string; name: string }>)
    .find((r) => normalise(r.name) === wanted)

  return hit ? { projectId: hit.id, name: hit.name } : { projectId: null, name: null }
}

/**
 * Match a name against rows already in hand.
 *
 * The matching half of `resolveFolder`, pulled out because two callers need
 * the same rules against rows they fetched differently. The chat function asks
 * the database for candidates; the proposal pass already holds every folder,
 * because it had to list them in the prompt, and fetching them a second time
 * to match against would be a round trip for rows that are sitting in a
 * variable.
 *
 * Exact match beats partial, always. Someone with "Launch" and "Launch prep"
 * who says "Launch" means "Launch", and a contains-match would call that
 * ambiguous and refuse — which is a worse answer than the obvious one.
 *
 * Active rows win outright. An archived folder is only ever reported, never
 * used, because filing new work into finished work is almost never meant.
 */
export function pickFolder(rows: NamedRow[], name: unknown, noun = 'folder'): FolderMatch {
  if (name == null || name === '') return { projectId: null, name: null }
  if (typeof name !== 'string' || !name.trim()) {
    return {
      projectId: null, name: null, reason: 'bad_input',
      error: `A ${noun} name has to be text.`,
    }
  }

  const wanted = normalise(name)

  // Filtered here rather than trusted from the query, against the same rule
  // the caller cares about.
  //
  // A database query is a convenience, not the authority: its pattern has been
  // escaped, but `*` cannot be escaped at the PostgREST layer at all and a
  // broadened pattern would otherwise hand back folders the person did not
  // name — with a single folder on the account, the "only one match" branch
  // would then file their task into it.
  const matches = rows.filter((r) => normalise(r.name).includes(wanted))
  const active = matches.filter((r) => r.status !== 'archived')

  const pick = (candidates: NamedRow[]): FolderMatch | null => {
    if (candidates.length === 0) return null

    const exact = candidates.filter((r) => normalise(r.name) === wanted)
    if (exact.length === 1) return { projectId: exact[0].id, name: exact[0].name }

    if (candidates.length === 1) return { projectId: candidates[0].id, name: candidates[0].name }

    return {
      projectId: null,
      name: null,
      reason: 'ambiguous',
      error: `"${name}" matches more than one ${noun}: ${
        candidates.slice(0, 5).map((r) => `"${r.name}"`).join(', ')
      }. Which one?`,
    }
  }

  const fromActive = pick(active)
  if (fromActive) return fromActive

  // Nothing active. If it names an archived one, say so plainly — the fix is
  // to restore it or pick another, and neither is a decision to make silently.
  if (matches.length > 0) {
    return {
      projectId: null,
      name: null,
      reason: 'archived',
      error: `"${matches[0].name}" is archived. Restore it first, or choose another ${noun}.`,
    }
  }

  return {
    projectId: null,
    name: null,
    reason: 'none',
    error: `No ${noun} called "${name}". Create it first if you want one.`,
  }
}

/**
 * Resolve a folder name against this user's folders.
 *
 * The fetching half; `pickFolder` above is the deciding half and holds the
 * rules.
 */
export async function resolveFolder(supabaseClient: any, name: unknown): Promise<FolderMatch> {
  if (name == null || name === '') return { projectId: null, name: null }
  if (typeof name !== 'string' || !name.trim()) {
    return { projectId: null, name: null, reason: 'bad_input', error: 'A folder name has to be text.' }
  }

  const { data, error } = await supabaseClient
    .from('projects')
    .select('id, name, status')
    .ilike('name', `%${escapeLike(normalise(name))}%`)
    // 'active' sorts before 'archived', so the rows that matter arrive first
    // and the limit cannot fill itself with finished work and then report an
    // active folder as archived.
    .order('status', { ascending: true })
    .limit(50)

  if (error) {
    // The most likely cause by far is a database where the projects migration
    // has not run. Say something a person can act on rather than passing the
    // SQLSTATE through to the chat.
    return { projectId: null, name: null, error: 'Folders are not set up on this account yet.' }
  }

  return pickFolder((data ?? []) as NamedRow[], name)
}

/**
 * Resolve a section name within one folder.
 *
 * Only ever called once the folder is known, because a section name means
 * nothing on its own — three folders may each have a "Planning", and picking
 * whichever Postgres returned first would file the task under a heading in
 * somebody else's project.
 *
 * Same refusals as `resolveFolder`, for the same reason: a name that matches
 * nothing or matches two is a question, not a licence to guess. The database
 * would reject a section from the wrong folder anyway — this exists so the
 * failure is a sentence rather than a constraint violation.
 */
export async function resolveSection(
  supabaseClient: any,
  projectId: string | null,
  name: unknown,
): Promise<FolderMatch> {
  if (name == null || name === '') return { projectId: null, name: null }
  if (typeof name !== 'string' || !name.trim()) {
    return { projectId: null, name: null, error: 'A section name has to be text.' }
  }
  if (!projectId) {
    return {
      projectId: null,
      name: null,
      error: 'A section only exists inside a folder. Say which folder this belongs in.',
    }
  }

  const wanted = normalise(name)

  const { data, error } = await supabaseClient
    .from('task_sections')
    .select('id, name')
    .eq('project_id', projectId)
    .ilike('name', `%${escapeLike(wanted)}%`)
    .limit(50)

  if (error) {
    return { projectId: null, name: null, error: 'Sections are not set up on this account yet.' }
  }

  // Filtered again in JS for the same reason resolveFolder does it: `*` is
  // not escapable at the PostgREST layer, so the query can over-match.
  const rows = ((data ?? []) as Array<{ id: string; name: string }>)
    .filter((r) => normalise(r.name).includes(wanted))

  const exact = rows.filter((r) => normalise(r.name) === wanted)
  if (exact.length === 1) return { projectId: exact[0].id, name: exact[0].name }
  if (rows.length === 1) return { projectId: rows[0].id, name: rows[0].name }

  if (rows.length > 1) {
    return {
      projectId: null,
      name: null,
      error: `"${name}" matches more than one section: ${
        rows.slice(0, 5).map((r) => `"${r.name}"`).join(', ')
      }. Which one?`,
    }
  }

  return {
    projectId: null,
    name: null,
    error: `That folder has no section called "${name}". Create it first if you want one.`,
  }
}
