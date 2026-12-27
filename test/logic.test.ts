import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, kyivFromISO, kyivToISO, weekStart } from '../src/lib/dates.ts'
import { engagement, fitFormat, isWebLink, networkOf } from '../src/lib/domain.ts'
import { formatFromNote, readSeed } from '../src/lib/seed.ts'

test('Kyiv time, winter, summer and the days of the change', () => {
  assert.equal(kyivToISO('2026-12-27', '16:00'), '2026-12-27T14:00:00.000Z')
  assert.equal(kyivToISO('2027-07-01', '00:30'), '2027-06-30T21:30:00.000Z')
  for (const [d, t] of [['2027-03-28', '02:30'], ['2027-03-28', '04:30'], ['2027-10-31', '02:30'], ['2027-10-31', '05:00']])
    assert.deepEqual(kyivFromISO(kyivToISO(d, t)), { day: d, time: t })
})

test('weeks start on Monday, across the year', () => {
  assert.equal(weekStart('2027-01-03'), '2026-12-28')
  assert.equal(weekStart('2026-12-28'), '2026-12-28')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
})

test('the format is read from the note', () => {
  const cases = {
    'текст': 'text', 'без ролика': 'text', 'тред из 6 постов': 'text', '—': 'text', '': 'text',
    'текст (или ролик place EN, если сделаешь)': 'text', 'живая иконка cluppi-icon-live в первом ответе': 'text',
    'картинка из 4 иконок, собираешь ты': 'photo', 'фото готово: You said [tomorrow]': 'photo',
    'карусель 6 слайдов: 5 ways': 'carousel', 'сторис, живая иконка + стикер': 'story',
    'закреплённые сторис «Hi», 6 кадров 9:16': 'story', 'живая иконка': 'reel', 'рилс 9:16': 'reel',
    'place, нужен 9:16 EN': 'reel', '4x5 EN': 'reel', 'первый ролик-объяснялка': 'reel',
  }
  for (const [note, format] of Object.entries(cases)) assert.equal(formatFromNote(note), format, note)
})

test('a broken seed is refused with the place of the fault', () => {
  assert.throws(() => readSeed('{'), /JSON/)
  assert.throws(() => readSeed('[{"date":"2027-01-01","account":"nope","kind":"light","status":"planned"}]'), /Запись 1.*nope/)
})

test('pins, unknown fields and the account taken off', () => {
  const row = { date: '2027-01-01', time: '9:00', account: 'pinterest_cluppi', kind: 'light', status: 'planned', media_note: 'видео 9:16', description: 'x' }
  const seed = readSeed(JSON.stringify([row, { ...row, format: 'pin', title: 'T', link: 'https://cluppi.app' }, { ...row, account: 'instagram_personal' }]))
  assert.ok(seed.type === 'plan')
  assert.deepEqual(seed.rows.map((r) => [r.time, r.format, r.format_given, r.title]), [['09:00', 'video_pin', false, undefined], ['09:00', 'pin', true, 'T']])
  assert.equal(seed.skipped, 1)
  assert.deepEqual(seed.unknown, ['description'])
  assert.throws(() => readSeed(JSON.stringify([{ ...row, format: 'clip' }])), /формат «clip»/)
  assert.throws(() => readSeed(JSON.stringify([{ ...row, link: 'javascript:alert(1)' }])), /не ссылка/)
  assert.equal(fitFormat('threads', 'video_pin'), 'reel')
  assert.equal(fitFormat('pinterest', 'text'), 'pin')
})

test('engagement and links', () => {
  assert.deepEqual(['https://vm.tiktok.com/x', 'https://www.threads.com/@a/post/1', 'https://nottiktok.com/x', 'https://x.com.evil.io', null].map(networkOf), ['TikTok', 'Threads', null, null, null])
  assert.equal(engagement({ views: 200, likes: 10, comments: 4, reposts: 1, saves: 5, shares: 99 }), 0.1)
  assert.equal(engagement({ views: 0, likes: 3 }), null)
  assert.equal(isWebLink('javascript:alert(1)'), false)
})

test('a plan with `planned` and `media` is read as a plan, and a strange file is named so', () => {
  const row = { account: 'instagram_cluppi', kind: 'about_cluppi', status: 'needs_media', format: 'reel', text: 'Pause', planned: '2026-12-29 19:00', media: 'a.mp4' }
  const read = (...rows: object[]) => { const s = readSeed(JSON.stringify(rows)); assert.ok(s.type === 'plan'); return s }
  const seed = read(row, { ...row, planned: '2026-12-30T09:05:00', media: ['a.mp4', 'b.mp4'] }, { ...row, planned: '2026-12-31' })
  assert.deepEqual(seed.rows.map((r) => [r.date, r.time, r.media_note]),
    [['2026-12-29', '19:00', 'a.mp4'], ['2026-12-30', '09:05', 'a.mp4, b.mp4'], ['2026-12-31', null, 'a.mp4']])
  assert.deepEqual(seed.unknown, [])
  assert.throws(() => read({ ...row, planned: '29.12.2026 19:00' }), /Запись 1: не дата «29.12.2026 19:00»/)
  assert.throws(() => read(row, { ...row, planned: undefined }), /Запись 2: нет даты/)
  assert.throws(() => read({ text: 'x' }), /Не похоже ни на план, ни на идеи/)
})

test('a pin with its fields inside the text and a format of another network', () => {
  const pin = { account: 'pinterest', kind: 'about_cluppi', status: 'planned', planned: '2026-12-28 12:00', format: 'reel', text: 'One\n\nTitle: in the middle\n\nTwo\n\nTitle: T: 1\nBoard: B\nLink: https://cluppi.app' }
  const seed = readSeed(JSON.stringify([pin, { ...pin, format: 'photo', title: 'Own', text: 'Text' }]))
  assert.ok(seed.type === 'plan')
  assert.deepEqual(seed.rows.map((r) => [r.account_id, r.format, r.title, r.board, r.link, r.text]), [
    ['pinterest_cluppi', 'video_pin', 'T: 1', 'B', 'https://cluppi.app', 'One\n\nTitle: in the middle\n\nTwo'],
    ['pinterest_cluppi', 'pin', 'Own', undefined, undefined, 'Text']])
})
