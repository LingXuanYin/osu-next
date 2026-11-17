// 48u：游玩屏挂着时改「谱面皮肤」「谱面颜色」，立即作用到这一局（官方 `BeatmapSkinProvidingContainer.cs:44-46`：开关变化即 `TriggerSourceChanged`，
// 订阅了皮肤源的部件随之重取贴图与颜色）。已知偏离：新外观的贴图预载完之前继续画旧外观，预载完在同一帧整体换上（不出半新半旧的帧）。
//
// 夹具全是合成的：谱面自带 `[Colours]`（全红，内置调色板里没有纯红）与纯白不透明的皮肤贴图（osu! 的 `hitcircle`、catch 的四种果实），
// 设置预置「连击色归一化」为 0（颜色原样读出，红就是 0xff0000，内置色就是 `DEFAULT_COMBO_COLOURS` 的原值）。
// 读的是渲染器测试钩子里真实 Pixi 节点的状态：osu! 的 `__owOsuFeedback().circles[]`（`kind` = 旧版 / 内置外观，`accentTint` = 圈体 tint），
// catch 的 `__owCatchObjects()`（`look` = 皮肤贴图 / 内置外观，`skinSprite.tint` = 贴图 tint）。每帧一读（页内 rAF 循环），整段序列在 Node 侧判。
//
// 拔线（先红后绿）：基线代码里过渡屏、回放面板改这两个开关挂起到离开游玩屏（`currentSkin.ts` 的 `setSkinSwitches`），
// 开局画面是谱面的图（第一条红）、回放里颜色一直是谱面的红（后两条等不到换色，红）。

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { DEFAULT_COMBO_COLOURS } from '../src/skin/colours.ts'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import {
  advanceToAssembled,
  advanceToRelease,
  dismissNotifications,
  installFocusStub,
  installLoaderClock,
  openLibraryWith,
  reloadAndSelectFirst,
  setLoaderElapsed,
  startFromSelect,
  startReplayFromRanking,
  type OszFile,
} from './helpers/loader16b'
import { buildSolidColorPng } from './helpers/menu05b'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, expandWatchPanel, pressFrames, readScore, seedWatchReplay, silentWav } from './helpers/watch27'
import { scoreFont } from './helpers/skin39i'

test.setTimeout(150_000)

test.use({
  storageState: async ({ baseURL }, use) => {
    if (!baseURL) throw new Error('48u 需要配置里的 use.baseURL')
    await use(firstRunDismissedStorage(new URL(baseURL).origin, { [SETTINGS_SCHEMA.comboColourNormalisation.key]: 0 }))
  },
})

// ---------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------

const BEATMAP_RED = 0xff0000
const BUILTIN_TINTS: ReadonlySet<number> = new Set(DEFAULT_COMBO_COLOURS.map((c) => (c.r << 16) | (c.g << 8) | c.b))
/** 每 4 个物件开一个新连击：内置调色板下画面上同时有几种颜色，「混帧」才有东西可混。 */
const NEW_COMBO_EVERY = 4

interface SkinnedFixture {
  readonly mode: 'osu' | 'catch'
  readonly setId: number
  readonly label: string
  readonly objectTimes: readonly number[]
  readonly audioMs: number
  /** 谱面目录里的皮肤贴图（文件名 → PNG 字节）。 */
  readonly skin: Readonly<Record<string, Uint8Array>>
}

function skinnedOsuText(f: SkinnedFixture): string {
  const objects = f.objectTimes.map((t, i) => `256,192,${t},${i % NEW_COMBO_EVERY === 0 ? 5 : 1},0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${f.mode === 'osu' ? 0 : 2}
StackLeniency: 0

[Metadata]
Title:48u ${f.label}
TitleUnicode:48u ${f.label}
Artist:48u
ArtistUnicode:48u
Creator:48u
Version:${f.label}
Tags:
BeatmapID:0
BeatmapSetID:${f.setId}

[Difficulty]
HPDrainRate:2
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[Colours]
Combo1 : 255,0,0
Combo2 : 255,0,0

[HitObjects]
${objects.join('\n')}
`
}

function skinnedOsz(f: SkinnedFixture): OszFile {
  const files: Record<string, Uint8Array> = { [`${f.label}.osu`]: new TextEncoder().encode(skinnedOsuText(f)), 'audio.wav': silentWav(f.audioMs), ...f.skin }
  return { name: `48u-${f.label}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

const WHITE = buildSolidColorPng(128, 128, [255, 255, 255])

const OSU_SKIN = { 'hitcircle.png': WHITE }
const CATCH_SKIN = { 'fruit-pear.png': WHITE, 'fruit-grapes.png': WHITE, 'fruit-apple.png': WHITE, 'fruit-orange.png': WHITE }

// ---------------------------------------------------------------------------------------------
// 逐帧读数
// ---------------------------------------------------------------------------------------------

/** 一帧：每个在场物件的 [外观, tint]，与这一帧读到的谱面时刻。`items === null` = 钩子还没装（渲染器未建）。 */
interface FrameSample {
  readonly at: number
  readonly trackMs: number | null
  readonly items: readonly (readonly [string, number | null])[] | null
}

/** 页内 rAF 循环，每帧读一次钩子，存到 `window.__48uSamples`。`changedSelector` 给定时，在那个输入框的 `change` 事件上记下时刻。 */
async function startSampler(page: Page, mode: 'osu' | 'catch', changedSelector: string | null = null): Promise<void> {
  await page.evaluate(
    ({ mode, changedSelector }) => {
      type Item = [string, number | null]
      const w = window as unknown as {
        __48uSamples: { at: number; trackMs: number | null; items: Item[] | null }[]
        __48uStop: boolean
        __48uChangedAt: number | null
        __owOsuFeedback?: () => { circles: { kind: string; accentTint: number }[] }
        __owCatchObjects?: () => { falling: { look: string; skinSprite: { tint: number } | null }[]; plate: { look: string; skinSprite: { tint: number } | null }[] }
        __owGameplayTrackTimeMs?: () => number
      }
      w.__48uSamples = []
      w.__48uStop = false
      w.__48uChangedAt = null
      if (changedSelector) {
        const input = document.querySelector(changedSelector)
        if (!input) throw new Error(`找不到 ${changedSelector}`)
        input.addEventListener('change', () => (w.__48uChangedAt = performance.now()), { once: true })
      }
      const read = (): Item[] | null => {
        if (mode === 'osu') {
          const f = w.__owOsuFeedback?.()
          return f ? f.circles.map((c): Item => [c.kind, c.accentTint]) : null
        }
        const o = w.__owCatchObjects?.()
        return o ? [...o.falling, ...o.plate].map((x): Item => [x.look, x.skinSprite?.tint ?? null]) : null
      }
      const tick = (): void => {
        if (w.__48uStop) return
        let trackMs: number | null = null
        try {
          trackMs = w.__owGameplayTrackTimeMs?.() ?? null
        } catch {
          trackMs = null
        }
        w.__48uSamples.push({ at: performance.now(), trackMs, items: read() })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    { mode, changedSelector },
  )
}

async function stopSampler(page: Page): Promise<{ samples: FrameSample[]; changedAt: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as { __48uSamples: FrameSample[]; __48uStop: boolean; __48uChangedAt: number | null }
    w.__48uStop = true
    return { samples: w.__48uSamples, changedAt: w.__48uChangedAt }
  })
}

type ColourClass = 'none' | 'beatmap' | 'builtin' | 'mixed'

/** 一帧的颜色来源：全红 = 谱面颜色开；全在内置调色板里 = 谱面颜色关（没有玩家皮肤层）；其余（两种都有、或都不是）= 混帧。 */
function colourClass(s: FrameSample): ColourClass {
  const tints = (s.items ?? []).map(([, tint]) => tint)
  if (tints.length === 0) return 'none'
  if (tints.every((t) => t === BEATMAP_RED)) return 'beatmap'
  if (tints.every((t) => t !== null && BUILTIN_TINTS.has(t))) return 'builtin'
  return 'mixed'
}

const hex = (n: number | null): string => (n === null ? 'null' : `#${n.toString(16).padStart(6, '0')}`)
const fmt = (s: FrameSample): string => `@${s.at.toFixed(1)} track=${s.trackMs?.toFixed(0) ?? '-'} [${(s.items ?? []).map(([look, t]) => `${look}:${hex(t)}`).join(' ')}]`

/** 回放里关掉「谱面颜色」：逐帧序列 = 若干全红帧，然后全是内置色帧；没有混帧；外观一直是谱面的贴图。返回换色用了几帧、多少毫秒。 */
function expectAtomicColourSwitch(samples: readonly FrameSample[], changedAt: number, expectedLook: string): { frames: number; ms: number } {
  const classes = samples.map(colourClass)
  const mixed = samples.filter((_, i) => classes[i] === 'mixed')
  expect(mixed.map(fmt), '没有一帧的颜色来自两种开关状态').toEqual([])

  const wrongLook = samples.filter((s) => (s.items ?? []).some(([look]) => look !== expectedLook))
  expect(wrongLook.slice(0, 5).map(fmt), `「谱面皮肤」开着：每帧的物件都是谱面的贴图（${expectedLook}）`).toEqual([])

  const before = samples.filter((s, i) => s.at < changedAt && classes[i] !== 'none')
  expect(before.length, '关开关之前有在场物件的帧').toBeGreaterThan(0)
  expect(
    before.filter((s) => colourClass(s) !== 'beatmap').map(fmt),
    '关开关之前：谱面的红',
  ).toEqual([])

  const firstBuiltin = samples.findIndex((s, i) => s.at >= changedAt && classes[i] === 'builtin')
  expect(firstBuiltin, '关开关之后换成了内置调色板').toBeGreaterThanOrEqual(0)
  const after = samples.slice(firstBuiltin)
  expect(
    after.filter((s) => colourClass(s) === 'beatmap').map(fmt),
    '换色之后没有一帧回到谱面的红',
  ).toEqual([])
  expect(after.filter((s) => colourClass(s) === 'builtin').length, '换色之后还看了足够多的帧').toBeGreaterThan(30)

  const frames = samples.filter((s) => s.at >= changedAt && s.at < samples[firstBuiltin]!.at).length + 1
  return { frames, ms: samples[firstBuiltin]!.at - changedAt }
}

/** 谱面时刻逐帧不倒退（音频时钟不受换层影响）。 */
function expectTrackMonotonic(samples: readonly FrameSample[]): void {
  const track = samples.map((s) => s.trackMs).filter((t): t is number => t !== null)
  const backwards = track.map((t, i) => (i > 0 ? t - track[i - 1]! : 0)).filter((d) => d < 0)
  expect(backwards, '谱面时刻逐帧不倒退').toEqual([])
}

async function openSkinnedReplay(page: Page, f: SkinnedFixture): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(skinnedOsz(f))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
  await seedWatchReplay(page, pressFrames(f.mode, f.objectTimes), [])
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

// ---------------------------------------------------------------------------------------------

test.describe('48u 游玩中改谱面皮肤 / 谱面颜色', () => {
  test('过渡屏右栏关掉「谱面皮肤」后放行：从开局第一帧起命中圈就是内置外观（不是谱面的 hitcircle），颜色仍是谱面的红', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLoaderClock(page)
    await installFocusStub(page)
    const times = evenTimes(1500, 300, 20)
    await openLibraryWith(page, skinnedOsz({ mode: 'osu', setId: 948001, label: 'loader', objectTimes: times, audioMs: 12_000, skin: OSU_SKIN }))

    await startFromSelect(page)
    await advanceToAssembled(page)
    await page.getByTestId('notification-item').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
    await dismissNotifications(page)
    await setLoaderElapsed(page, 1300)

    await startSampler(page, 'osu')
    await page.getByTestId('loader-setting-beatmap-skins-input').uncheck()
    // 交互记在钟面 1300 ms；放行要距上次交互严格大于 1500 ms（同 16e）。点完立刻放行：换层的预载此刻多半还没完，开局要等它。
    await advanceToRelease(page, 3100)
    await waitForGameplayPlaying(page)
    await expect.poll(() => page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs()), { timeout: 15_000 }).toBeGreaterThan(times[6]!)
    const { samples } = await stopSampler(page)

    const withCircles = samples.filter((s) => (s.items ?? []).length > 0)
    expect(withCircles.length, '开局后有在场命中圈的帧').toBeGreaterThan(30)
    const legacy = withCircles.filter((s) => (s.items ?? []).some(([kind]) => kind !== 'argon'))
    expect(legacy.slice(0, 5).map(fmt), '每一帧（含开局第一帧）的命中圈都是内置外观').toEqual([])
    const notRed = withCircles.filter((s) => colourClass(s) !== 'beatmap')
    expect(notRed.slice(0, 5).map(fmt), '「谱面颜色」开着：颜色仍是谱面的红').toEqual([])
    expect(errors).toEqual([])
  })

  for (const mode of ['osu', 'catch'] as const) {
    test(`回放（${mode}）中在回放设置面板关掉「谱面颜色」：若干帧内换成内置颜色，没有混帧，贴图仍是谱面的；判定照常`, async ({ page }) => {
      const errors = collectPageErrors(page)
      const times = evenTimes(1000, 250, 120)
      const fixture: SkinnedFixture = { mode, setId: mode === 'osu' ? 948002 : 948003, label: `replay-${mode}`, objectTimes: times, audioMs: 34_000, skin: mode === 'osu' ? OSU_SKIN : CATCH_SKIN }
      await openSkinnedReplay(page, fixture)
      await expandWatchPanel(page)
      const input = page.getByTestId('replay-setting-beatmap-colours-input')
      await input.scrollIntoViewIfNeeded()
      await expect(input).toBeChecked()

      await startSampler(page, mode, '[data-testid="replay-setting-beatmap-colours-input"]')
      await page.waitForTimeout(800)
      const scoreBefore = await readScore(page)
      await input.uncheck()
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const w = window as unknown as { __48uSamples: { items: [string, number | null][] | null }[] }
              const last = w.__48uSamples.at(-1)
              return (last?.items ?? []).some(([, t]) => t !== 0xff0000)
            }),
          { timeout: 10_000, message: '关掉「谱面颜色」之后颜色换掉了' },
        )
        .toBe(true)
      await page.waitForTimeout(2000)
      const { samples, changedAt } = await stopSampler(page)
      expect(changedAt, '记到了开关的 change 事件').not.toBeNull()

      const swap = expectAtomicColourSwitch(samples, changedAt!, mode === 'osu' ? 'legacy' : 'skin')
      test.info().annotations.push({ type: '48u swap latency', description: `${mode}: ${swap.frames} frames, ${swap.ms.toFixed(0)} ms` })
      console.log(`[48u] ${mode} swap latency: ${swap.frames} frames, ${swap.ms.toFixed(0)} ms after change`)
      expect(swap.ms, '预载完就换（若干帧内）').toBeLessThan(2000)
      expectTrackMonotonic(samples)

      // 判定不受影响：回放按每个物件按一次（catch 的接盘就在物件正下方），换层前后一个不漏（连击 = 已判数），换层之后也在接着判。
      const score = await readScore(page)
      expect(score.judgedCount - scoreBefore.judgedCount, `换层之后仍在判定（之前 ${scoreBefore.judgedCount}，之后 ${score.judgedCount}）`).toBeGreaterThanOrEqual(4)
      expect(score.combo, '没有因为换层漏判').toBe(score.judgedCount)
      expect(errors).toEqual([])
    })
  }

  // 107：HUD 也是换层参与方。谱面自带 `score-*` 数字字体时 HUD 用旧版位图件（`data-layout="legacy"`）；在回放设置面板里关「谱面皮肤」后，HUD 与命中圈的贴图在同一帧一起换成内置外观，
  // 再打开又一起换回。拔线（先红后绿）：HUD 不登记换层参与方时，HUD 的 `data-layout` 一直停在 legacy，命中圈却换了。
  async function hudSwapScenario(page: Page, setId: number, tag: string): Promise<void> {
    const errors = collectPageErrors(page)
    const times = evenTimes(1000, 250, 160)
    const fixture: SkinnedFixture = { mode: 'osu', setId, label: 'replay-hud', objectTimes: times, audioMs: 45_000, skin: { ...OSU_SKIN, ...scoreFont() } }
    await openSkinnedReplay(page, fixture)
    await expandWatchPanel(page)
    const input = page.getByTestId('replay-setting-beatmap-skins-input')
    await input.scrollIntoViewIfNeeded()
    await expect(input).toBeChecked()
    const layoutOf = (): Promise<string | null> => page.getByTestId('hud-root').getAttribute('data-layout')
    // 视觉取证（只在设了 OW_ARTIFACT_DIR 时截，远端门禁把它拉回）：谱面皮肤开 / 关（换层那一帧与稳定后）/ 再开的 HUD 与游玩区，
    // 整屏、HUD 根（`hud-root`）、游玩区（`playfield-stage`）各一张（元件级）。
    const art = process.env.OW_ARTIFACT_DIR
    const shot = async (name: string): Promise<void> => {
      if (!art) return
      mkdirSync(art, { recursive: true })
      const base = join(art, `107-${tag}-${name}`)
      await page.getByTestId('gameplay').screenshot({ path: `${base}-screen.png` })
      await page.getByTestId('hud-root').screenshot({ path: `${base}-hud.png` })
      await page.getByTestId('playfield-stage').screenshot({ path: `${base}-stage.png` })
    }
    await expect.poll(layoutOf, { message: '谱面带 score-* 字体：HUD 用旧版件' }).toBe('legacy')
    await shot('1-beatmap-skin-on')

    // 页内每帧记 [HUD 的 data-layout, 第一个命中圈的外观]；没有命中圈的帧外观记 null。
    await page.evaluate(() => {
      const w = window as unknown as { __107: { layout: string | null; kind: string | null }[]; __107Stop: boolean; __owOsuFeedback?: () => { circles: { kind: string }[] } }
      w.__107 = []
      w.__107Stop = false
      const tick = (): void => {
        if (w.__107Stop) return
        const circles = w.__owOsuFeedback?.()?.circles ?? []
        w.__107.push({ layout: document.querySelector('[data-testid="hud-root"]')?.getAttribute('data-layout') ?? null, kind: circles[0]?.kind ?? null })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })

    await input.uncheck()
    await expect.poll(layoutOf, { timeout: 10_000, message: '关掉「谱面皮肤」：HUD 换成内置（Argon）件' }).toBe('argon')
    await shot('2a-beatmap-skin-off-swap-frame')
    await page.waitForTimeout(400)
    await shot('2b-beatmap-skin-off-settled')
    await input.check()
    await expect.poll(layoutOf, { timeout: 10_000, message: '再打开：HUD 换回旧版件' }).toBe('legacy')
    await shot('3a-beatmap-skin-on-again-swap-frame')
    await page.waitForTimeout(500)
    await shot('3b-beatmap-skin-on-again-settled')
    const all = await page.evaluate(() => {
      const w = window as unknown as { __107: { layout: string | null; kind: string | null }[]; __107Stop: boolean }
      w.__107Stop = true
      return w.__107
    })

    // 命中圈外观的序列里，每一次换外观，HUD 的 data-layout 在同一帧（容差一帧）跟着换。
    const kindIsLegacy = (k: string | null): boolean | null => (k === null ? null : k !== 'argon')
    // 换外观的那一刻屏上恰好没有命中圈的帧（kind 为 null）不丢掉这次变化：拿「上一个有外观的帧」当 before，换外观的帧记在第一个与它不同的有外观帧上。
    let checked = 0
    let lastKnown: boolean | null = null
    for (let i = 0; i < all.length; i++) {
      const after = kindIsLegacy(all[i]!.kind)
      if (after === null) continue
      const before = lastKnown
      lastKnown = after
      if (before === null || before === after) continue
      checked++
      const hudAfter = all[i]!.layout === 'legacy'
      const hudNext = all[Math.min(i + 1, all.length - 1)]!.layout === 'legacy'
      const around = JSON.stringify(all.slice(Math.max(0, i - 2), i + 3))
      expect(hudAfter === after || hudNext === after, `第 ${i} 帧命中圈换成${after ? '旧版' : '内置'}外观：HUD 同一帧（容差一帧）跟着换（${around}）`).toBe(true)
    }
    expect(checked, '记到了命中圈外观的两次变化（关、开各一次）').toBeGreaterThanOrEqual(2)
    expect(errors).toEqual([])
  }

  test('回放（osu）中开关「谱面皮肤」：HUD 的旧版分数字体与命中圈贴图在同一帧一起换，再打开一起换回', async ({ page }) => {
    await hudSwapScenario(page, 948107, 'base')
  })

  // 107 视觉取证：三个视口、设备像素比 2，元件级截图（只在设了 OW_ARTIFACT_DIR 时跑；断言与上一条相同，多出来的是截图）。
  const VIEWPORTS = [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ]
  VIEWPORTS.forEach((viewport, i) => {
    test.describe(`107 视觉取证 ${viewport.width}x${viewport.height} @2x`, () => {
      test.use({ viewport, deviceScaleFactor: 2 })
      test('HUD 与命中圈换皮肤前后一致', async ({ page }) => {
        test.skip(!process.env.OW_ARTIFACT_DIR, '只在取证时跑（设 OW_ARTIFACT_DIR）')
        await hudSwapScenario(page, 948110 + i, `${viewport.width}x${viewport.height}-dpr2`)
      })
    })
  })
})
