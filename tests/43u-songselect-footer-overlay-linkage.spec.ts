// 43u 号票（D172 + D173 + D174 + D182 + D183，故事 182 / 211 / 485）：选歌页页脚与 Mods / Options 浮层的官方联动、页脚内容、进出场动效、搜索框行为。
//
// 期望值的来源是官方 file:line（逐条写在 `src/screens/SongSelect.svelte` 的 `<style>` 规则表与各 CSS 注释里）和 `.scratch/rebuild/issues/43u-*.md` 的 agent brief；
// 这里**不 import 产品的数值**：时长、缓动、距离、阈值都在本文件独立写一遍，产品改了而这里没改应当红。夹具是 ppy 自造的 MIT 夹具（`src/difficulty/<ruleset>/fixtures`）。
//
// 读动效参数的方式：页面里装一个 `transitionrun` 记录器，事件到达时去 `document.getAnimations()` 里找到那条 `CSSTransition`，读它的 `getTiming()`（时长 / 延迟 / 缓动）与
// `getKeyframes()`（起止值）。这是浏览器实际在跑的参数，不是样式表里的文字；要看「过渡中段」时把这条动画暂停、把 `currentTime` 拨到指定时刻再读计算样式（确定性，不靠墙钟采样）。
//
// 断言组：
//   LINK      Mods 浮层打开 ⇒ Random / Options 下沉（240 ms InOutCubic 淡出 + 下移 100u，之后不可见 / 不可点 / 不可聚焦），页脚内容 60 ms 后显示（400 ms OutQuint）；页脚背景与发光色换色相（150 ms OutQuint）；
//             关闭 ⇒ 按钮从下方 100u 回来（240 ms OutCubic 移动 + 淡入）、页脚内容 200 ms 隐藏、色相换回；摘要条与 Unranked 徽标的几何区域一直没被浮层盖住。
//   CONTENT   页脚内容的位置（1024×768 与 1920×1080）、「全部取消」可用性、排名信息（Ranked / Unranked + 分数倍率）、星级与 BPM（含速率）、四个模式的难度属性与配色。
//   STACK     叠放阈值（640u 投影线）两侧的几何、叠放时的排列次序、折叠 / 悬停展开 / 完全可见之后才更新折叠状态、布局切换 200 ms。
//   COLUMNS   Mods 浮层逐列进出场（30 ms 错开、±700u 交替、400 / 500 ms OutQuint）。
//   OPTIONS   Options 弹层缩放进出场、动作按钮的悬停 / 按下 / 松开 / 点击反馈；清空成绩总可点、隐藏只在能隐藏时列出。
//   KEYS      Backspace 取消全部；搜索框常显；预选与 Enter；空查询 Enter 关浮层。
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods, openSongSelectOptions } from './helpers/songSelect43d'
import { selectDifficulty } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

type Ruleset = 'osu' | 'taiko' | 'catch' | 'mania'

// ---------------------------------------------------------------------------------------------------------------------
// 官方参数（独立写一遍）
// ---------------------------------------------------------------------------------------------------------------------
const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)' // design/_tokens.css `--ease-out-quint`
const OUT_CUBIC = 'cubic-bezier(0.215, 0.61, 0.355, 1)' // `--ease-out-cubic`
const IN_OUT_CUBIC = 'cubic-bezier(0.645, 0.045, 0.355, 1)'
const TOL = 2 / 64

/** 官方两层缩放链的闭式（同 43j）：只用来换算 `--ss-u`。 */
function officialU(w: number, h: number): number {
  const s1 = Math.min(w / 1024, h / 768)
  return Math.min(w / 1024, (h - 40 * s1) / 768)
}

// ---------------------------------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------------------------------
const FIXTURE: Record<Ruleset, string> = {
  osu: 'src/difficulty/osu/fixtures/diffcalc-test.osu',
  taiko: 'src/difficulty/taiko/fixtures/diffcalc-test-strong.osu',
  catch: 'src/difficulty/catch/fixtures/diffcalc-test.osu',
  mania: 'src/difficulty/mania/fixtures/diffcalc-test.osu',
}
const VERSION: Record<Ruleset, string> = { osu: '43u-std', taiko: '43u-taiko', catch: '43u-catch', mania: '43u-mania' }
const SET_ID: Record<Ruleset, number> = { osu: 4_300_101, taiko: 4_300_102, catch: 4_300_103, mania: 4_300_104 }
/** 四份夹具的 [Difficulty] 都是 CS4 / OD7 / AR8.3（见各夹具文件头部），第一个红线是 500 ms 的拍长 ⇒ 120 BPM（`[TimingPoints]` 第一行 `500,500,...`）。 */
const FIXTURE_DIFFICULTY = { cs: 4, od: 7, ar: 8.3 } as const
const FIXTURE_BPM = 120

function buildOsz(ruleset: Ruleset): Buffer {
  let text = readFileSync(fileURLToPath(new URL(`../${FIXTURE[ruleset]}`, import.meta.url)), 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  const withMeta = text.replace(
    /\[Difficulty\]/,
    `[Metadata]\nTitleUnicode:43u ${ruleset}\nTitle:43u ${ruleset}\nArtistUnicode:ppy\nArtist:ppy\nCreator:43u\nVersion:${VERSION[ruleset]}\nTags:\nBeatmapID:0\nBeatmapSetID:${SET_ID[ruleset]}\n\n[Difficulty]`,
  )
  if (withMeta === text || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 [Metadata]')
  const wav = Uint8Array.from(Buffer.from(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }).slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`43u-${ruleset}.osu`]: new TextEncoder().encode(withMeta), 'audio.wav': wav }))
}

async function songSelectWith(page: Page, ruleset: Ruleset): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `43u-${ruleset}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz(ruleset) })
  await expect(page.getByTestId('beatmap-set').filter({ hasText: `43u ${ruleset}` })).toHaveCount(1, { timeout: 20_000 })
  await selectDifficulty(page, { set: `43u ${ruleset}`, version: VERSION[ruleset] })
  await expect(page.getByTestId('footer-mods')).toBeEnabled()
}

async function readU(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

// ---------------------------------------------------------------------------------------------------------------------
// 动画记录器
// ---------------------------------------------------------------------------------------------------------------------
interface TransitionRecord {
  id: string
  type: string | null
  pseudo: string
  property: string
  /** 距最近一次 click 的毫秒数（没有 click 为 NaN）。 */
  sinceClick: number
  duration: number
  delay: number
  easing: string
  from: string | null
  to: string | null
}

/** 清空并（首次）装上记录器：`transitionrun` 一到就去 `getAnimations()` 里取这条过渡的时长 / 延迟 / 缓动 / 起止值。 */
async function resetRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __rec?: unknown[]; __click?: number; __recOn?: boolean }
    w.__rec = []
    w.__click = Number.NaN
    if (w.__recOn) return
    w.__recOn = true
    document.addEventListener('click', () => { w.__click = performance.now() }, true)
    const camel = (p: string): string => (p.startsWith('--') ? p : p.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()))
    document.addEventListener('transitionrun', (event) => {
      const e = event as TransitionEvent
      const target = e.target as HTMLElement
      const pseudo = e.pseudoElement ?? ''
      const matching = document
        .getAnimations()
        .filter((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === e.propertyName && (a.effect as KeyframeEffect | null)?.target === target && ((a.effect as KeyframeEffect).pseudoElement ?? '') === pseudo)
      const anim = matching[matching.length - 1]
      const effect = anim?.effect as KeyframeEffect | undefined
      const timing = effect?.getTiming()
      const kf = effect?.getKeyframes() ?? []
      const key = camel(e.propertyName)
      const pick = (frame: Keyframe | undefined): string | null => (frame && frame[key] !== undefined ? String(frame[key]) : null)
      ;(w.__rec as unknown[]).push({
        id: target.dataset?.testid ?? target.className?.toString() ?? '',
        type: target.getAttribute?.('data-type') ?? null,
        pseudo,
        property: e.propertyName,
        sinceClick: performance.now() - (w.__click ?? Number.NaN),
        duration: Number(timing?.duration ?? Number.NaN),
        delay: Number(timing?.delay ?? Number.NaN),
        easing: timing?.easing ?? '',
        from: pick(kf[0]),
        to: pick(kf[kf.length - 1]),
      })
    }, true)
  })
}

async function records(page: Page): Promise<TransitionRecord[]> {
  return page.evaluate(() => (window as unknown as { __rec: TransitionRecord[] }).__rec.slice())
}

function pick(recs: readonly TransitionRecord[], id: string, property: string, pseudo = ''): TransitionRecord {
  const found = recs.filter((r) => r.id === id && r.property === property && r.pseudo === pseudo)
  expect(found.length, `应有一条 ${id}${pseudo} 的 ${property} 过渡（读到 ${recs.map((r) => `${r.id}:${r.property}`).join(', ')}）`).toBeGreaterThan(0)
  return found[0]!
}

/** 等记录器里出现某条过渡（状态刚变时 `transitionrun` 还没到），返回全部记录。 */
async function recordsWith(page: Page, id: string, property: string, pseudo = ''): Promise<TransitionRecord[]> {
  await expect.poll(async () => (await records(page)).some((r) => r.id === id && r.property === property && r.pseudo === pseudo), { message: `等 ${id}${pseudo} 的 ${property} 过渡`, timeout: 5000 }).toBe(true)
  return records(page)
}

/** 浏览器给出的 transform 串（计算样式是 `matrix(...)`，动画关键帧里是写法本身 `translateY(-26.66px)` / `scale(0.7)`）→ 缩放与纵向位移。 */
function matrixOf(text: string | null): { sx: number; ty: number } {
  if (text === null || text === 'none') return { sx: 1, ty: 0 }
  const matrix = /^matrix\(([^)]*)\)$/.exec(text)
  if (matrix) {
    const v = matrix[1]!.split(',').map(Number)
    return { sx: v[0]!, ty: v[5]! }
  }
  const translate = /^translateY\((-?[\d.]+)px\)$/.exec(text)
  if (translate) return { sx: 1, ty: Number(translate[1]) }
  const scale = /^scale\((-?[\d.]+)\)$/.exec(text)
  if (scale) return { sx: Number(scale[1]), ty: 0 }
  throw new Error(`读不出 transform：${text}`)
}

/** 暂停某元素上的某条过渡，依次把 `currentTime` 拨到 `times`（ms），读出该时刻的计算样式值（透明度 / 缩放 / 纵向位移），最后让它走完。 */
async function sampleTransition(page: Page, testid: string, property: 'opacity' | 'transform', times: readonly number[], pseudo = ''): Promise<{ opacity: number; sx: number; ty: number }[]> {
  return page.evaluate(
    async ({ testid, property, times, pseudo }) => {
      const target = document.querySelector(`[data-testid="${testid}"]`)!
      const find = (): CSSTransition | undefined => {
        const matching = document
          .getAnimations()
          .filter((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === property && (a.effect as KeyframeEffect | null)?.target === target && ((a.effect as KeyframeEffect).pseudoElement ?? '') === pseudo)
        return matching[matching.length - 1]
      }
      let anim = find()
      // 状态刚变时过渡要等下一次样式重算才会建出来：最多等 30 帧。
      for (let i = 0; i < 30 && !anim; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        anim = find()
      }
      if (!anim) throw new Error(`没有找到 ${testid}${pseudo} 的 ${property} 过渡`)
      anim.pause()
      const out: { opacity: number; sx: number; ty: number }[] = []
      for (const t of times) {
        anim.currentTime = t
        const cs = getComputedStyle(target, pseudo || null)
        const m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform)
        out.push({ opacity: Number.parseFloat(cs.opacity), sx: m.a, ty: m.f })
      }
      anim.finish()
      return out
    },
    { testid, property, times, pseudo },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// LINK：页脚联动
// ---------------------------------------------------------------------------------------------------------------------
/** 点「Mods」按钮（先清空并装好记录器）；不等进场落定，调用方要趁过渡还在跑时取样就别在这里等。 */
async function clickModsRecorded(page: Page): Promise<void> {
  await resetRecorder(page)
  await page.getByTestId('footer-mods').click()
}

async function modsSettled(page: Page): Promise<void> {
  await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'open')
}

/** 点关闭钮（先清空并装好记录器），等浮层卸载（出场 500 ms 走完）。 */
async function closeModsRecorded(page: Page): Promise<void> {
  await resetRecorder(page)
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
}

const footerColours = (page: Page) =>
  // 59：发光层读每个按钮自己的强调色（页脚级的 `--ss-footer-glow-colour` 没有了），这里读 Mods 按钮发光层（`::before`）的计算背景。
  page.getByTestId('song-select-footer').evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, glow: getComputedStyle(el.querySelector('[data-testid="footer-mods"]')!, '::before').backgroundImage }))

test.describe('43u LINK：Mods 浮层与页脚的联动', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('LINK-SINK：打开 ⇒ Random / Options 下沉：240 ms InOutCubic 淡出 + 下移 100u、不错开；之后不可见 / 不可点 / 不可聚焦', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    const recs = await records(page)
    for (const id of ['random-button', 'footer-options']) {
      const fade = pick(recs, id, 'opacity')
      expect(fade.duration, `${id} 淡出时长`).toBe(240)
      expect(fade.delay, `${id} 没有错开（官方 ScreenFooter.cs:269 传入的 index、count 都是 0）`).toBe(0)
      expect(fade.easing, `${id} 淡出缓动 = InOutCubic`).toBe(IN_OUT_CUBIC)
      expect(Number(fade.to), `${id} 淡出终点`).toBe(0)
      const move = pick(recs, id, 'transform')
      expect(move.duration, `${id} 下移时长`).toBe(240)
      expect(move.easing, `${id} 下移缓动 = InOutCubic`).toBe(IN_OUT_CUBIC)
      expect(matrixOf(move.from).ty, `${id} 下移起点 0`).toBe(0)
      expect(Math.abs(matrixOf(move.to).ty - 100 * u), `${id} 下移 100u = ${(100 * u).toFixed(2)}px；读到 ${matrixOf(move.to).ty}`).toBeLessThanOrEqual(TOL)
    }

    // 落定之后：Random / Options 不可见、不可点、不可聚焦。
    for (const id of ['random-button', 'footer-options']) {
      const button = page.getByTestId(id)
      await expect(button, `${id} 落定后不可见`).toBeHidden()
      expect(await button.evaluate((el) => (el as HTMLElement).inert), `${id} inert`).toBe(true)
      await button.evaluate((el) => (el as HTMLElement).focus())
      expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null), `${id} 不可聚焦`).not.toBe(id)
      await expect(button.click({ timeout: 800, trial: true }), `${id} 不可点击`).rejects.toThrow()
    }
    expect(errors).toEqual([])
  })

  test('LINK-SINK-MID：下沉过渡的中段取样——InOutCubic 在 1/4 处（60 ms）不透明度约 0.93、1/2 处（120 ms）恰为 0.5（线性是 0.75 / 0.5，OutCubic 在 1/4 处约 0.42）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await page.getByTestId('footer-mods').click()
    const [quarter, half] = await sampleTransition(page, 'random-button', 'opacity', [60, 120])
    expect(quarter!.opacity, `Random 淡出在 60 ms 处应仍接近 1（InOutCubic ≈ 0.93）；读到 ${quarter!.opacity}`).toBeGreaterThan(0.88)
    expect(quarter!.opacity).toBeLessThan(0.98)
    expect(half!.opacity, 'Random 淡出在 120 ms 处 ≈ 0.5').toBeGreaterThan(0.45)
    expect(half!.opacity).toBeLessThan(0.55)
    expect(errors).toEqual([])
  })

  test('LINK-CONTENT-SHOW：页脚内容在按钮被藏起之后 60 ms 才显示，显示 400 ms OutQuint、从上方 20u 移到 0', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    const recs = await records(page)
    const shown = pick(recs, 'mods-footer-content', 'opacity')
    // 下限是判据；上限只防「根本没显示」，随负载放宽（02k 段 B 的口径：下限是合同，上限不是）。
    expect(shown.sinceClick, `页脚内容在 click 之后 ≥ 60 ms 才开始显示；读到 ${shown.sinceClick.toFixed(1)} ms`).toBeGreaterThanOrEqual(55)
    expect(shown.sinceClick).toBeLessThan(600)
    expect(shown.duration, '页脚内容显示 400 ms').toBe(400)
    expect(shown.easing, '页脚内容显示 OutQuint').toBe(OUT_QUINT)
    const move = pick(recs, 'mods-footer-content', 'transform')
    expect(Math.abs(matrixOf(move.from).ty + 20 * u), `页脚内容从上方 20u 移到 0；读到起点 ${matrixOf(move.from).ty}`).toBeLessThanOrEqual(TOL)
    expect(move.duration).toBe(400)
    expect(move.easing).toBe(OUT_QUINT)
    expect(errors).toEqual([])
  })

  test('LINK-HUE：页脚背景在浮层打开时 150 ms OutQuint 换成浮层色相，关闭时 150 ms 换回；按钮发光色不随色相变（49l）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const closedColours = await footerColours(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    const recs = await records(page)
    const bg = pick(recs, 'song-select-footer', 'background-color')
    expect(bg.duration, '页脚背景换色 150 ms').toBe(150)
    expect(bg.easing).toBe(OUT_QUINT)
    // 49l：发光层取按钮自己的强调色（`ScreenFooterButton.cs:255` 的 `buttonAccentColour`），与 `colourProvider` 无关：没有换色过渡，值也不变。
    // 打开前后逐帧读发光层的专门用例在 `49l-footer-glow-fixed.spec.ts`。
    expect(recs.filter((r) => r.id === 'footer-mods' && r.pseudo === '::before'), '发光色没有过渡').toEqual([])
    const openColours = await footerColours(page)
    expect(openColours.bg, '浮层开着时页脚背景换成浮层色相').not.toBe(closedColours.bg)
    expect(openColours.glow, '浮层开着时发光色仍是强调色').toBe(closedColours.glow)

    await closeModsRecorded(page)
    const back = await records(page)
    expect(pick(back, 'song-select-footer', 'background-color').duration, '背景换回 150 ms').toBe(150)
    expect(back.filter((r) => r.id === 'footer-mods' && r.pseudo === '::before'), '发光色没有过渡（关闭）').toEqual([])
    expect(await footerColours(page), '关闭后页脚换回默认色相').toEqual(closedColours)
    expect(errors).toEqual([])
  })

  test('LINK-RETURN：关闭 ⇒ Random / Options 先落在下方 100u 处、透明，再 240 ms OutCubic 移回 0、同时 240 ms OutCubic 淡入', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    await closeModsRecorded(page)
    const back = await records(page)
    for (const id of ['random-button', 'footer-options']) {
      const fade = pick(back, id, 'opacity')
      expect(fade.duration, `${id} 淡入时长`).toBe(240)
      expect(fade.easing, `${id} 淡入缓动 = OutCubic`).toBe(OUT_CUBIC)
      expect(Number(fade.from), `${id} 淡入起点透明`).toBe(0)
      expect(Number(fade.to), `${id} 淡入终点不透明`).toBe(1)
      const move = pick(back, id, 'transform')
      expect(move.duration, `${id} 回位时长`).toBe(240)
      expect(move.easing, `${id} 回位缓动 = OutCubic`).toBe(OUT_CUBIC)
      expect(Math.abs(matrixOf(move.from).ty - 100 * u), `${id} 回位起点在下方 100u`).toBeLessThanOrEqual(TOL)
      expect(matrixOf(move.to).ty, `${id} 回位终点 0`).toBe(0)
    }
    await expect(page.getByTestId('random-button')).toBeVisible()
    await expect(page.getByTestId('footer-options')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('LINK-CONTENT-HIDE：关闭 ⇒ 页脚内容 200 ms OutQuint 上移 20u 并淡出', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    await closeModsRecorded(page)
    const back = await records(page)
    const hide = pick(back, 'mods-footer-content', 'opacity')
    expect(hide.duration, '页脚内容隐藏 200 ms').toBe(200)
    expect(hide.easing).toBe(OUT_QUINT)
    const move = pick(back, 'mods-footer-content', 'transform')
    expect(move.duration).toBe(200)
    expect(Math.abs(matrixOf(move.to).ty + 20 * u), '页脚内容隐藏时上移 20u').toBeLessThanOrEqual(TOL)
    expect(errors).toEqual([])
  })

  for (const check of ['geometry', 'stacking'] as const) {
  test(`LINK-COVER-${check}：摘要条与 Unranked 徽标${check === 'geometry' ? '的几何区域在浮层打开（含进场中）时与浮层不相交' : '的层叠序在浮层打开（含进场中）时高于浮层与背板（暗幕不会盖住它们）'}`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-wu').click() // WU：Unranked ⇒ 摘要条与徽标都出现
    await expect(page.getByTestId('footer-unranked-badge')).toHaveClass(/is-unranked/)
    await closeSongSelectMods(page)

    const probe = () =>
      page.evaluate(() => {
        const rect = (el: Element) => el.getBoundingClientRect()
        const overlay = document.querySelector('[data-testid="mods-overlay"]')
        const backdrop = document.querySelector('.ss-footer-panel-backdrop')
        const z = (el: Element | null): number => (el ? Number.parseInt(getComputedStyle(el).zIndex, 10) || 0 : 0)
        const out: Record<string, { overlaps: boolean; above: boolean }> = {}
        for (const id of ['footer-mods-summary', 'footer-unranked-badge']) {
          const el = document.querySelector(`[data-testid="${id}"]`)!
          const r = rect(el)
          const o = overlay ? rect(overlay) : null
          const overlaps = o !== null && Math.min(r.right, o.right) - Math.max(r.left, o.left) > 0.5 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5
          // 两者本身 `pointer-events: none`，`elementFromPoint` 看不到它们；背板（盖住整个浮层区域上方）与浮层的 z-index 都要低于它们。
          out[id] = { overlaps, above: z(el) > z(overlay) && z(el) > z(backdrop) }
        }
        return out
      })

    await page.getByTestId('footer-mods').click() // 不等落定：进场中就要成立
    for (const [phase, wait] of [['进场中', false], ['落定后', true]] as const) {
      if (wait) await modsSettled(page)
      const state = await probe()
      for (const id of ['footer-mods-summary', 'footer-unranked-badge']) {
        if (check === 'geometry') expect(state[id]!.overlaps, `${phase}：${id} 的区域不与浮层相交`).toBe(false)
        else expect(state[id]!.above, `${phase}：${id} 的层叠序高于浮层与背板（不会被背板的暗幕盖住）`).toBe(true)
      }
    }
    await closeSongSelectMods(page)
    expect(errors).toEqual([])
  })
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// CONTENT：页脚内容
// ---------------------------------------------------------------------------------------------------------------------
async function openAndWaitFooterContent(page: Page): Promise<void> {
  await openSongSelectMods(page)
  await expect(page.getByTestId('mods-footer-content')).toHaveClass(/is-shown/)
  // 淡入（400 ms）走完之后几何才是静息态。
  await expect.poll(() => page.getByTestId('mods-footer-content').evaluate((el) => getComputedStyle(el).opacity), { timeout: 5000 }).toBe('1')
}

for (const vp of [{ label: '1024×768', width: 1024, height: 768 }, { label: '1920×1080', width: 1920, height: 1080 }] as const) {
  test.describe(`43u CONTENT-POS @${vp.label}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('CONTENT-POS：「全部取消」在页脚行左侧，排名信息与谱面属性显示在右侧，都在页脚行（不在浮层主体里）、水平落在页脚内、下沿贴页脚下沿之上 12u；摘要条仍在', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, 'osu')
      const u = await readU(page)
      expect(Math.abs(u - officialU(vp.width, vp.height)), '--ss-u 与闭式一致').toBeLessThan(1e-6)
      await openAndWaitFooterContent(page)
      const f = await page.evaluate(() => {
        const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
        const q = (id: string) => document.querySelector(`[data-testid="${id}"]`)!
        const footer = q('song-select-footer')
        const overlay = q('mods-overlay')
        return {
          footer: rect(footer),
          deselect: rect(q('mod-deselect-all')),
          ranking: rect(q('mod-ranking-status')),
          attributes: rect(q('mod-attributes')),
          inFooter: ['mod-deselect-all', 'mod-ranking-status', 'mod-ranking-text', 'mod-ranking-multiplier', 'mod-attributes'].map((id) => footer.contains(q(id))),
          inOverlay: ['mod-deselect-all', 'mod-ranking-status', 'mod-attributes'].map((id) => overlay.contains(q(id))),
          summary: rect(q('footer-mods-summary')),
        }
      })
      expect(f.inFooter.every(Boolean), '三项（及其文字）都是页脚的子孙').toBe(true)
      expect(f.inOverlay.some(Boolean), '浮层主体里不再有这三项').toBe(false)
      for (const key of ['deselect', 'ranking', 'attributes'] as const) {
        const r = f[key]
        expect(r.left, `${key}：左缘在页脚内`).toBeGreaterThanOrEqual(f.footer.left - 0.5)
        expect(r.right, `${key}：右缘在页脚内`).toBeLessThanOrEqual(f.footer.right + 0.5)
        expect(r.bottom, `${key}：下沿不低于页脚下沿之上 12u`).toBeLessThanOrEqual(f.footer.bottom - 12 * u + 0.5)
      }
      expect(Math.abs(f.deselect.bottom - (f.footer.bottom - 12 * u)), '「全部取消」下沿 = 页脚下沿之上 12u（官方 ScreenFooter.cs:103-108 的 Y = -12）').toBeLessThanOrEqual(TOL * 2)
      expect(Math.abs(f.deselect.width - 200 * u), '「全部取消」宽 200u（ModSelectOverlay.cs:41）').toBeLessThanOrEqual(TOL * 2)
      expect(Math.abs(f.deselect.height - 50 * u), '「全部取消」高 50u').toBeLessThanOrEqual(TOL * 2)
      expect(f.deselect.right, '「全部取消」在排名信息与谱面属性显示的左侧').toBeLessThanOrEqual(Math.min(f.ranking.left, f.attributes.left) + 0.5)
      expect(Math.abs(f.ranking.right - (f.footer.right - 20 * u)), '排名信息右缘 = 页脚右缘 − 20u（ModSelectFooterContent.cs:72）').toBeLessThanOrEqual(TOL * 2)
      expect(Math.abs(f.ranking.bottom - (f.footer.bottom - 12 * u)), '排名信息下沿 = 页脚下沿之上 12u').toBeLessThanOrEqual(TOL * 2)
      expect(f.ranking.height, '排名信息高 50u').toBeGreaterThan(50 * u - TOL * 2)
      expect(f.summary.width, '摘要条仍在').toBeGreaterThan(0)
      expect(errors).toEqual([])
    })
  })
}

test.describe('43u CONTENT：排名信息、「全部取消」、星级与 BPM、难度属性', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('CONTENT-RANKING：Ranked / Unranked 与分数倍率随已选 mod 变化（EZ 0.50x、EZ+DT 0.56x、DT 1.12x，WU ⇒ Unranked）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    const text = page.getByTestId('mod-ranking-text')
    const mult = page.getByTestId('mod-ranking-multiplier')
    const summary = page.getByTestId('footer-mods-summary-multiplier')
    await expect(text).toHaveText('Ranked')
    await expect(mult).toHaveText('1.00x')
    // 倍率的绝对值由 43j 的摘要条与 `mods-score-multiplier-e2e.spec.ts` 守；这里验证页脚内容里的倍率落在同一个值上（滚动 250 ms 走完之后）、方向对。
    await page.getByTestId('mod-chip-ez').click()
    await expect(mult, 'EZ：倍率小于 1，颜色走「难度下降」').toHaveAttribute('data-trend', 'down')
    await expect(mult, 'EZ：与摘要条的倍率一致').toHaveText(((await summary.textContent()) ?? '').trim(), { timeout: 3000 })
    expect(((await mult.textContent()) ?? '').trim(), 'EZ：不再是 1.00x').not.toBe('1.00x')
    await page.getByTestId('mod-chip-ez').click()
    await page.getByTestId('mod-chip-dt').click()
    await expect(mult, 'DT：倍率大于 1，颜色走「难度上升」').toHaveAttribute('data-trend', 'up')
    await expect(mult, 'DT：与摘要条的倍率一致').toHaveText(((await summary.textContent()) ?? '').trim(), { timeout: 3000 })
    await page.getByTestId('mod-chip-dt').click()
    await expect(mult, '全部取消后回到 1.00x').toHaveText('1.00x', { timeout: 3000 })
    await expect(mult).toHaveAttribute('data-trend', 'none')
    await page.getByTestId('mod-chip-wu').click()
    await expect(text).toHaveText('Unranked')
    await expect(page.getByTestId('mod-ranking-status')).toHaveAttribute('data-ranked', 'false')
    await page.getByTestId('mod-chip-wu').click()
    await expect(text).toHaveText('Ranked')
    expect(errors).toEqual([])
  })

  test('CONTENT-RANKING-ROLL：分数倍率 250 ms 滚动（官方 RankingInformationDisplay.cs:166-170），不是瞬跳', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    // 起一个逐帧采样器再点：滚动期间应读到至少 3 个不同的读数（起点、若干中间值、终点）。
    await page.evaluate(() => {
      const w = window as unknown as { __seen?: string[] }
      const el = document.querySelector('[data-testid="mod-ranking-multiplier"]')!
      w.__seen = [el.textContent ?? '']
      const t0 = performance.now()
      const step = (): void => {
        const text = el.textContent ?? ''
        if (w.__seen![w.__seen!.length - 1] !== text) w.__seen!.push(text)
        if (performance.now() - t0 < 1500) requestAnimationFrame(step)
      }
      step()
    })
    await page.getByTestId('mod-chip-ez').click()
    await expect(page.getByTestId('mod-ranking-multiplier')).toHaveAttribute('data-trend', 'down', { timeout: 3000 })
    await page.waitForTimeout(400)
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)
    expect(seen.length, `倍率应滚动而非瞬跳：至少 3 个不同的读数；读到 ${seen.join(' → ')}`).toBeGreaterThanOrEqual(3)
    expect(errors).toEqual([])
  })

  test('CONTENT-DESELECT：「全部取消」只在有非 System mod 时可用，点击清空已选', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    const deselect = page.getByTestId('mod-deselect-all')
    await expect(deselect).toBeDisabled()
    await page.getByTestId('mod-chip-hr').click()
    await expect(deselect).toBeEnabled()
    await page.getByTestId('mod-chip-hd').click()
    await deselect.click()
    await expect(deselect).toBeDisabled()
    for (const id of ['mod-chip-hr', 'mod-chip-hd']) await expect(page.getByTestId(id)).not.toHaveClass(/active/)
    expect(errors).toEqual([])
  })

  /** 官方 `0.0#` 格式：至少一位、至多两位小数。 */
  const fmt = (value: number): string => {
    const text = (Math.round(value * 100) / 100).toFixed(2)
    return text.endsWith('0') ? text.slice(0, -1) : text
  }

  test('CONTENT-BPM：BPM = 谱面 BPM × 速率取整、「N BPM」格式（DT 180、HT 90）；星级显示在左半', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    const bpm = page.getByTestId('mod-attributes-bpm')
    await expect(bpm).toHaveText(`${FIXTURE_BPM} BPM`)
    await expect(page.getByTestId('mod-attributes-star')).toContainText(/\d/)
    await page.getByTestId('mod-chip-dt').click()
    await expect(bpm, `DT：${FIXTURE_BPM} × 1.5`).toHaveText(`${FIXTURE_BPM * 1.5} BPM`, { timeout: 3000 })
    await page.getByTestId('mod-chip-dt').click()
    await page.getByTestId('mod-chip-ht').click()
    await expect(bpm, `HT：${FIXTURE_BPM} × 0.75`).toHaveText(`${FIXTURE_BPM * 0.75} BPM`, { timeout: 3000 })
    expect(errors).toEqual([])
  })

  const ATTRIBUTES: Record<Ruleset, readonly string[]> = {
    osu: ['CS', 'AR', 'OD', 'HP'],
    taiko: ['OD', 'HP', 'SS'],
    catch: ['CS', 'AR', 'HP'],
    mania: ['KC', 'OD', 'HP'],
  }
  for (const ruleset of ['osu', 'taiko', 'catch', 'mania'] as const) {
    test(`CONTENT-ATTRS-${ruleset}：难度属性 = ${ATTRIBUTES[ruleset].join(' / ')}（官方 GetBeatmapAttributesForDisplay）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ruleset)
      await openAndWaitFooterContent(page)
      // 1920×1080 并排：完全可见之后折叠状态更新为展开。
      await expect(page.getByTestId('mod-attributes')).toHaveAttribute('data-collapsed', 'false', { timeout: 5000 })
      const labels = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="mod-attribute-"] .ss-mod-attr-label')].map((el) => el.textContent?.trim() ?? ''))
      expect(labels, `${ruleset} 的属性与顺序`).toEqual([...ATTRIBUTES[ruleset]])
      const value = (label: string) => page.getByTestId(`mod-attribute-${label.toLowerCase()}`).locator('.ss-mod-attr-value')
      const effect = (label: string) => page.getByTestId(`mod-attribute-${label.toLowerCase()}`).getAttribute('data-effect')
      if (ruleset === 'osu') {
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs))
        await expect(value('AR')).toHaveText(fmt(FIXTURE_DIFFICULTY.ar))
        await expect(value('OD')).toHaveText(fmt(FIXTURE_DIFFICULTY.od))
        for (const label of ATTRIBUTES.osu) expect(await effect(label), `${label} 没选 mod 时不变色`).toBe('none')
        await page.getByTestId('mod-chip-ez').click() // EZ：CS / AR / OD / HP 都减半（官方 ModEasy：×0.5）
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs * 0.5), { timeout: 3000 })
        await expect(value('AR')).toHaveText(fmt(FIXTURE_DIFFICULTY.ar * 0.5))
        await expect(value('OD')).toHaveText(fmt(FIXTURE_DIFFICULTY.od * 0.5))
        for (const label of ATTRIBUTES.osu) expect(await effect(label), `${label}：EZ 之后是 reduction`).toBe('reduction')
        await page.getByTestId('mod-chip-hr').click() // HR 与 EZ 互斥，选 HR 取消 EZ：CS ×1.3、AR / OD ×1.4（上限 10）
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs * 1.3), { timeout: 3000 })
        await expect(value('AR')).toHaveText(fmt(Math.min(10, FIXTURE_DIFFICULTY.ar * 1.4)))
        await expect(value('OD')).toHaveText(fmt(Math.min(10, FIXTURE_DIFFICULTY.od * 1.4)))
        for (const label of ATTRIBUTES.osu) expect(await effect(label), `${label}：HR 之后是 increase`).toBe('increase')
        // 配色：白 / 难度下降色 / 难度上升色三者两两不同（官方 `colours.ForModType`）。
        const colour = (label: string) => page.getByTestId(`mod-attribute-${label.toLowerCase()}`).evaluate((el) => getComputedStyle(el).color)
        const increase = await colour('CS')
        await page.getByTestId('mod-chip-hr').click()
        await page.getByTestId('mod-chip-ez').click()
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs * 0.5), { timeout: 3000 })
        const reduction = await colour('CS')
        await page.getByTestId('mod-chip-ez').click()
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs), { timeout: 3000 })
        const white = await colour('CS')
        expect(new Set([white, reduction, increase]).size, `白 ${white} / 下降 ${reduction} / 上升 ${increase}`).toBe(3)
      } else if (ruleset === 'taiko') {
        await expect(value('OD')).toHaveText(fmt(FIXTURE_DIFFICULTY.od))
        await expect(value('SS')).toHaveText('1.0')
        await page.getByTestId('mod-chip-ez').click()
        await expect(value('SS'), 'EZ：滚动速度 ×0.8').toHaveText('0.8', { timeout: 3000 })
        expect(await effect('SS')).toBe('reduction')
      } else if (ruleset === 'catch') {
        await expect(value('CS')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs))
        await expect(value('AR')).toHaveText(fmt(FIXTURE_DIFFICULTY.ar))
        await expect(page.getByTestId('mod-attribute-od'), 'catch 不显示 OD').toHaveCount(0)
      } else {
        await expect(value('KC')).toHaveText(fmt(FIXTURE_DIFFICULTY.cs))
        await expect(value('OD')).toHaveText(fmt(FIXTURE_DIFFICULTY.od))
        expect(await effect('KC'), 'KC 不受 mod 影响').toBe('none')
      }
      expect(errors).toEqual([])
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// STACK：叠放阈值、折叠与悬停展开
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43u STACK：叠放阈值与折叠', () => {
  test('STACK-THRESHOLD：以「最后一个按钮右缘 > 内容区右缘 − 640u」为界（高 768，宽 1180 / 1210 叠放，1232 / 1300 并排）；叠放时排名信息在下、属性在上、右缘对齐；并排时排名信息在最右、属性在左、下沿对齐、间距 30u', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1300, height: 768 })
    await songSelectWith(page, 'osu')
    for (const width of [1180, 1210, 1232, 1300]) {
      await page.setViewportSize({ width, height: 768 })
      const u = officialU(width, 768)
      // 内容区起点 = Mods 按钮右缘 = (312 + 116)u；「全部取消」右缘 = 起点 + 20u + 200u；投影线 = 内容区右缘（= 视口右缘）− 640u。独立于产品写一遍。
      const expectStacked = (312 + 116 + 20 + 200) * u > width - 640 * u
      await openAndWaitFooterContent(page)
      const geo = await page.evaluate(() => {
        const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
        const a = r('mod-attributes')
        const k = r('mod-ranking-status')
        return { attrs: { left: a.left, right: a.right, top: a.top, bottom: a.bottom }, rank: { left: k.left, right: k.right, top: k.top, bottom: k.bottom } }
      })
      if (expectStacked) {
        expect(geo.attrs.bottom, `宽 ${width}：叠放 ⇒ 谱面属性显示在排名信息之上`).toBeLessThanOrEqual(geo.rank.top + 0.5)
        expect(Math.abs(geo.attrs.right - geo.rank.right), `宽 ${width}：叠放 ⇒ 右缘对齐`).toBeLessThanOrEqual(0.6)
        expect(Math.abs(geo.rank.top - geo.attrs.bottom - 10 * u), `宽 ${width}：叠放 ⇒ 纵向间距 10u`).toBeLessThanOrEqual(0.6)
      } else {
        expect(geo.attrs.right, `宽 ${width}：并排 ⇒ 谱面属性显示在排名信息左边`).toBeLessThanOrEqual(geo.rank.left + 0.5)
        expect(Math.abs(geo.attrs.bottom - geo.rank.bottom), `宽 ${width}：并排 ⇒ 下沿对齐`).toBeLessThanOrEqual(0.6)
        expect(Math.abs(geo.rank.left - geo.attrs.right - 30 * u), `宽 ${width}：并排 ⇒ 水平间距 30u`).toBeLessThanOrEqual(0.6)
      }
      await closeSongSelectMods(page)
    }
    expect(errors).toEqual([])
  })

  test('STACK-COLLAPSE：叠放时难度属性折叠不可见，悬停后 250 ms OutQuint 展开（盒子宽度同步）、移开后 250 ms 收起', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    const attrs = page.getByTestId('mod-attributes')
    const right = page.getByTestId('mod-attributes-right')
    const opacity = () => right.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity))
    await page.waitForTimeout(250) // 完全可见之后折叠状态才会更新；给它时间更新到位，再断言叠放时仍是折叠
    await expect(attrs, '叠放：保持折叠').toHaveAttribute('data-collapsed', 'true')
    expect(await opacity(), '叠放：难度属性不可见').toBe(0)
    await resetRecorder(page)
    await attrs.hover()
    await expect.poll(opacity, { timeout: 3000 }).toBe(1)
    const shown = pick(await recordsWith(page, 'mod-attributes-right', 'opacity'), 'mod-attributes-right', 'opacity')
    expect(shown.duration, '悬停展开 250 ms').toBe(250)
    expect(shown.easing, '悬停展开 OutQuint').toBe(OUT_QUINT)
    const columns = pick(await recordsWith(page, 'mod-attributes-right', 'grid-template-columns'), 'mod-attributes-right', 'grid-template-columns')
    expect(columns.duration, '盒子宽度同步 250 ms').toBe(250)
    await resetRecorder(page)
    await page.mouse.move(5, 5)
    await expect.poll(opacity, { timeout: 3000 }).toBe(0)
    const hidden = pick(await recordsWith(page, 'mod-attributes-right', 'opacity'), 'mod-attributes-right', 'opacity')
    expect(hidden.duration, '移开收起 250 ms').toBe(250)
    // 过渡中段：悬停后在 1/4 时刻透明度已明显离开 0（OutQuint 起步快）。
    await attrs.hover()
    const [quarter] = await sampleTransition(page, 'mod-attributes-right', 'opacity', [62.5])
    expect(quarter!.opacity, `OutQuint 在 1/4 时刻应已过半；读到 ${quarter!.opacity}`).toBeGreaterThan(0.55)
    expect(errors).toEqual([])
  })

  test('STACK-COLLAPSE-AFTER-VISIBLE：并排时折叠状态只在页脚内容完全可见（60 + 400 ms）之后才更新为展开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1920, height: 1080 })
    await songSelectWith(page, 'osu')
    await page.evaluate(() => {
      const w = window as unknown as { __flip?: number; __open?: number }
      document.addEventListener('click', () => { w.__open = performance.now() }, { capture: true, once: true })
    })
    await page.getByTestId('footer-mods').click()
    await page.evaluate(() => {
      const w = window as unknown as { __flip?: number }
      const el = document.querySelector('[data-testid="mod-attributes"]')!
      if (el.getAttribute('data-collapsed') === 'false') w.__flip = -1
      new MutationObserver(() => { if (el.getAttribute('data-collapsed') === 'false' && w.__flip === undefined) w.__flip = performance.now() }).observe(el, { attributes: true, attributeFilter: ['data-collapsed'] })
    })
    await expect(page.getByTestId('mod-attributes')).toHaveAttribute('data-collapsed', 'false', { timeout: 5000 })
    const delta = await page.evaluate(() => {
      const w = window as unknown as { __flip?: number; __open?: number }
      return (w.__flip ?? Number.NaN) - (w.__open ?? Number.NaN)
    })
    expect(delta, `并排：展开发生在打开之后 ≥ 60 + 400 ms（页脚内容完全可见之后）；读到 ${delta.toFixed(0)} ms`).toBeGreaterThanOrEqual(440)
    expect(errors).toEqual([])
  })

  test('STACK-SWITCH：并排 ↔ 叠放切换时，子项各自 200 ms OutQuint 滑到新位置', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1300, height: 768 })
    await songSelectWith(page, 'osu')
    await openAndWaitFooterContent(page)
    await page.evaluate(() => {
      const w = window as unknown as { __flipSeen?: { duration: number; easing: string }[] }
      w.__flipSeen = []
      const info = document.querySelector('.ss-footer-info')!
      const t = window.setInterval(() => {
        for (const a of document.getAnimations()) {
          const effect = a.effect as KeyframeEffect | null
          if (effect && effect.target && effect.target.parentElement === info && !(a instanceof CSSTransition)) {
            const timing = effect.getTiming()
            w.__flipSeen!.push({ duration: Number(timing.duration), easing: String(timing.easing) })
          }
        }
      }, 16)
      setTimeout(() => clearInterval(t), 3000)
    })
    await page.setViewportSize({ width: 1180, height: 768 }) // 并排 → 叠放
    await expect(page.getByTestId('mods-footer-content')).toHaveAttribute('data-stacked', 'true')
    await expect.poll(() => page.evaluate(() => (window as unknown as { __flipSeen: unknown[] }).__flipSeen.length), { timeout: 3000 }).toBeGreaterThan(0)
    const seen = await page.evaluate(() => (window as unknown as { __flipSeen: { duration: number; easing: string }[] }).__flipSeen)
    expect(seen[0]!.duration, '布局切换 200 ms').toBe(200)
    expect(seen[0]!.easing, '布局切换 OutQuint').toBe(OUT_QUINT)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// COLUMNS：逐列进出场
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43u COLUMNS：Mods 浮层逐列进出场', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })
  /** 官方列序（ModSelectOverlay.cs:330-334）。 */
  const ORDER = ['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun'] as const
  const presentTypes = (recs: readonly TransitionRecord[]) => ORDER.filter((type) => recs.some((r) => r.type === type && r.property === 'transform' && r.id.startsWith('mod-chip-')))

  test('COLUMNS-ENTER：预设列是第 0 列（延迟 0、从上方 −700u）；每个有可见卡的类型一列从序号 1 起：延迟 = 序号 × 30 ms、偶数列从上方 −700u、奇数列从下方 +700u、400 ms OutQuint 进入；上方内容 400 ms OutQuint 淡入', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    const entered = await records(page)
    const present = presentTypes(entered)
    expect(present.length, `osu 谱面至少应有 3 个类型（读到 ${present.join(', ')}）`).toBeGreaterThanOrEqual(3)
    // 49c：`ModSelectOverlay.PopIn` 遍历 `columnFlow` 的全部列（`:489-506`），预设列不是 `ModColumn`、不会 `allFiltered`，占序号 0；类型列从序号 1 起。
    const presetMove = pick(entered, 'mod-preset-column', 'transform')
    expect(presetMove.delay, '预设列序号 0：延迟 0').toBe(0)
    expect(presetMove.duration, '预设列进入 400 ms').toBe(400)
    expect(presetMove.easing, '预设列进入 OutQuint').toBe(OUT_QUINT)
    expect(Math.abs(matrixOf(presetMove.from).ty + 700 * u), `预设列起点 −700u = ${(-700 * u).toFixed(1)}px；读到 ${matrixOf(presetMove.from).ty}`).toBeLessThanOrEqual(TOL * 4)
    expect(matrixOf(presetMove.to).ty, '预设列终点 0').toBe(0)
    expect(pick(entered, 'mod-preset-column', 'opacity').delay, '预设列淡入延迟 0').toBe(0)
    for (const [index, type] of present.entries()) {
      const rank = index + 1
      const chips = entered.filter((r) => r.type === type && r.property === 'transform' && r.id.startsWith('mod-chip-'))
      expect(chips.length, `${type} 有卡`).toBeGreaterThan(0)
      const startY = (rank % 2 === 0 ? -700 : 700) * u
      for (const chip of chips) {
        expect(chip.delay, `${chip.id}（${type}，第 ${rank} 列）延迟 ${rank * 30} ms`).toBe(rank * 30)
        expect(chip.duration, `${chip.id} 进入 400 ms`).toBe(400)
        expect(chip.easing, `${chip.id} 进入 OutQuint`).toBe(OUT_QUINT)
        expect(Math.abs(matrixOf(chip.from).ty - startY), `${chip.id} 起点 ${rank % 2 === 0 ? '−' : '+'}700u = ${startY.toFixed(1)}px；读到 ${matrixOf(chip.from).ty}`).toBeLessThanOrEqual(TOL * 4)
        expect(matrixOf(chip.to).ty, `${chip.id} 终点 0`).toBe(0)
        const fade = pick(entered, chip.id, 'opacity')
        expect(fade.delay, `${chip.id} 淡入延迟同列`).toBe(rank * 30)
        expect(fade.duration).toBe(400)
      }
    }
    // 上方内容（设置行、搜索框）：400 ms OutQuint 淡入并移到 0。
    const above = entered.filter((r) => r.id.includes('ss-mod-above') && r.property === 'opacity')
    expect(above.length, '浮层上方内容淡入').toBeGreaterThan(0)
    for (const r of above) {
      expect(r.duration).toBe(400)
      expect(r.easing).toBe(OUT_QUINT)
    }
    expect(errors).toEqual([])
  })

  test('COLUMNS-EXIT：退出各列 500 ms OutQuint 无延迟飞回各自方向并淡出；上方内容 250 ms 淡出；浮层整体 500 ms 淡出', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await clickModsRecorded(page)
    await modsSettled(page)
    const present = presentTypes(await records(page))
    await closeModsRecorded(page)
    const left = await records(page)
    // 49c：预设列占序号 0（`ModSelectOverlay.PopOut` `:549-573`）：500 ms OutQuint、无延迟、飞向上方 −700u；类型列的方向从序号 1 起交替。
    const presetOut = pick(left, 'mod-preset-column', 'transform')
    expect(presetOut.delay, '预设列退出不错开').toBe(0)
    expect(presetOut.duration, '预设列退出 500 ms').toBe(500)
    expect(presetOut.easing, '预设列退出 OutQuint').toBe(OUT_QUINT)
    expect(Math.abs(matrixOf(presetOut.to).ty + 700 * u), `预设列退出终点 −700u = ${(-700 * u).toFixed(1)}px；读到 ${matrixOf(presetOut.to).ty}`).toBeLessThanOrEqual(TOL * 4)
    for (const [index, type] of present.entries()) {
      const rank = index + 1
      const endY = (rank % 2 === 0 ? -700 : 700) * u
      for (const chip of left.filter((r) => r.type === type && r.property === 'transform' && r.id.startsWith('mod-chip-'))) {
        expect(chip.delay, `${chip.id} 退出不错开`).toBe(0)
        expect(chip.duration, `${chip.id} 退出 500 ms`).toBe(500)
        expect(chip.easing, `${chip.id} 退出 OutQuint`).toBe(OUT_QUINT)
        expect(Math.abs(matrixOf(chip.to).ty - endY), `${chip.id} 退出终点 ${endY.toFixed(1)}px；读到 ${matrixOf(chip.to).ty}`).toBeLessThanOrEqual(TOL * 4)
      }
    }
    const aboveOut = left.filter((r) => r.id.includes('ss-mod-above') && r.property === 'opacity')
    expect(aboveOut.length, '浮层上方内容淡出').toBeGreaterThan(0)
    for (const r of aboveOut) expect(r.duration, '上方内容退出 250 ms（fade_out_duration / 2）').toBe(250)
    const overlayFade = left.find((r) => r.id === 'mods-overlay' && r.property === 'opacity')
    expect(overlayFade?.duration, '浮层整体淡出 500 ms').toBe(500)
    expect(errors).toEqual([])
  })

  test('COLUMNS-MID：进场中段取样——预设列（序号 0，从上方）在 100 ms 时已离开 −700u、尚未到 0；EZ 所在的第一个类型列（序号 1，延迟 30 ms，从下方）在 100 ms 时位移在 0 与 +700u 之间', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    const u = await readU(page)
    await page.getByTestId('footer-mods').click()
    const [preset] = await sampleTransition(page, 'mod-preset-column', 'transform', [100])
    expect(preset!.ty, `预设列（序号 0，从上方进入）100 ms 处应在 −700u 与 0 之间；读到 ${preset!.ty}`).toBeGreaterThan(-700 * u)
    expect(preset!.ty).toBeLessThan(-1)
    // `currentTime` 含 30 ms 的延迟，所以 100 ms 处这条过渡已走了 70 / 400。
    const [sample] = await sampleTransition(page, 'mod-chip-ez', 'transform', [100])
    expect(sample!.ty, `EZ（序号 1，从下方进入）100 ms 处应在 0 与 +700u 之间；读到 ${sample!.ty}`).toBeLessThan(700 * u)
    expect(sample!.ty).toBeGreaterThan(1)
    await modsSettled(page)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// OPTIONS：弹层动效与动作按钮反馈、条目的出现条件
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43u OPTIONS：弹层与动作按钮', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('OPTIONS-POPOVER-OPEN：打开 scale 0.7 → 1 用 500 ms OutElasticHalf + 250 ms OutQuint 淡入', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await resetRecorder(page)
    await page.getByTestId('footer-options').click()
    await expect(page.getByTestId('options-panel')).toHaveAttribute('data-motion', 'open')
    const opened = await records(page)
    const scale = pick(opened, 'options-panel', 'transform')
    expect(scale.duration, '打开缩放 500 ms').toBe(500)
    expect(scale.easing.startsWith('linear('), `打开缩放用 OutElasticHalf（写成 linear()）；读到 ${scale.easing.slice(0, 40)}`).toBe(true)
    expect(Math.abs(matrixOf(scale.from).sx - 0.7), '起点 0.7').toBeLessThan(1e-6)
    expect(matrixOf(scale.to).sx, '终点 1').toBe(1)
    const fade = pick(opened, 'options-panel', 'opacity')
    expect(fade.duration, '打开淡入 250 ms').toBe(250)
    expect(fade.easing).toBe(OUT_QUINT)
    expect(errors).toEqual([])
  })

  test('OPTIONS-POPOVER-MID：打开缩放的中段取样——OutElasticHalf 在 1/4 处（125 ms）过冲到约 1.153（官方公式 DefaultEasingFunction.cs:129-130）⇒ scale ≈ 0.7 + 0.3 × 1.153 ≈ 1.046', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await page.getByTestId('footer-options').click()
    const [overshoot] = await sampleTransition(page, 'options-panel', 'transform', [125])
    expect(overshoot!.sx, `OutElasticHalf 在 125 ms 处应已过冲（> 1.02）；读到 ${overshoot!.sx}`).toBeGreaterThan(1.02)
    expect(overshoot!.sx).toBeLessThan(1.08)
    expect(errors).toEqual([])
  })

  test('OPTIONS-POPOVER-CLOSE：收起缩到 0.7 用 500 ms OutQuint + 250 ms OutQuint 淡出', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    await resetRecorder(page)
    await page.getByTestId('footer-options-close').click()
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    const closed = await records(page)
    const shrink = pick(closed, 'options-panel', 'transform')
    expect(shrink.duration, '收起缩放 500 ms').toBe(500)
    expect(shrink.easing, '收起缩放 OutQuint').toBe(OUT_QUINT)
    expect(Math.abs(matrixOf(shrink.to).sx - 0.7), '收起终点 0.7').toBeLessThan(1e-6)
    const fadeOut = pick(closed, 'options-panel', 'opacity')
    expect(fadeOut.duration, '收起淡出 250 ms').toBe(250)
    expect(fadeOut.easing).toBe(OUT_QUINT)
    expect(Number(fadeOut.to)).toBe(0)
    expect(errors).toEqual([])
  })

  /** 把鼠标移到「清空成绩」按钮中心；返回按钮的盒与中心。 */
  async function hoverClearScores(page: Page): Promise<{ box: { x: number; y: number; width: number; height: number }; centre: { x: number; y: number } }> {
    const box = (await page.getByTestId('options-clear-scores').boundingBox())!
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(centre.x, centre.y)
    return { box, centre }
  }

  /** `::before` 上脚本起的高光动画（`Animation`，不是 `CSSAnimation`）：返回总长、各关键帧的偏移 / 缓动 / 不透明度，并把它停在 `times` 上读计算样式。 */
  async function readHighlight(page: Page, times: readonly number[]): Promise<{ duration: number; easing: string; keyframes: { offset: number | null; easing: string; opacity: string | null }[]; samples: number[] } | null> {
    return page.evaluate(async (times) => {
      const target = document.querySelector('[data-testid="options-clear-scores"]')!
      const find = (): Animation | undefined => target.getAnimations({ subtree: true }).find((a) => (a.effect as KeyframeEffect).target === target && (a.effect as KeyframeEffect).pseudoElement === '::before')
      let anim = find()
      for (let i = 0; i < 30 && !anim; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        anim = find()
      }
      if (!anim) return null
      const effect = anim.effect as KeyframeEffect
      const timing = effect.getTiming()
      const keyframes = effect.getKeyframes().map((k) => ({ offset: k.offset ?? null, easing: String(k.easing), opacity: k.opacity === undefined ? null : String(k.opacity) }))
      anim.pause()
      const samples = times.map((t) => {
        anim!.currentTime = t
        return Number.parseFloat(getComputedStyle(target, '::before').opacity)
      })
      return { duration: Number(timing.duration), easing: String(timing.easing), keyframes, samples }
    }, times)
  }

  test('OPTIONS-BUTTON-HOVER-IN：悬停高光——::before 上一段 840 ms 动画，前 40 ms 到 0.2、其后 800 ms OutQuint 落到 0.1', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    await hoverClearScores(page)
    const hover = await readHighlight(page, [0, 40, 440, 840])
    expect(hover, '悬停应在 ::before 上启动一条动画').not.toBeNull()
    expect(hover!.duration, '高光动画总长 840 ms（40 + 800）').toBe(840)
    expect(hover!.keyframes.map((k) => k.easing).slice(0, 2), '两段都是 OutQuint').toEqual([OUT_QUINT, OUT_QUINT])
    const [at0, at40, at440, at840] = hover!.samples
    expect(at0, '起点 0').toBeLessThan(0.01)
    expect(at40, '40 ms 处到 0.2').toBeGreaterThan(0.19)
    expect(at40).toBeLessThan(0.21)
    expect(at440, '440 ms 处（第二段的一半，OutQuint ≈ 0.97）已接近 0.1').toBeLessThan(0.115)
    expect(at440).toBeGreaterThan(0.1)
    expect(at840, '终点 0.1').toBeGreaterThan(0.099)
    expect(at840).toBeLessThan(0.101)
    expect(errors).toEqual([])
  })

  test('OPTIONS-BUTTON-HOVER-OUT：悬停离开 ⇒ 高光层从当前值起 800 ms OutQuint 淡出到 0', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    const { box, centre } = await hoverClearScores(page)
    await page.waitForTimeout(150) // 让悬停的那段先起来（此刻高光约 0.12–0.2）
    await page.mouse.move(box.x - 40, centre.y)
    const leave = await readHighlight(page, [0, 400, 800])
    expect(leave, '离开应在 ::before 上启动一条淡出动画').not.toBeNull()
    expect(leave!.duration, '离开淡出 800 ms').toBe(800)
    expect(leave!.easing, '离开淡出 OutQuint').toBe(OUT_QUINT)
    const [at0, at400, at800] = leave!.samples
    expect(at0, '起点 = 离开那一刻的高光值（悬停 150 ms 后，高于终值 0.1）').toBeGreaterThan(0.1)
    expect(at400, '400 ms 处已落到起点的 3% 以内（OutQuint ≈ 0.97）').toBeLessThan(at0! * 0.1)
    expect(at800, '终点 0').toBeLessThan(0.001)
    expect(errors).toEqual([])
  })

  test('OPTIONS-BUTTON-PRESS：按下 ⇒ 缩到 0.9，4000 ms OutQuint', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    const { box, centre } = await hoverClearScores(page)
    await resetRecorder(page)
    await page.mouse.down()
    const pressed = pick(await recordsWith(page, 'options-clear-scores', 'transform'), 'options-clear-scores', 'transform')
    expect(pressed.duration, '按下 4000 ms').toBe(4000)
    expect(pressed.easing, '按下 OutQuint').toBe(OUT_QUINT)
    expect(Math.abs(matrixOf(pressed.to).sx - 0.9), '按下缩到 0.9').toBeLessThan(1e-6)
    await page.mouse.move(box.x - 40, centre.y) // 移出再松开：不触发点击
    await page.mouse.up()
    expect(errors).toEqual([])
  })

  test('OPTIONS-BUTTON-RELEASE：松开 ⇒ 1000 ms OutElastic 弹回 1', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    const { box, centre } = await hoverClearScores(page)
    await resetRecorder(page)
    await page.mouse.down()
    await recordsWith(page, 'options-clear-scores', 'transform') // 先等按下的缩放起来，再让它走完（反转一段还在跑的过渡时 CSS 会按比例缩短时长），然后重置记录器，下面只记松开引起的过渡
    // 只让这个按钮上的 CSS 过渡走完：页面上还有 logo / 频谱的无限动画，`finish()` 它们会抛 InvalidStateError
    await page.evaluate(() => { for (const a of document.querySelector('[data-testid="options-clear-scores"]')!.getAnimations()) a.finish() })
    await resetRecorder(page)
    await page.mouse.move(box.x - 40, centre.y) // 移出再松开：不触发点击
    await page.mouse.up()
    const rebound = pick(await recordsWith(page, 'options-clear-scores', 'transform'), 'options-clear-scores', 'transform')
    expect(rebound.duration, '松开弹回 1000 ms').toBe(1000)
    expect(rebound.easing.startsWith('linear('), `松开用 OutElastic（写成 linear()）；读到 ${rebound.easing.slice(0, 30)}`).toBe(true)
    expect(matrixOf(rebound.to).sx, '弹回终点 1').toBe(1)
    expect(errors).toEqual([])
  })

  test('OPTIONS-BUTTON-FLASH：点击 ⇒ 闪光 800 ms OutQuint（官方 flashLayer.FadeOutFromOne(800, OutQuint)）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    // 清空成绩总可点（D174）：点它会收起弹层并弹确认框，闪光在点击的同一刻起，所以先读动画（对话框的行为另见 OPTIONS-LIST-CLEAR）。
    await page.getByTestId('options-clear-scores').click()
    const flash = await page.evaluate(async () => {
      const target = document.querySelector('[data-testid="options-clear-scores"]')
      const find = (): CSSAnimation | undefined => document.getAnimations().find((a): a is CSSAnimation => a instanceof CSSAnimation && (a.effect as KeyframeEffect | null)?.target === target && (a.effect as KeyframeEffect).pseudoElement === '::after')
      let anim = find()
      for (let i = 0; i < 30 && !anim; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        anim = find()
      }
      if (!anim) return null
      const effect = anim.effect as KeyframeEffect
      return { duration: Number(effect.getTiming().duration), easing: String(effect.getKeyframes()[0]!.easing) } // `animation-timing-function` 作用在关键帧之间
    })
    expect(flash, '点击应在 ::after 上启动闪光').not.toBeNull()
    expect(flash!.duration, '闪光 800 ms').toBe(800)
    expect(flash!.easing, '闪光 OutQuint').toBe(OUT_QUINT)
    expect(errors).toEqual([])
  })

  test('OPTIONS-LIST-CLEAR：清空成绩总是列出且可点（没有成绩也弹确认框）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-clear-scores')).toBeEnabled()
    await page.getByTestId('options-clear-scores').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect(page.getByTestId('confirm-dialog')).toContainText('清空本地成绩')
    await page.getByTestId('confirm-dialog-cancel').click()
    expect(errors).toEqual([])
  })

  test('OPTIONS-LIST-HIDE：单难度集合里「隐藏」不列出（官方 SoloSongSelect.cs:93-94，CanHide 为假就不列）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-hide')).toHaveCount(0)
    await expect(page.getByTestId('options-delete-set'), '自检：别的动作照常在').toBeVisible()
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// KEYS：Backspace 取消全部、搜索框
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43u KEYS：Backspace 与搜索框', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('BACKSPACE：浮层开着、搜索框没聚焦时 Backspace = 取消全部', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-hr').click()
    await page.getByTestId('mod-chip-hd').click()
    await expect(page.getByTestId('mod-chip-hd')).toHaveClass(/active/)
    // 焦点移到浮层标题（非输入控件）：Backspace 取消全部。
    await page.getByTestId('mods-overlay').locator('h2').click()
    expect(await page.evaluate(() => document.activeElement?.tagName), '自检：焦点不在输入框里').not.toBe('INPUT')
    await page.keyboard.press('Backspace')
    for (const id of ['mod-chip-hr', 'mod-chip-hd']) await expect(page.getByTestId(id), `${id} 已被取消`).not.toHaveClass(/active/)
    await expect(page.getByTestId('mod-deselect-all')).toBeDisabled()
    expect(errors).toEqual([])
  })

  test('BACKSPACE-IN-SEARCH：搜索框聚焦时 Backspace 只删文字，不取消 mod', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-hd').click()
    const search = page.getByTestId('mod-panel-search')
    await search.fill('xy') // 搜索词会把卡筛掉；已选的 mod 仍在，由「全部取消」是否可用、摘要条文字来判断
    await search.focus()
    await page.keyboard.press('Backspace')
    await expect(search).toHaveValue('x')
    await expect(page.getByTestId('mod-deselect-all'), '搜索框聚焦时 Backspace 不取消 mod').toBeEnabled()
    await expect(page.getByTestId('footer-mods-summary-mods')).toContainText('HD')
    expect(errors).toEqual([])
  })

  test('SEARCH-SHOWN：搜索框常显，没有「搜索 mod」开关', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    await expect(page.getByTestId('mod-panel-search')).toBeVisible()
    await expect(page.getByTestId('mod-panel-search-toggle'), '开关已移除').toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('SEARCH-PRESELECT：输入后第一个匹配项被预选（描边），空查询没有预选', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    const search = page.getByTestId('mod-panel-search')
    await expect(page.locator('[data-preselected="true"]'), '空查询没有预选').toHaveCount(0)
    await search.fill('hard')
    const hr = page.getByTestId('mod-chip-hr')
    await expect(hr, 'hard ⇒ 预选 HR').toHaveAttribute('data-preselected', 'true')
    await expect(page.locator('[data-preselected="true"]')).toHaveCount(1)
    expect(await hr.evaluate((el) => getComputedStyle(el, '::before').boxShadow), '预选的卡有描边').not.toBe('none')
    expect(errors).toEqual([])
  })

  test('SEARCH-ENTER：Enter 切换预选项并选中输入框里的文字，再按一次取消', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    const search = page.getByTestId('mod-panel-search')
    await search.fill('hard')
    const hr = page.getByTestId('mod-chip-hr')
    await expect(hr).toHaveAttribute('data-preselected', 'true')
    await search.focus()
    await page.keyboard.press('Enter')
    await expect(hr, 'Enter 切换预选项').toHaveClass(/active/)
    const selection = await search.evaluate((el) => ({ start: (el as HTMLInputElement).selectionStart, end: (el as HTMLInputElement).selectionEnd }))
    expect(selection, 'Enter 之后文字被选中').toEqual({ start: 0, end: 4 })
    await page.keyboard.press('Enter')
    await expect(hr, '再按一次 Enter 取消').not.toHaveClass(/active/)
    expect(errors).toEqual([])
  })

  test('SEARCH-ENTER-EMPTY：空查询按 Enter 关浮层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, 'osu')
    await openSongSelectMods(page)
    const search = page.getByTestId('mod-panel-search')
    await search.fill('')
    await search.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('mods-overlay'), '空查询 Enter 关浮层').toHaveCount(0)
    expect(errors).toEqual([])
  })
})
