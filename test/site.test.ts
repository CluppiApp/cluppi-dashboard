// The built site in a real Chrome against the stand. Seeds: SEED_DIR (or ./seed, not in git).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import { build, preview, type PreviewServer } from 'vite'
import { OWNER } from './db.ts'
import { TOKEN } from './fake-meta.ts'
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

  await t.test('import: 153 posts, 40 replies, 6 ideas, and nothing twice', async () => {
    const seeds = [join(SEEDS, 'plan-seed.json'), join(SEEDS, 'ideas-seed.json')]
    await choose('.import input', ...seeds)
    await page.waitForSelector('.days')
    await page.waitForFunction(() => !document.querySelector('.import'))
    await page.goto(`${base}#/settings`)
    await choose('.import input', ...seeds)
    await see('добавлено 0, уже были 153')
    await see('добавлено 0, уже были 6')
    const [n] = await sql(`select (select count(*) from posts)::int p, (select count(*) from replies)::int r, (select count(*) from ideas)::int i,
      (select count(*) from posts where status = 'published' and published_url is not null)::int links`)
    assert.deepEqual(n, { p: 153, r: 40, i: 6, links: 10 })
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
    await press('Ответ в цепочку', '.card')
    await page.waitForFunction((n) => document.querySelectorAll('.reply').length === n + 1, {}, before)
    await press('Новый пост')
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLTextAreaElement>('.card > textarea.text')].some((x) => !x.value))
    const id = (await sql('select id from posts order by created_at desc limit 1'))[0].id
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => !c.querySelector<HTMLTextAreaElement>(':scope > textarea.text')!.value)!
      card.querySelector('details')!.open = true
      card.querySelector<HTMLButtonElement>('.fields .danger')!.click()
    })
    await page.waitForFunction(() => ![...document.querySelectorAll<HTMLTextAreaElement>('.card > textarea.text')].some((x) => !x.value))
    assert.equal((await sql(`select 1 from posts where id = '${id}'`)).length, 0)
    await day('2026-12-28')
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
    await see('Уже в плане 1')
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

  await t.test('phone: no sideways scroll in any section', async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    for (const section of ['plan', 'ideas', 'files', 'stats', 'settings']) {
      await page.goto(`${base}#/${section}`)
      await page.waitForSelector('.page')
      await new Promise((r) => setTimeout(r, 200))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), section)
      await shot(`phone-${section}`)
    }
  })

  assert.deepEqual(errors, [])
})
