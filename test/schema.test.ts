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

test('import: once, whole, in the time of Kyiv, without touching edits', async () => {
  const run = () => db.as(OWNER, async (c) => (await c.query('select import_plan($1) n', [PLAN])).rows[0].n)
  assert.equal(await run(), 2)
  await db.as(OWNER, (c) => c.query(`update posts set text = 'edited' where text = 'a'`))
  assert.equal(await run(), 0)
  assert.equal(await count(OWNER, 'posts'), 2)
  assert.equal(await count(OWNER, 'replies'), 2)
  const { rows } = await db.as(OWNER, (c) => c.query(`select text, published_at from posts where status = 'published'`))
  assert.equal(rows[0].text, 'edited')
  assert.equal(rows[0].published_at.toISOString(), '2026-12-26T08:30:00.000Z')
  const broken = JSON.stringify([{ ...JSON.parse(PLAN)[0], text: 'new' }, { ...JSON.parse(PLAN)[1], text: 'new', kind: 'nope' }])
  await assert.rejects(db.as(OWNER, (c) => c.query('select import_plan($1)', [broken])))
  assert.equal(await count(OWNER, 'posts'), 2)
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
  await assert.rejects(db.as(null, (c) => c.query('select import_plan($1)', [PLAN])), /permission denied/)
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
