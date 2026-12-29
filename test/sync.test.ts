import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { handle, type Deps } from '../supabase/functions/stats/handle.ts'
import { match, type Media, type PlanPost } from '../supabase/functions/stats/meta.ts'
import { OWNER, startDb, STRANGER } from './db.ts'
import { fakeMeta, TOKEN, YOUTUBE_KEY } from './fake-meta.ts'

let db: Awaited<ReturnType<typeof startDb>>, meta: ReturnType<typeof fakeMeta>
before(async () => { db = await startDb(54441) })
after(() => db.stop())
beforeEach(() => { meta = fakeMeta() })

const call = async (body: object, headers: Record<string, string> = { authorization: 'Bearer owner' }) => {
  const deps: Deps = { rpc: db.rpc, fetch: meta.fetch, userOf: async (jwt) => (jwt === 'owner' ? OWNER : null) }
  const r = await handle(new Request('http://x/', { method: 'POST', headers, body: JSON.stringify(body) }), deps)
  return { status: r.status, body: await r.json() as any }
}
const rows = async (q: string) => (await db.client.query(q)).rows
const ago = (days: number, time = '14:00:00') => `${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}T${time}+0000`
const post = (id: string, text: string, days: number, numbers: Record<string, number> | null, media_type = 'TEXT_POST') =>
  ({ id, text, permalink: `https://www.threads.com/@cluppi.app/post/${id}`, timestamp: ago(days), media_type, numbers })

test('a post of the plan is found by id, by link, then by the same text nearby', () => {
  const m = (id: string, text: string, at = '2027-01-02T10:00:00.000Z'): Media => ({ id, text, at, permalink: `https://www.threads.com/@a/post/${id}`, format: 'text' })
  const p = (id: string, text: string, more: Partial<PlanPost> = {}): PlanPost => ({ id, text, date: '2027-01-02', status: 'planned', published_url: null, external_id: null, ...more })
  const found = match(
    [m('A', 'x'), m('B', 'changed on the way'), m('C', 'Hello,  world 🔔 again'), m('D', 'short'), m('E', 'Hello, world again'), m('F', 'Shared by hand already'), m('G', 'Went out before, same words')],
    [p('1', 'other', { external_id: 'A' }), p('2', 'old', { published_url: 'https://www.threads.net/@a/post/B?x=1' }), p('3', 'Hello world — again!'),
      p('6', 'Shared by hand already', { status: 'published', published_url: 'https://www.threads.com/share/Fk_6V' }), p('7', 'Went out before, same words', { published_url: 'https://www.threads.com/@a/post/OLD' }),
      p('4', 'short'), p('5', 'Hello world again', { date: '2027-01-20' })])
  assert.deepEqual(Object.fromEntries(found), { A: '1', B: '2', C: '3', F: '6' })
})

test('a stranger, a wrong token and a wrong account are refused', async () => {
  assert.equal((await call({ action: 'sync', account_id: 'threads_cluppi' }, {})).status, 401)
  assert.equal((await call({ action: 'connect', account_id: 'x_personal', token: TOKEN.threads_cluppi })).status, 400)
  assert.equal((await call({ action: 'connect', account_id: 'constructor', token: TOKEN.threads_cluppi })).status, 400)
  const other = await call({ action: 'connect', account_id: 'threads_personal', token: TOKEN.threads_cluppi })
  assert.match(other.body.error, /@cluppi\.app, а нужен @blind_designer_/)
  const dead = await call({ action: 'connect', account_id: 'threads_cluppi', token: TOKEN.instagram_cluppi })
  assert.match(dead.body.error, /Токен не подходит/)
  assert.ok(!JSON.stringify(dead.body).includes(TOKEN.instagram_cluppi))
  assert.equal((await rows('select 1 from connections')).length, 0)
})

test('sync: marks the plan, adds the rest, keeps numbers by day, repeats without doubles', async () => {
  await db.client.query(`insert into posts (user_id, account_id, date, text, status) values
    ('${OWNER}', 'threads_cluppi', '${ago(1).slice(0, 10)}', 'Planned words here', 'planned'), ('${OWNER}', 'threads_cluppi', '${ago(1).slice(0, 10)}', 'Never went out yet', 'planned')`)
  assert.equal((await call({ action: 'connect', account_id: 'threads_cluppi', token: ` ${TOKEN.threads_cluppi}\n` })).status, 200)
  meta.threads = [
    post('P1', 'Planned words here', 1, { views: 200, likes: 10, replies: 3, reposts: 1, quotes: 1, shares: 2 }),
    post('P2', 'Cluppi says hi to all', 2, { views: 50, likes: 0 }, 'VIDEO'),
    post('P3', 'too few viewers', 3, null),
    { ...post('P4', '', 3, {}), media_type: 'REPOST_FACADE' },
    post('P5', 'very old', 90, { views: 1 }),
  ]
  const first = await call({ action: 'sync', account_id: 'threads_cluppi' })
  assert.deepEqual(first.body, { posts: 3, missed: 1, added: 2, marked: 1 })
  meta.threads[0].numbers!.views = 300
  assert.deepEqual((await call({ action: 'sync', account_id: 'threads_cluppi' })).body, { posts: 3, missed: 1, added: 0, marked: 0 })
  assert.deepEqual(await rows(`select external_id, status, kind, format, views, comments, quotes, saves from posts left join post_metrics on post_id = id where account_id = 'threads_cluppi' order by external_id`), [
    { external_id: 'P1', status: 'published', kind: 'light', format: 'text', views: 300, comments: 3, quotes: 1, saves: null },
    { external_id: 'P2', status: 'published', kind: 'about_cluppi', format: 'reel', views: 50, comments: null, quotes: null, saves: null },
    { external_id: 'P3', status: 'published', kind: 'light', format: 'text', views: null, comments: null, quotes: null, saves: null },
    { external_id: null, status: 'planned', kind: 'light', format: 'text', views: null, comments: null, quotes: null, saves: null },
  ])
  assert.deepEqual(await rows('select followers from account_days'), [{ followers: 120 }])
})

test('the daily job: its key syncs and nothing else; the token is renewed weekly', async () => {
  const cron = { 'x-cron-key': 'the-cron-key' }
  const sync = { action: 'sync', user_id: OWNER, account_id: 'threads_cluppi' }
  assert.equal((await call(sync, { 'x-cron-key': 'guess' })).status, 401)
  assert.equal((await call({ ...sync, action: 'disconnect' }, cron)).status, 401)
  assert.equal((await call(sync, cron)).status, 200)
  assert.ok(!meta.calls.some((c) => c.includes('refresh')))
  await db.client.query(`update connections set refreshed_at = now() - interval '8 days'`)
  assert.equal((await call(sync, cron)).status, 200)
  const [c] = await rows(`select expires_at > now() + interval '59 days' as long, (select secret from vault.secrets where name like 'meta:%') as secret from connections`)
  assert.deepEqual(c, { long: true, secret: `${TOKEN.threads_cluppi}-new` })
})

test('a dead token is told in the settings and spoils no numbers', async () => {
  meta.dead = true
  const r = await call({ action: 'sync', account_id: 'threads_cluppi' })
  assert.equal(r.status, 502)
  const [c] = await rows('select error, synced_at is not null as had from connections')
  assert.match(c.error, /Токен не подходит или истёк/)
  assert.ok(c.had && !c.error.includes('TH'))
  assert.equal((await rows('select 1 from post_metrics')).length, 2)
})

test('Instagram: other names of numbers, and no captions when refused', async () => {
  meta.instagram = [{ id: 'I1', text: 'Dress me up', permalink: 'https://www.instagram.com/reel/I1/', timestamp: ago(1), media_type: 'VIDEO', numbers: { views: 90, reach: 70, likes: 5, comments: 1, saved: 4, shares: 2 } }]
  meta.noCaption = true
  assert.equal((await call({ action: 'connect', account_id: 'instagram_cluppi', token: TOKEN.instagram_cluppi })).status, 200)
  assert.equal((await call({ action: 'sync', account_id: 'instagram_cluppi' })).status, 200)
  assert.deepEqual(await rows(`select views, reach, saves, format, text from posts join post_metrics on post_id = id where account_id = 'instagram_cluppi'`),
    [{ views: 90, reach: 70, saves: 4, format: 'reel', text: '' }])
})

test('Instagram with Unified login: another host, the account found by name, no renewal', async () => {
  meta.instagram = [{ id: 'U1', text: 'Unified', permalink: 'https://www.instagram.com/p/U1/', timestamp: ago(1), media_type: 'IMAGE', numbers: { views: 7, reach: 6, likes: 5, comments: 1, saved: 4, shares: 2 } }]
  assert.equal((await call({ action: 'connect', account_id: 'instagram_cluppi', token: TOKEN.unified })).status, 200)
  await db.client.query(`update connections set refreshed_at = now() - interval '8 days'`)
  assert.equal((await call({ action: 'sync', account_id: 'instagram_cluppi' })).body.posts, 1)
  assert.deepEqual(await rows(`select views, saves, format from posts join post_metrics on post_id = id where external_id = 'U1'`), [{ views: 7, saves: 4, format: 'photo' }])
  assert.ok(meta.calls.includes('/v27.0/17/media') && !meta.calls.some((c) => c.includes('refresh')))
})

test('radar: the key, the search, yesterday next to today, the limit', async () => {
  const at = new Date(Date.now() - 3 * 86_400_000).toISOString()
  meta.youtube = [
    { id: 'y1', title: 'Pause Challenge hard', at, views: 500 }, { id: 'y2', title: 'Other', description: '#pausechallenge', at, views: 900 },
    { id: 'y3', title: 'Not about it', at, views: 9_000_000 }, { id: 'y4', title: '#pausechallenge long', at, views: 70, duration: 'PT3M20S' },
  ]
  assert.equal((await call({ action: 'radar' })).status, 400)
  const wrong = await call({ action: 'radar_key', key: 'AIzaWrongWrongWrongWrong' })
  assert.deepEqual([wrong.status, wrong.body.error], [502, 'Ключ YouTube не подходит'])
  assert.equal((await call({ action: 'radar_key', key: ` ${YOUTUBE_KEY} ` })).status, 200)
  await db.as(OWNER, (c) => c.query(`insert into radar_tags (tag) values ('pausechallenge'), ('other_tag')`))
  await assert.rejects(db.as(OWNER, (c) => c.query(`insert into radar_tags (tag) values ('two words')`)), /check constraint/)
  assert.deepEqual((await call({ action: 'radar', tag: 'pausechallenge' })).body, { videos: 2 })
  assert.equal(meta.calls.filter((c) => c.includes('/search')).length, 1)
  await db.client.query('update radar_videos set seen_on = seen_on - 1')
  meta.youtube[0].views = 800
  assert.equal((await call({ action: 'radar', user_id: OWNER }, { 'x-cron-key': 'the-cron-key' })).status, 200)
  assert.deepEqual(await rows('select video_id, tags, views::int, before_views::int from radar_videos order by 1'),
    [{ video_id: 'y1', tags: ['pausechallenge'], views: 800, before_views: 500 }, { video_id: 'y2', tags: ['pausechallenge'], views: 900, before_views: 900 }])
  meta.quota = true
  assert.equal((await call({ action: 'radar' })).status, 502)
  const [state] = await rows('select error from radar')
  assert.match(state.error, /на сегодня закончились/)
  meta.quota = false
  await db.client.query(`update radar_videos set published_at = now() - interval '29 days' where video_id = 'y2'`)
  meta.youtube = [meta.youtube[0]]
  await call({ action: 'radar' })
  assert.equal((await rows('select 1 from radar_videos')).length, 1) // nothing older than YouTube allows
  for (const t of ['radar', 'radar_tags', 'radar_videos']) assert.equal((await db.as(STRANGER, (c) => c.query(`select * from ${t}`))).rowCount, 0)
  for (const q of [`select radar_input('${OWNER}')`, `update radar set error = 'x'`, `delete from radar_videos`]) await assert.rejects(db.as(OWNER, (c) => c.query(q)), /permission denied/)
  assert.equal((await call({ action: 'radar_key_drop' })).status, 200)
  assert.equal((await rows(`select 1 from vault.secrets where name like 'youtube:%'`)).length + (await rows('select 1 from radar_videos')).length, 0)
})

test('the token and its functions are closed to the site; strangers see no connections', async () => {
  for (const q of ['select * from vault.secrets', `select sync_input('${OWNER}', 'threads_cluppi', '2020-01-01')`, `select is_cron('x')`, `select connection_drop('${OWNER}', 'threads_cluppi')`,
    `update connections set error = 'x'`, `insert into account_days values ('${OWNER}', 'snapchat', '2027-01-01', 1)`])
    for (const who of [OWNER, null]) await assert.rejects(db.as(who, (c) => c.query(q)), /permission denied/, q)
  for (const t of ['connections', 'account_days', 'ab_tests']) assert.equal((await db.as(STRANGER, (c) => c.query(`select * from ${t}`))).rowCount, 0)
  assert.equal((await call({ action: 'disconnect', account_id: 'threads_cluppi' })).status, 200)
  assert.equal((await rows(`select 1 from vault.secrets where name like '%threads_cluppi'`)).length, 0)
})

test('the frequent match: marks the post with its link, asks no numbers', async () => {
  await db.client.query(`insert into posts (user_id, account_id, date, text, status) values ('${OWNER}', 'threads_cluppi', '${ago(1).slice(0, 10)}', 'Frequent words here', 'planned')`)
  assert.equal((await call({ action: 'connect', account_id: 'threads_cluppi', token: TOKEN.threads_cluppi })).status, 200)
  meta.threads = [post('F1', 'Frequent words here', 1, { views: 9, likes: 1 })]
  const before = meta.calls.length
  const r = await call({ action: 'sync', user_id: OWNER, account_id: 'threads_cluppi', numbers: false })
  assert.equal(r.status, 200)
  assert.equal(meta.calls.slice(before).filter((c) => c.includes('/F1')).length, 0)
  assert.deepEqual(await db.client.query(`select status, published_url from posts where text = 'Frequent words here'`).then((x: any) => x.rows), [{ status: 'published', published_url: 'https://www.threads.com/@cluppi.app/post/F1' }])
})

test('the topic tag: the community of a Threads post is kept, a post without one is marked empty', async () => {
  await db.client.query(`insert into posts (user_id, account_id, date, text, status) values ('${OWNER}', 'threads_cluppi', '${ago(1).slice(0, 10)}', 'Topic words here', 'planned')`)
  assert.equal((await call({ action: 'connect', account_id: 'threads_cluppi', token: TOKEN.threads_cluppi })).status, 200)
  meta.threads = [{ ...post('T1', 'Topic words here', 1, null), topic_tag: 'Productivity' }, { ...post('T2', 'Loose post, no tag', 1, null), topic_tag: undefined }]
  assert.equal((await call({ action: 'sync', user_id: OWNER, account_id: 'threads_cluppi', numbers: false })).status, 200)
  assert.deepEqual(await rows(`select text, topic_seen from posts where text = 'Topic words here'`), [{ text: 'Topic words here', topic_seen: 'Productivity' }])
  assert.deepEqual(await rows(`select topic_seen from posts where published_url like '%/T2'`), [{ topic_seen: '' }])
})
