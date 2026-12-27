import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { OWNER, startDb, STRANGER } from './db.ts'

let db: Awaited<ReturnType<typeof startDb>>
before(async () => { db = await startDb(54431) })
after(() => db.stop())

const PLAN = JSON.stringify([
  { date: '2026-12-26', time: '10:30', account_id: 'threads_personal', kind: 'light', format: 'text', text: 'a', status: 'published', published_url: 'https://x.com/1',
    replies: [{ label: 'one', text: '1' }, { label: 'two', text: '2' }] },
  { date: '2026-12-27', time: null, time_note: 'раньше', account_id: 'snapchat', kind: 'about_cluppi', format: 'reel', text: 'b', status: 'planned', replies: [] },
])
const count = async (user: string | null, table: string) =>
  db.as(user, async (c) => Number((await c.query(`select count(*) n from ${table}`)).rows[0].n))

type Row = Record<string, unknown>
const run = (items: Row[], dry = false): Promise<{ action: string; changes: string[] }[]> =>
  db.as(OWNER, async (c) => (await c.query('select import_plan($1, $2) r', [JSON.stringify(items), dry])).rows[0].r)
const actions = async (items: Row[], dry = false) => (await run(items, dry)).map((o) => o.action)
const FILE: Row[] = JSON.parse(PLAN)

test('import: looks first, adds once, whole, in the time of Kyiv', async () => {
  assert.deepEqual(await actions(FILE, true), ['add', 'add'])
  assert.equal(await count(OWNER, 'posts'), 0)
  assert.deepEqual(await actions([...FILE, FILE[0]]), ['add', 'add', 'repeat'])
  assert.deepEqual(await actions(FILE), ['same', 'same'])
  assert.equal(await count(OWNER, 'posts'), 2)
  assert.equal(await count(OWNER, 'replies'), 2)
  const { rows } = await db.as(OWNER, (c) => c.query(`select published_at from posts where status = 'published'`))
  assert.equal(rows[0].published_at.toISOString(), '2026-12-26T08:30:00.000Z')
  await assert.rejects(run([{ ...FILE[0], text: 'new', time: '11:00' }, { ...FILE[1], text: 'new', kind: 'nope' }]))
  assert.equal(await count(OWNER, 'posts'), 2)
})

test('import: the same day, time and account is updated in place', async () => {
  const one = async (q: string) => (await db.as(OWNER, (c) => c.query(q))).rows[0]
  const before = await one(`select id, (select id from replies where text = '1') reply from posts where text = 'a'`)
  const next = { ...FILE[0], text: 'a2', published_url: null, replies: [{ label: 'one', text: '1!' }, { label: 'two', text: '2' }, { label: 'three', text: '3' }] }
  const looked = await run([next], true)
  assert.deepEqual(looked[0], { action: 'update', id: before.id, changes: ['text', 'replies'] })
  assert.equal((await one(`select count(*)::int n from posts where text = 'a2'`)).n, 0)
  assert.deepEqual(await actions([next]), ['update'])
  assert.deepEqual(await actions([next]), ['same'])
  const now = await one(`select id, published_url, (select string_agg(text, ',' order by position) from replies where post_id = posts.id) chain,
    (select text from replies where id = '${before.reply}') reply from posts where text = 'a2'`)
  assert.deepEqual(now, { id: before.id, published_url: 'https://x.com/1', chain: '1!,2,3', reply: '1!' })
  // What has gone out does not come back to the plan; a shorter chain and missing keys delete nothing.
  assert.deepEqual(await actions([{ ...next, status: 'planned' }]), ['out'])
  assert.deepEqual(await actions([{ ...next, replies: [] }]), ['same'])
  const { text, ...noText } = FILE[1]
  assert.deepEqual((await run([{ ...noText, hint: 'h' }]))[0].changes, ['hint'])
  assert.equal((await one(`select text from posts where hint = 'h'`)).text, 'b')
  assert.equal(await count(OWNER, 'posts'), 2)
})

test('import: a post moved by hand is not doubled, two posts of one slot stay two', async () => {
  const slot = { date: '2027-02-01', time: '10:00', account_id: 'x_personal', kind: 'light', format: 'text', status: 'planned', media_note: '', hint: '', time_note: '' }
  const pair = [{ ...slot, text: 'one' }, { ...slot, text: 'two' }]
  assert.deepEqual(await actions(pair), ['add', 'add'])
  assert.deepEqual(await run([pair[1], { ...slot, text: 'one, better' }]).then((r) => r.map((o) => [o.action, o.changes])), [['same', []], ['update', ['text']]])
  await db.as(OWNER, (c) => c.query(`update posts set time = '18:00' where text = 'two'`))
  assert.deepEqual(await actions([pair[1]]), ['moved'])
  // A format set by hand stays while the note is the same.
  await db.as(OWNER, (c) => c.query(`update posts set format = 'photo' where text = 'one, better'`))
  assert.deepEqual(await actions([{ ...slot, text: 'one, better' }]), ['same'])
  assert.deepEqual((await run([{ ...slot, text: 'one, better', format_given: true }]))[0].changes, ['format'])
  await db.as(OWNER, (c) => c.query(`delete from posts where account_id = 'x_personal'`))
})

test('a pin with its fields; the account taken off is gone', async () => {
  const pin = { date: '2027-02-02', time: '10:00', account_id: 'pinterest_cluppi', kind: 'light', format: 'video_pin', status: 'planned', title: 'T', text: 'D', link: 'https://cluppi.app', board: 'B' }
  assert.deepEqual(await actions([pin]), ['add'])
  assert.deepEqual((await run([{ ...pin, title: 'T2', board: 'C' }]))[0].changes, ['board', 'title'])
  await db.as(OWNER, (c) => c.query(`delete from posts where account_id = 'pinterest_cluppi'`))
  const { rows } = await db.client.query(`select 1 from accounts where id = 'instagram_personal'`)
  assert.equal(rows.length, 0)
})

test('an idea becomes a post once, with its files', async () => {
  await db.as(OWNER, async (c) => {
    const idea = (await c.query(`insert into ideas (title, note) values ('T', 'N') returning id`)).rows[0].id
    const file = (await c.query(`insert into files (path, name) values ('p', 'n') returning id`)).rows[0].id
    await c.query('insert into attachments (file_id, idea_id) values ($1, $2)', [file, idea])
    const post = (await c.query(`select idea_to_post($1, 'snapchat', '2027-01-05', '12:00', 'reel') id`, [idea])).rows[0].id
    assert.equal((await c.query('select hint from posts where id = $1', [post])).rows[0].hint, 'T\nN')
    assert.equal((await c.query('select 1 from attachments where post_id = $1', [post])).rowCount, 1)
  })
  await assert.rejects(db.as(OWNER, (c) => c.query(`select idea_to_post((select id from ideas limit 1), 'snapchat', '2027-01-05', null, 'reel')`)), /already/)
})

test('another account and a visitor see and change nothing', async () => {
  await db.as(OWNER, (c) => c.query(`insert into post_metrics (post_id, captured_on, views) select id, '2026-12-27', 5 from posts limit 1`))
  for (const table of ['posts', 'replies', 'ideas', 'files', 'attachments', 'post_metrics']) {
    assert.ok(await count(OWNER, table) > 0, table)
    assert.equal(await count(STRANGER, table), 0, table)
    assert.equal(await db.as(STRANGER, async (c) => (await c.query(`delete from ${table}`)).rowCount), 0, table)
    await assert.rejects(count(null, table), /permission denied/, table)
  }
  await assert.rejects(count(null, 'accounts'), /permission denied/)
  await assert.rejects(db.as(null, (c) => c.query('select import_plan($1, true)', [PLAN])), /permission denied/)
  await assert.rejects(db.as(STRANGER, (c) => c.query(`insert into posts (user_id, account_id, date) values ('${OWNER}', 'snapchat', '2027-01-01')`)), /row-level security/)
  await assert.rejects(db.as(STRANGER, (c) => c.query(`update accounts set handle = 'x'`)), /permission denied/)
})

test('files: only the own folder of the closed bucket', async () => {
  const put = (user: string | null, name: string) => db.as(user, (c) => c.query(`insert into storage.objects (bucket_id, name) values ('media', $1)`, [name]))
  await put(OWNER, `${OWNER}/a.mp4`)
  await assert.rejects(put(STRANGER, `${OWNER}/b.mp4`), /row-level security/)
  await assert.rejects(put(null, `${OWNER}/c.mp4`), /row-level security/)
  assert.equal(await count(OWNER, 'storage.objects'), 1)
  assert.equal(await count(STRANGER, 'storage.objects'), 0)
  assert.equal((await db.client.query('select public from storage.buckets')).rows[0].public, false)
})

test('a link that is not a web address is refused', async () => {
  await assert.rejects(db.as(OWNER, (c) => c.query(`update posts set published_url = 'javascript:alert(1)'`)), /check constraint/)
})
