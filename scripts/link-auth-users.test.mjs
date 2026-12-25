import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { internalEmail, linkUsers } from './link-auth-users.mjs'

test('matches frontend normalization and SHA-256', () => {
  assert.equal(internalEmail(' ABC '), 'user-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad@auth.anis.invalid')
  assert.equal(internalEmail('علي\u200f  حسن'), internalEmail('علي حسن'))
})

test('preview, create, reuse, skip collisions, preserve credentials on link failure, retry', async () => {
  const rows = ['one', null, 'two', 'TWO', 'three', 'four'].map((username, i) =>
    ({ id: i + 1, username, name: 'name' + i, auth_user_id: null }))
  const users = [{ id: 'existing', email: internalEmail('name1') }]
  const passwords = []
  let writes = 0
  const client = createClient('https://mock.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input)
      const params = url.searchParams
      if (init.method === 'POST') {
        writes++
        const { email, password, email_confirm } = JSON.parse(init.body)
        assert.equal(email_confirm, true)
        const user = { id: 'auth' + users.length, email }
        users.push(user)
        if (email === internalEmail('four')) {
          return Response.json({ code: 'email_exists' }, { status: 422 })
        }
        passwords.push(password)
        return Response.json(user)
      }
      if (url.pathname.startsWith('/auth/')) {
        return Response.json({ users: params.get('page') === '1' ? users : [] })
      }
      if (init.method === 'PATCH') {
        writes++
        assert.equal(params.get('auth_user_id'), 'is.null')
        const row = rows.find(r => 'eq.' + r.id === params.get('id'))
        if (row.id === 5 && writes < 8) return Response.json([])
        Object.assign(row, JSON.parse(init.body))
        return Response.json([row])
      }
      return Response.json(params.has('id') ? [] : rows)
    } },
  })
  const preview = await linkUsers(client)
  assert.equal(writes, 0)
  assert.equal(preview[1].status, 'would_link_existing')
  const result = await linkUsers(client, true)
  assert.deepEqual(result.map(r => r.status), [
    'created_and_linked', 'linked_existing', 'failed/duplicate_identifier',
    'failed/duplicate_identifier', 'created_link_failed/profile_changed_or_inaccessible', 'linked_existing',
  ])
  assert.equal(rows[1].auth_user_id, 'existing')
  assert.deepEqual(result.map(r => r.password).filter(Boolean), passwords)
  assert.equal(new Set(passwords).size, 2)
  const retry = await linkUsers(client, true)
  assert.equal(retry.length, 3)
  assert.equal(retry.at(-1).status, 'linked_existing')
  assert.equal(passwords.length, 2)
})
