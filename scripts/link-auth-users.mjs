import { createHash, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'

// Keep in sync with authEmailForUsername in src/lib/supabase.ts.
function normalize(value) {
  return (value ?? '').replace(/[\s\u00a0\u200e\u200f\u2066-\u2069]+/g, ' ').trim().toLowerCase()
}

export function internalEmail(identifier) {
  const hash = createHash('sha256').update(normalize(identifier)).digest('hex')
  return 'user-' + hash + '@auth.anis.invalid'
}

function unwrap({ data, error }) {
  if (error) throw error
  return data
}

async function profiles(client) {
  const rows = []
  for (;;) {
    let query = client.from('users').select('id,username,name,auth_user_id').order('id').limit(500)
    if (rows.length) query = query.gt('id', rows.at(-1).id)
    const batch = unwrap(await query)
    if (!batch.length) return rows
    rows.push(...batch)
  }
}

async function authIds(admin) {
  const ids = new Map()
  for (let page = 1; ; page++) {
    const { users } = unwrap(await admin.listUsers({ page, perPage: 100 }))
    for (const user of users) {
      if (user.email) ids.set(user.email.toLowerCase(), user.id)
    }
    if (!users.length) return ids
  }
}

// Never print raw API errors, request headers or client configuration.
function reason(error) {
  const code = String(error?.code || error?.status || '')
  return /^[a-z0-9_]{1,40}$/i.test(code) ? code : 'request_failed'
}

export async function linkUsers(client, apply = false) {
  const rows = await profiles(client)
  const counts = new Map()
  const linked = new Set()
  for (const row of rows) {
    row.identifier = normalize(row.username) ? row.username : row.name
    row.email = internalEmail(row.identifier)
    counts.set(row.email, (counts.get(row.email) ?? 0) + 1)
    if (row.auth_user_id) linked.add(row.auth_user_id)
  }
  const pending = rows.filter(row => row.auth_user_id === null)
  if (!pending.length) return []
  const admin = client.auth.admin
  const ids = await authIds(admin)
  const report = []
  for (const row of pending) {
    const { id, identifier, email } = row
    const entry = { id, identifier, status: '', password: '' }
    report.push(entry)
    try {
      if (!normalize(identifier)) throw { code: 'missing_identifier' }
      if (counts.get(email) > 1) throw { code: 'duplicate_identifier' }
      let authId = ids.get(email)
      if (!authId && apply) {
        const password = randomBytes(18).toString('base64url') + 'aA7!'
        const { data, error } = await admin.createUser({
          email, password, email_confirm: true, user_metadata: { name: row.name },
        })
        if (error) {
          // Another process may have created this user after the initial scan.
          if (!['email_exists', 'user_already_exists'].includes(error.code) &&
              ![409, 422].includes(error.status)) throw error
          authId = (await authIds(admin)).get(email)
          if (!authId) throw error
        } else {
          authId = data.user.id
          entry.password = password
        }
      }
      if (linked.has(authId)) throw { code: 'already_linked_elsewhere' }
      if (!apply) {
        entry.status = authId ? 'would_link_existing' : 'would_create_and_link'
        continue
      }
      if (!authId) throw { code: 'missing_auth_id' }
      let update = client.from('users').update({ auth_user_id: authId })
        .eq('id', id).is('auth_user_id', null).eq('name', row.name)
      update = row.username === null ? update.is('username', null) : update.eq('username', row.username)
      const saved = unwrap(await update.select('auth_user_id').maybeSingle())
      if (saved?.auth_user_id !== authId) throw { code: 'profile_changed_or_inaccessible' }
      linked.add(authId)
      entry.status = entry.password ? 'created_and_linked' : 'linked_existing'
    } catch (error) {
      entry.status = (entry.password ? 'created_link_failed/' : 'failed/') + reason(error)
    }
  }
  return report
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && args[0] !== '--apply')) {
    console.error('Usage: node scripts/link-auth-users.mjs [--apply]')
    process.exitCode = 1
    return
  }
  const apply = args[0] === '--apply'
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key || !url.startsWith('https://')) {
    console.error('Set an HTTPS SUPABASE_URL or VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
    process.exitCode = 1
    return
  }
  console.log(apply ? 'APPLY' : 'DRY RUN', new URL(url).host)
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const report = await linkUsers(client, apply)
  const failed = report.filter(entry => entry.status.includes('/')).length
  console.table(report)
  console.log({ pending: report.length, [apply ? 'linked' : 'ready']: report.length - failed, failed })
  if (failed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('Supabase operation failed', reason(error))
    process.exitCode = 1
  })
}
