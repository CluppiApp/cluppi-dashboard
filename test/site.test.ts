// The built site in a real Chrome against the stand. Seeds: SEED_DIR (or ./seed, not in git).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import { build, preview, type PreviewServer } from 'vite'
import { OWNER } from './db.ts'
import { TOKEN, YOUTUBE_KEY } from './fake-meta.ts'
import { loginHash, startStand } from './stand.ts'

const SEEDS = resolve(process.env.SEED_DIR ?? 'seed')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOTS = process.env.SHOTS
const skip = existsSync(join(SEEDS, 'plan-seed.json')) && existsSync(CHROME) ? false : 'no seeds or no Chrome'

let stand: Awaited<ReturnType<typeof startStand>>, site: PreviewServer, browser: Browser, page: Page
const out = mkdtempSync(join(tmpdir(), 'cluppi-site-'))
const base = 'http://localhost:54410/'
const errors: string[] = []

before(async () => {
  if (skip) return
  process.env.VITE_SUPABASE_URL = 'http://localhost:54400'
  process.env.VITE_SUPABASE_KEY = 'stand'
  ;[stand] = await Promise.all([startStand(), build({ logLevel: 'error', build: { outDir: out, emptyOutDir: true } })])
  site = await preview({ logLevel: 'error', build: { outDir: out }, preview: { port: 54410, strictPort: true } })
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
  page = await browser.newPage()
  page.setDefaultTimeout(8000)
  await page.setViewport({ width: 1360, height: 900 })
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('dialog', (d) => void d.accept())
})
after(async () => {
  await browser?.close(); await site?.close(); await stand?.stop()
  rmSync(out, { recursive: true, force: true })
})

const sql = async (q: string) => (await stand.db.client.query(q)).rows
const press = (text: string, within = '') => page.locator(`${within} ::-p-xpath(.//*[self::button or self::a or self::summary][contains(normalize-space(.), "${text}")])`.trim()).click()
const see = (text: string) => page.waitForFunction((t) => document.body.innerText.includes(t), {}, text)
const sums = async () => { await page.waitForSelector('.sums'); return page.$eval('.sums', (s) => (s as HTMLElement).innerText.replace(/\s+/g, ' ')) }
const saved = () => page.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'Всё сохранено')
const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) as `${string}.png` }) }
const choose = async (selector: string, ...paths: string[]) => (await page.waitForSelector(selector) as any).uploadFile(...paths)
const day = async (d: string) => { await page.$eval('.title input[type=date]', (el, v) => { (el as HTMLInputElement).value = v; el.dispatchEvent(new Event('change', { bubbles: true })) }, d) }

test('the site, from the login to the numbers', { skip }, async (t) => {
  await t.test('login asks for a letter and never makes a new user', async () => {
    await page.goto(base)
    await page.locator('input[type=email]').fill('owner@example.com')
    await press('Прислать ссылку')
    await see('Письмо со ссылкой')
    const letter = stand.state.letters[0] as any
    assert.equal(letter.create_user, false)
    assert.equal(letter.to, base)
    await page.goto('about:blank')
    await page.goto(base + loginHash)
    await see('План пока пуст')
  })

  await t.test('import: 149 posts, 40 replies, 6 ideas, and nothing twice', async () => {
    const seeds = [join(SEEDS, 'plan-seed.json'), join(SEEDS, 'ideas-seed.json')]
    await choose('.import input', ...seeds)
    await see('Пропущены, их аккаунт убран из дашборда: 4')
    assert.match(await sums(), /Добавится 149 Обновится 0/)
    assert.equal((await sql('select 1 from posts')).length, 0)
    await press('Импортировать', 'dialog')
    await page.waitForSelector('.days')
    await page.waitForFunction(() => !document.querySelector('.import'))
    await page.goto(`${base}#/settings`)
    await choose('.import input', ...seeds)
    await see('Менять нечего')
    await see('Без изменений: 149')
    await press('Отмена', 'dialog')
    await see('добавлено 0, уже были 6')
    const [n] = await sql(`select (select count(*) from posts)::int p, (select count(*) from replies)::int r, (select count(*) from ideas)::int i,
      (select count(*) from posts where status = 'published' and published_url is not null)::int links`)
    assert.deepEqual(n, { p: 149, r: 40, i: 6, links: 9 })
  })

  await t.test('«Импорт JSON»: shows the numbers, writes after the press, no doubles', async () => {
    await page.goto(`${base}#/plan`)
    const seed = JSON.parse(readFileSync(join(SEEDS, 'plan-seed.json'), 'utf8')).filter((r: any) => r.date === '2027-01-05' && r.account === 'threads_cluppi')
    const file = join(out, 'plan-new.json')
    writeFileSync(file, JSON.stringify([
      { ...seed[0], text: 'Changed by the file' }, seed[1],
      { date: '2027-01-05', time: '12:00', account: 'pinterest_cluppi', kind: 'about_cluppi', format: 'pin', title: 'Never forget the plants', text: 'A pin', link: 'https://cluppi.app', board: 'Home', media_note: '', hint: '', status: 'planned', published_url: null, replies: [] },
    ]))
    await choose('.import-file', file)
    await page.waitForSelector('.sums')
    assert.match(await sums(), /Добавится 1 Обновится 1/)
    await page.$$eval('dialog details', (d) => d.forEach((x) => { x.open = true }))
    await see('Меняется: текст')
    await shot('import')
    assert.equal((await sql(`select 1 from posts where text = 'Changed by the file'`)).length, 0)
    await press('Импортировать', 'dialog')
    await see('Добавлено 1, обновлено 1')
    await choose('.import-file', file)
    await see('Менять нечего')
    await press('Отмена', 'dialog')
    assert.equal((await sql('select 1 from posts')).length, 150)
    await choose('.import-file', join(SEEDS, 'ideas-seed.json'))
    await see('Это файл идей')
  })

  await t.test('a pin: its fields and formats; the account taken off is nowhere', async () => {
    await day('2027-01-05')
    await press('Pinterest', '.chips')
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
    assert.ok(!(await page.$eval('.chips', (c) => (c as HTMLElement).innerText)).includes('Instagram @blind_designer_'))
    await page.$eval('.card .about', (d) => { (d as HTMLDetailsElement).open = true })
    assert.deepEqual(await page.$$eval('.card select[aria-label="Формат"] option', (o) => o.map((x) => x.textContent)), ['Пин', 'Видео-пин', 'Идея-пин'])
    await page.$eval('.card .pin-more', (d) => { (d as HTMLDetailsElement).open = true })
    await page.locator('.card .idea-title').fill('x'.repeat(101))
    await page.waitForFunction(() => document.querySelector('.card .counter.over')?.textContent === '101 / 100')
    await page.locator('.card .idea-title').fill('Never forget the plants again')
    await page.locator('.card input[type=url]').fill('cluppi')
    await see('Нужна ссылка с https://')
    await page.locator('.card input[type=url]').fill('https://cluppi.app/pin')
    await saved()
    await shot('pin')
    assert.deepEqual(await sql(`select title, link, board, format from posts where account_id = 'pinterest_cluppi'`),
      [{ title: 'Never forget the plants again', link: 'https://cluppi.app/pin', board: 'Home', format: 'pin' }])
    await press('Новый пост')
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 2)
    assert.equal((await sql(`select 1 from posts where account_id = 'pinterest_cluppi' and format = 'pin'`)).length, 2)
    await sql(`delete from posts where account_id = 'pinterest_cluppi' and title = ''`)
    await press('Все', '.chips')
  })

  await t.test('files: upload, preview, live icon on the first reply', async () => {
    await page.goto(`${base}#/files`)
    const icon = join(out, 'cluppi-icon-live.mp4')
    writeFileSync(icon, Buffer.alloc(7 * 1024 * 1024, 1)) // more than one part
    await choose('.drop input', icon, resolve('public/icon.png'), resolve('package.json'))
    await see('Нужно фото или видео')
    await page.waitForFunction(() => document.querySelectorAll('.file').length === 2)
    assert.equal([...stand.objects.values()].find((o) => o.type === 'video/mp4')!.data.length, 7 * 1024 * 1024)
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.file img')].some((i) => i.naturalWidth > 0))
    await shot('files')
    await page.goto(`${base}#/plan`)
    await day('2027-01-03')
    await see('нужна живая иконка')
    await press('Ответы в цепочке', '.card:has(.chain em)')
    await press('Прикрепить живую иконку')
    await page.waitForSelector('.reply .thumbs li')
    assert.equal((await sql('select 1 from attachments where reply_id is not null')).length, 1)
  })

  await t.test('editing saves by itself; a failure is shown and repeated', async () => {
    await page.locator('.card textarea.text').fill('Новый текст')
    await saved()
    assert.equal((await sql(`select 1 from posts where text = 'Новый текст'`)).length, 1)
    stand.state.failWrites = true
    await page.locator('.card textarea.text').fill('Текст без связи')
    await see('Не сохранено. Повторить')
    stand.state.failWrites = false
    await press('Не сохранено')
    await saved()
    assert.equal((await sql(`select 1 from posts where text = 'Текст без связи'`)).length, 1)
  })

  await t.test('marked as published by hand, with numbers', async () => {
    await press('Отметить как вышедший', '.card')
    await page.locator('.published input[type=url]').fill('https://www.threads.com/@x/post/1')
    await press('Сохранить', '.published')
    await saved()
    await press('Вышел', '.numbers')
    await page.waitForSelector('.metrics')
    const inputs = await page.$$('.metrics input')
    await inputs[0].type('200'); await inputs[1].type('10')
    await press('Сохранить цифры')
    await see('Вовлечённость 5,0%')
    const rows = await sql(`select views, likes, comments, status, published_url, published_at is not null as at from post_metrics join posts on posts.id = post_id`)
    assert.deepEqual(rows, [{ views: 200, likes: 10, comments: null, status: 'published', published_url: 'https://www.threads.com/@x/post/1', at: true }])
  })

  await t.test('chain, new post, deleting', async () => {
    const before = await page.$$eval('.reply', (r) => r.length)
    await page.$eval('.card .chain', (d) => { (d as HTMLDetailsElement).open = true })
    await press('Ответ в цепочку', '.card')
    await page.waitForFunction((n) => document.querySelectorAll('.reply').length === n + 1, {}, before)
    await press('Новый пост')
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLTextAreaElement>('.card .main > textarea.text')].some((x) => !x.value))
    const id = (await sql('select id from posts order by created_at desc limit 1'))[0].id
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => !c.querySelector<HTMLTextAreaElement>(':scope .main > textarea.text')!.value)!
      card.querySelector<HTMLDetailsElement>('.about')!.open = true
      card.querySelector<HTMLButtonElement>('.fields .danger')!.click()
    })
    await page.waitForFunction(() => ![...document.querySelectorAll<HTMLTextAreaElement>('.card .main > textarea.text')].some((x) => !x.value))
    assert.equal((await sql(`select 1 from posts where id = '${id}'`)).length, 0)
    await day('2026-12-28')
    await sql(`update posts set status = 'published', published_at = now() where id = (select id from posts where date = '2026-12-28' and account_id = 'threads_cluppi' order by time limit 1)`)
    await page.goto('about:blank'); await page.goto(`${base}#/plan`)
    await press('День'); await day('2026-12-28')
    const heights = await page.$$eval('.even > .card', (c) => c.map((x) => x.getBoundingClientRect().height))
    assert.ok(Math.max(...heights) - Math.min(...heights) < 130, `cards of a day: ${heights}`)
    await shot('day')
  })

  await t.test('week table opens a post; a toast stays above the dialog', async () => {
    await press('Неделя')
    await page.waitForSelector('.slot')
    assert.equal(await page.$$eval('.week tbody tr', (r) => r.length), 8)
    await shot('week')
    await page.locator('.slot').click()
    await page.waitForSelector('dialog[open] .card')
    await page.waitForFunction(() => [...document.querySelectorAll('dialog textarea.text')].every((x) => x.clientHeight > 0 && x.scrollHeight <= x.clientHeight + 1))
    await shot('dialog')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog'))
    await press('День')
  })

  await t.test('an idea goes to the plan', async () => {
    await page.goto(`${base}#/ideas`)
    await shot('ideas')
    await press('В план', '.card')
    await press('Поставить в план')
    await see('В плане 1')
    assert.equal((await sql('select 1 from ideas join posts on posts.id = ideas.post_id')).length, 1)
  })

  await t.test('a deleted file leaves the storage and the posts', async () => {
    await page.goto(`${base}#/files`)
    await page.waitForSelector('.file')
    await page.evaluate(() => [...document.querySelectorAll('.file')].find((f) => f.textContent!.includes('live'))!.querySelector<HTMLButtonElement>('.danger')!.click())
    await page.waitForFunction(() => document.querySelectorAll('.file').length === 1)
    assert.equal(stand.objects.size, 1)
    assert.equal((await sql('select 1 from attachments')).length, 0)
  })

  await t.test('connecting Threads fills the statistics; A/B; export', async () => {
    const plan = await sql(`select id, text, date::text as date from posts where account_id = 'threads_cluppi' and status = 'planned' and date = '2026-12-28' order by time`)
    const words = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
    stand.state.meta.threads = [...plan.map((p: any) => p.text), ...words.map((w) => `${w} post out of the plan ${w === 'Two' ? 'with Cluppi '.repeat(15) : ''}`)].map((text: string, i: number) => ({
      id: `T${i}`, text, permalink: `https://www.threads.com/@cluppi.app/post/T${i}`, media_type: i % 3 ? 'TEXT_POST' : 'VIDEO',
      timestamp: `2026-12-${28 - (i % 5)}T${10 + (i % 4) * 3}:00:00+0000`, numbers: { views: 1300 - i * 71, likes: 20 + i * 4, replies: i % 5, reposts: i % 3, quotes: 0, shares: 1 },
    }))
    await sql(`insert into account_days select '${OWNER}', 'threads_cluppi', d::date, 80 + extract(day from d)::int from generate_series('2026-12-10'::date, '2026-12-24', '1 day') d`)
    await page.goto(`${base}#/settings`)
    await page.waitForSelector('.connection')
    await page.locator('input[aria-label="Токен для Threads @cluppi.app"]').fill(TOKEN.instagram_cluppi)
    await press('Подключить', '.connection:nth-child(2)')
    await see('Токен не подходит')
    await page.locator('input[aria-label="Токен для Threads @cluppi.app"]').fill(TOKEN.threads_cluppi)
    await press('Подключить', '.connection:nth-child(2)')
    await see(`отмечено вышедшими ${plan.length}, добавлено мимо плана 12`)
    assert.ok(!(await page.content()).includes(TOKEN.threads_cluppi))
    await shot('settings')
    await page.goto(`${base}#/stats`)
    await page.waitForSelector('.posts-table')
    await press('Просмотры', '.posts-table')
    assert.match(await page.$eval('.posts-table tbody tr', (r) => (r as HTMLElement).innerText.replace(/\s/g, '')), /1300/)
    const boxes = await page.$$('.posts-table input')
    await boxes[0].click(); await boxes[1].click()
    await press('Связать как A/B')
    await page.waitForSelector('.ab .won')
    await page.hover('.spark')
    await page.evaluate(() => scrollTo(0, 0))
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'stats.png') as `${string}.png`, fullPage: true })
    await page.evaluate(() => { (window as any).blobs = []; const make = URL.createObjectURL; URL.createObjectURL = (b: any) => { (window as any).blobs.push(b); return make(b) } })
    await page.select('select[aria-label="Неделя выгрузки"]', '2026-12-28')
    await press('Выгрузить для Claude')
    const file = JSON.parse(await page.evaluate(() => (window as any).blobs[0].text()))
    assert.ok(file.posts.length > 70 && file.posts.some((p: any) => p.numbers?.views === 1300))
  })

  await t.test('trends: a link is saved once, own hits come from the numbers, a trend goes to the plan', async () => {
    await page.goto(`${base}#/ideas`)
    await press('Тренды')
    await see('Что заходит у нас')
    const add = async (text: string, kind = 'post') => {
      await page.locator('.add-trend input').fill(text)
      await page.select('.add-trend select', kind)
      await press('Сохранить', '.add-trend')
    }
    await add('https://vm.tiktok.com/abc', 'sound')
    await see('Тренд сохранён')
    await see('TikTok · сохранён сегодня')
    await add('https://vm.tiktok.com/abc')
    await see('Эта ссылка уже сохранена')
    await add('Списки вместо голосовых', 'topic')
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 2)
    assert.deepEqual(await sql(`select trend, title, ref_url from ideas where trend is not null order by created_at`),
      [{ trend: 'sound', title: '', ref_url: 'https://vm.tiktok.com/abc' }, { trend: 'topic', title: 'Списки вместо голосовых', ref_url: null }])
    await sql(`update post_metrics set views = 9000 where post_id = (select post_id from post_metrics join posts on id = post_id where account_id = 'threads_cluppi' and published_at > now() - interval '9 days' order by published_at limit 1)`)
    await page.goto('about:blank'); await page.goto(`${base}#/ideas`)
    await press('Тренды')
    await press('Повторить', '.rising')
    await see('Уже в трендах')
    await shot('trends')
    await press('В план', '.card')
    await press('Поставить в план')
    await see('В плане 2')
    assert.equal((await sql(`select 1 from ideas join posts on posts.id = ideas.post_id where trend is not null`)).length, 1)
  })

  await t.test('radar: a hashtag before the key, the key, the videos, into the trends', async () => {
    stand.state.meta.youtube = [1, 2, 3].map((i) => ({ id: `yt${i}`, title: `Pause challenge number ${i}`, at: new Date(Date.now() - i * 86_400_000).toISOString(), views: i * 41000 }))
    await page.goto(`${base}#/ideas`)
    await press('Тренды')
    await page.locator('.radar input').fill('#Pause Challenge')
    await press('Следить', '.radar')
    await see('#pausechallenge')
    await see('когда добавишь ключ YouTube')
    assert.equal(await page.$eval('.radar .row a', (a) => (a as HTMLAnchorElement).href), 'https://www.instagram.com/explore/tags/pausechallenge/')
    await page.goto(`${base}#/settings`)
    await page.locator('input[aria-label="Ключ YouTube"]').fill(YOUTUBE_KEY)
    await press('Подключить', '.connection:has(input[aria-label="Ключ YouTube"])')
    await see('YouTube подключён')
    await sql(`update radar_videos set before_views = 1200, before_on = seen_on - 1 where video_id = 'yt3'`)
    await page.goto('about:blank'); await page.goto(`${base}#/ideas`)
    await press('Тренды')
    await see('Pause challenge number 3')
    await press('В тренды', '.radar')
    await see('Уже в трендах')
    await shot('radar')
    assert.equal((await sql(`select 1 from ideas where ref_url = 'https://www.youtube.com/shorts/yt3' and trend = 'format'`)).length, 1)
  })

  await t.test('phone: no sideways scroll in any section', async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    for (const section of ['plan', 'ideas', 'files', 'stats', 'settings']) {
      await page.goto(`${base}#/${section}`)
      await page.waitForSelector('.page')
      await new Promise((r) => setTimeout(r, 200))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), section)
      await shot(`phone-${section}`)
    }
    await page.goto(`${base}#/ideas`)
    await press('Тренды')
    await page.waitForSelector('.add-trend')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'trends')
    await shot('phone-trends')
  })

  assert.deepEqual(errors, [])
})
