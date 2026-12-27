import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Metrics, Post } from '../src/lib/domain.ts'
import { comparisons, median, outRows, summary, weekExport } from '../src/lib/stats.ts'

const post = (id: string, more: Partial<Post>): Post => ({ id, account_id: 'threads_cluppi', date: '2026-12-28', time: '14:00', time_note: '', kind: 'light', format: 'text',
  text: 'x', media_note: '', hint: '', status: 'published', published_url: null, published_at: '2026-12-28T12:05:00Z', ...more })
const m = (post_id: string, views: number | null, likes = 0): Metrics => ({ post_id, captured_on: '2026-12-29', source: 'api', views, likes, comments: 0, reposts: 0, saves: null, shares: null, quotes: null, reach: null })
const posts = [
  post('a', {}), post('b', { text: 'y'.repeat(151), format: 'photo' }), post('c', { published_at: '2027-01-03T22:30:00Z' }), // 00:30 on Monday in Kyiv
  post('d', {}), post('e', { status: 'planned', published_at: null }),
]
const numbers = new Map([m('a', 100, 10), m('b', 300, 3), m('c', 50), m('d', null)].map((x) => [x.post_id, x]))
const rows = outRows(posts, numbers, (id) => id === 'c')

test('the week and the hour are those of the real publishing in Kyiv', () => {
  assert.deepEqual(rows.map((r) => [r.post.id, r.week, r.hour, r.media]), [['a', '2026-12-28', 14, false], ['b', '2026-12-28', 14, true], ['c', '2027-01-04', 0, true], ['d', '2026-12-28', 14, false]])
})
test('median and summary leave out posts without numbers', () => {
  assert.equal(median([]), null); assert.equal(median([1, 9]), 5); assert.equal(median([9, 1, 2]), 2)
  const s = summary(rows)
  assert.deepEqual([s.count, s.counted, s.views, s.median, s.best!.post.id, s.worst!.post.id], [4, 3, 450, 100, 'b', 'c'])
})
test('comparisons', () => {
  const [length] = comparisons(rows, 'views')
  assert.deepEqual(length.bars, [{ label: 'Длиннее 150', count: 1, value: 300 }, { label: 'До 150 символов', count: 2, value: 75 }])
  assert.equal(comparisons(rows, 'engagement')[0].bars.find((b) => b.label === 'Длиннее 150')!.value, 0.01)
})
test('the export holds the whole week: what went out and what did not', () => {
  const x = weekExport('2026-12-28', posts, rows, new Map(), [{ post_a: 'a', post_b: 'b' }], [])
  assert.deepEqual(x.posts.map((p) => p.id).sort(), ['a', 'b', 'd', 'e'])
  const a = x.posts.find((p) => p.id === 'a')!
  assert.deepEqual([a.published, a.numbers!.engagement, a.numbers!.saves, a.ab_test_with], ['2026-12-28 14:05', 0.1, null, ['b']])
})
