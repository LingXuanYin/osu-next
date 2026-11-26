// 46d 2b：定宽数字（官方 `fixedWidth`，DOM 实现 `src/shell/FixedWidthText.svelte`）。
//
// 官方语义（框架 `TextBuilder.cs`）：字体 `FixedWidth` 为真时每个字形占一个固定格，格宽来自参考字符，字形在格内居中；
// 排除表里的字符（`. , :`、空格、U+00A0、U+202F）保持自然宽。本仓的有意偏离（leader 2026-10-23 裁定）：
// 缺省参考字符是 `0`（官方 `m`）；HUD 用 `5`（官方 Argon 计数器的参考字符）。格宽量的是参考字符的前进宽（CSS 里能量到的；官方取的是纹理宽，见 `FixedWidthText.svelte` 头注释）。
//
// 两个用例：
//   1. 排行榜成绩分数：同一个卡片位置先后显示 111 与 888（再 1,111 与 8,888），字宽相等，右缘不动；
//      每个格宽 = 缺省参考字符 `0` 的前进宽；千分位逗号保持自然宽。
//   2. 游玩 HUD：分数 / 准确率 / 连击的每个格宽 = 参考字符 `5` 的前进宽（Argon）；连击的 `x` 保持自然宽；
//      三个计数器本身没有阴影（官方 Shadow = false，ArgonCounterTextComponent.cs:147）。
// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { dismissibleButtons } from './helpers/toast38b'
import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { startRowViaMenu } from './helpers/panelMenu293'

const DEMO_OSU = demoOszPayload('osu')

/** 在锚点元素的字体属性下量一段文字的前进宽（屏外的探针 span，量完即摘，不改应用状态）。 */
async function advanceOf(page: Page, anchor: string, text: string): Promise<number> {
  return page.evaluate(
    ({ anchor, text }) => {
      const src = document.querySelector<HTMLElement>(anchor)
      if (!src) throw new Error(`锚点不存在：${anchor}`)
      const cs = getComputedStyle(src)
      const probe = document.createElement('span')
      const st = probe.style
      st.position = 'absolute'
      st.left = '-9999px'
      st.top = '0'
      st.whiteSpace = 'pre'
      st.fontFamily = cs.fontFamily
      st.fontSize = cs.fontSize
      st.fontWeight = cs.fontWeight
      st.fontStyle = cs.fontStyle
      st.letterSpacing = cs.letterSpacing
      probe.textContent = text
      document.body.appendChild(probe)
      const width = probe.getBoundingClientRect().width
      probe.remove()
      return width
    },
    { anchor, text },
  )
}

interface FixedReading {
  text: string
  cellW: number[]
  refAttr: string[]
  glyphs: string[]
  rootW: number
  rootRight: number
  /** 根里所有非格文本（自然宽段）的宽度，按出现顺序。 */
  naturalW: { text: string; w: number }[]
}

/** 读锚点元素里的定宽根（`.fixed-width`）：每个格的宽与 `data-ref`、格内字形、自然宽段。 */
async function readFixed(page: Page, anchor: string): Promise<FixedReading> {
  const reading = await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)
    const root = el?.querySelector<HTMLElement>('.fixed-width')
    if (!el || !root) return null
    const cells = Array.from(root.querySelectorAll<HTMLElement>('.fw-cell'))
    const naturalW: { text: string; w: number }[] = []
    for (const node of Array.from(root.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE) continue
      const text = node.textContent ?? ''
      if (text === '') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      naturalW.push({ text, w: range.getBoundingClientRect().width })
    }
    const rect = root.getBoundingClientRect()
    return {
      text: (root.textContent ?? '').trim(),
      cellW: cells.map((c) => c.getBoundingClientRect().width),
      refAttr: cells.map((c) => c.dataset.ref ?? ''),
      glyphs: Array.from(root.querySelectorAll('.fw-glyph')).map((g) => g.textContent ?? ''),
      rootW: rect.width,
      rootRight: rect.right,
      naturalW,
    }
  }, anchor)
  if (!reading) throw new Error(`锚点下没有定宽根：${anchor}`)
  return reading
}

/**
 * 等分数所在的排行榜卡片的进场动画走完。卡片进场（`LeaderboardPanel.svelte` 的 `lb-card-in`，官方 `Screens/Select/BeatmapLeaderboardWedge.cs:334-339`）：先延迟 200 + 30·i ms，再 300 ms 淡入并从 x = -20 单位位移回 0，
 * 位移期间整张卡（连同里面的分数）的右缘偏左——重载后头 100–300 ms 内右缘从 550.8 走到终值 568.6（门禁间歇红：差 17.7 px）。`score-total` 有字时动画多半还没走完，所以读右缘之前先等卡片的 `getAnimations()` 清空。
 */
async function waitLeaderboardCardSettled(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByTestId('score-total').first().evaluate((el) => el.closest('.lb-card')?.getAnimations().length ?? -1), {
      message: '排行榜卡片的进场动画应在 10 s 内走完（getAnimations() 清空）',
      timeout: 10_000,
    })
    .toBe(0)
}

/** 写入（覆盖）一条成绩：与 `43p` 的 seedScores 同形，id 固定，所以连续写入等于「同一个卡片位置先后换数字」。 */
async function seedOne(page: Page, totalScore: number): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, totalScore }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      const id = 'fw-46d2b'
      const record = {
        id,
        beatmapMd5: meta.beatmapMd5,
        mode: meta.mode,
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        totalScore,
        accuracy: 0.9,
        highestCombo: 10,
        rank: 2,
        mods: [],
        playedAt: Date.parse('2026-02-01'),
      }
      await put(recordsDb, 'records', id, record)
      await put(replaysDb, 'replays', id, { formatVersion: 1, mode: meta.mode, mods: [], frames: [] })
      recordsDb.close()
      replaysDb.close()
    },
    { meta, totalScore },
  )
}

/** 导入 demo 谱面、选中它的第一个难度、打开排行榜标签。 */
async function importDemoAndOpenRanking(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
  const set = page.locator('[data-testid="beatmap-set"]', { hasText: 'osu!standard' }).first()
  await set.waitFor({ state: 'visible', timeout: 60_000 })
  await set.click()
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  // 导入留下的通知托盘会盖住右上角、拦截排序等控件的点击，与本用例无关，先关掉。
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) {
    await dismissibleButtons(page).first().click()
  }
  await page.getByTestId('ranking-tab').click()
}

test.describe('排行榜成绩分数（选歌页，BeatmapLeaderboardScore 的 fixedWidth）', () => {
  test('同一卡片位置先后显示 111 与 888（再 1,111 与 8,888）：字宽相等、右缘不动；格宽 = 缺省参考字符 0 的前进宽；逗号自然宽', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await importDemoAndOpenRanking(page)

    const readings: { value: number; r: FixedReading }[] = []
    for (const value of [111, 888, 1111, 8888]) {
      await seedOne(page, value)
      await reloadToSongSelect(page)
      await clickUnlessSelected(page.getByTestId('beatmap-row').first())
      await page.getByTestId('ranking-tab').click()
      await expect(page.getByTestId('score-total').first()).toHaveText(value.toLocaleString('en-US'), { timeout: 15_000 })
      await waitLeaderboardCardSettled(page)
      readings.push({ value, r: await readFixed(page, '[data-testid="score-total"]') })
    }

    const zero = await advanceOf(page, '[data-testid="score-total"]', '0')
    const comma = await advanceOf(page, '[data-testid="score-total"]', ',')
    const em = await advanceOf(page, '[data-testid="score-total"]', 'm')
    expect(Math.abs(zero - em), '前提：0 与 m 的前进宽不同，格宽才能区分「0」与官方的「m」').toBeGreaterThan(1)
    for (const { value, r } of readings) {
      expect(r.text, `读数文字 ${value}`).toBe(value.toLocaleString('en-US'))
      expect(r.refAttr.every((ref) => ref === '0'), `缺省参考字符应为 0（${value}）：${JSON.stringify(r.refAttr)}`).toBe(true)
      for (const [i, w] of r.cellW.entries()) {
        expect(w, `${value} 的第 ${i} 格宽应等于 0 的前进宽 ${zero.toFixed(3)}`).toBeCloseTo(zero, 1)
        expect(Math.abs(w - em), `${value} 的第 ${i} 格宽不是 m 的前进宽 ${em.toFixed(3)}（缺省参考字符已由 m 改为 0）`).toBeGreaterThan(1)
      }
      expect(r.glyphs.join(''), `格内字形 ${value}`).toBe(value.toLocaleString('en-US').replace(/,/g, ''))
      for (const seg of r.naturalW.filter((s) => s.text.includes(','))) {
        expect(seg.w, `逗号应保持自然宽（${value}）`).toBeCloseTo(comma, 1)
      }
    }

    const [a, b, c, d] = readings.map((x) => x.r)
    expect(a!.rootW, '111 与 888 的字宽相等（同样三格）').toBeCloseTo(b!.rootW, 1)
    expect(a!.rootRight, '111 与 888 的右缘在同一位置').toBeCloseTo(b!.rootRight, 1)
    expect(c!.rootW, '1,111 与 8,888 的字宽相等').toBeCloseTo(d!.rootW, 1)
    expect(c!.rootRight, '1,111 与 8,888 的右缘在同一位置').toBeCloseTo(d!.rootRight, 1)
    expect(errors).toEqual([])
  })
})

// 07b 改写：游玩 HUD 的分数 / 准确率 / 连击不再是 `FixedWidthText`（字体文字 + 参考字符定宽），而是官方 `ArgonCounterTextComponent` 那样的
// 「线框层 + 文字层」自绘数码字形格（`screens/hud/ArgonCounterText.svelte`）。等宽因此由构造保证：每个数字格宽 16 个官方单位、点宽 8，
// 不再有「前进宽」可量。这条测试改为核实这个新事实：格宽 = 16 × u（点 = 8 × u；准确率的小数部分再 × 0.5），HUD 里没有 `FixedWidthText` 节点，三个计数器没有阴影。
test.describe('游玩 HUD（osu! 演示谱面）', () => {
  test('分数 / 准确率 / 连击是自绘字形格：数字格宽 = 16 × u、点宽 = 8 × u；HUD 里没有字体定宽节点；三个计数器没有阴影', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    const set = page.locator('[data-testid="beatmap-set"]', { hasText: 'osu!standard' }).first()
    await set.waitFor({ state: 'visible', timeout: 60_000 })
    await set.click()
    await page.waitForTimeout(900)
    await startRowViaMenu(page, page.locator('[data-testid="beatmap-row"]').first()) // 第一个难度不一定是选中的，走右键菜单的「开始」
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('hud-health')).toBeVisible({ timeout: 40_000 })
    await page.waitForTimeout(1500)

    const viewport = page.viewportSize()!
    const u = Math.min(viewport.width / 1024, viewport.height / 768)
    const fixedWidthNodes = await page.evaluate(() => document.querySelectorAll('[data-testid="hud"] [data-fixed-width], [data-testid="hud"] .fixed-width').length)
    expect(fixedWidthNodes, 'HUD 里不应再有字体定宽（FixedWidthText）节点').toBe(0)

    for (const testid of ['hud-score', 'hud-accuracy', 'hud-combo']) {
      const r = await page.evaluate((id) => {
        const root = document.querySelector(`[data-testid="${id}"]`) as HTMLElement
        const cells = Array.from(root.querySelectorAll('svg.cell')).map((c) => ({
          w: c.getBoundingClientRect().width,
          char: c.getAttribute('data-char') ?? '',
          // 准确率的小数部分是整数部分的一半大小（`ArgonAccuracyCounter.cs:87` Scale = 0.5）；osu / taiko / catch 的连击计数器整体 Scale 1.3（`ArgonSkin.cs:121-125`、`:140-145`）。
          scale: (c.closest('.fraction') ? 0.5 : 1) * (id === 'hud-combo' ? 1.3 : 1),
        }))
        return { cells, shadow: getComputedStyle(root).textShadow }
      }, testid)
      expect(r.cells.length, `${testid} 应有字形格`).toBeGreaterThan(0)
      for (const [i, c] of r.cells.entries()) {
        const expected = (c.char === '.' ? 8 : 16) * c.scale * u
        expect(c.w, `${testid} 第 ${i} 格（${c.char || '线框'}）宽应为 ${expected.toFixed(3)} px，实测 ${c.w.toFixed(3)}`).toBeCloseTo(expected, 1)
      }
      expect(r.shadow, `${testid}：官方 Shadow = false，text-shadow 应为 none`).toBe('none')
    }
    expect(errors).toEqual([])
  })
})
