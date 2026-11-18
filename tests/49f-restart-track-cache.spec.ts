// 49f：同一游玩会话里重开，复用解码后的音轨与时间伸缩后的音轨（端到端）。
//
// 官方出处（`pinned-b11b274d`）：重开是 `Player.Restart` → 出栈、退回 `PlayerLoader`，新建一局（`Player.cs:769-784`、`PlayerLoader.cs:393-409`）；音轨是全局 `WorkingBeatmap`
// 的 `Track`，变速（`AdjustableProperty.Tempo`，`RateAdjustModHelper.cs:45-46`）是 BASS 上实时的通道。所以官方的重开既不重新解码、也没有预计算伸缩那一步。
// 本仓每局新建 `Gameplay`（`App.svelte` 的 `{#key}` / 条件挂载），解码（`decodeAudioData`）与时间伸缩（worker）曾经每局重做一遍
// （c-meas 取证：DT / HT 重开到起播比无 mod 多 0.5–1.4 s）。
//
// 契约（票面 `.scratch/rebuild/issues/49f-stretch-cache-on-restart.md` 的 Agent Brief）：
//   · 同一游玩会话里重开（暂停菜单「重试」、按住 quickRetry）：主音轨不再 `decodeAudioData`、不再新建伸缩 worker；出声的仍是伸缩后的那一份；
//   · 离开游玩（退出回选歌页、重开的过渡屏上 Esc 回选歌页）、换 tempo（DT 换 HT）、换谱面（音轨字节不同）：重新解码 / 伸缩，不命中旧缓存。
//
// 计数全在页面里打点（不碰产品代码）：`decodeAudioData` 只数游玩屏挂着时调用、解出来长过 3 s 的那几次（主音轨；失败音效 1.5 s、打击音采样更短；
// 选歌页的试听也解码同一首，但那时游玩屏没挂）；worker 数 `timeStretchWorker` 的构造；主音轨的每次 `AudioBufferSourceNode.start()` 记缓冲时长（伸缩后 = 原始 ÷ tempo）。
//
// 过渡屏用手动时钟（`tests/helpers/loader16b.ts`），做法同 `tests/16d-restart-loader.spec.ts`；装配（解码、伸缩、建渲染器）是真实耗时。

import { expect, test, type Page } from '@playwright/test'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  setLoaderElapsed,
  startFromSelect,
  waitForAssembled,
  type LoaderFixture,
} from './helpers/loader16b'

test.setTimeout(150_000)

// ---------------------------------------------------------------------------------------------
// 夹具与页内探针
// ---------------------------------------------------------------------------------------------

/** 谱面 A：音轨 40 s。第一个物件在 30 s，暂停 / 快速重开的操作都落在前奏里，不会因 miss 失败。 */
const MAP_A: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 949601, title: '49f Cache A', audioSeconds: 40, objectMs: 30_000, objectCount: 8, background: false }
/** 谱面 B：音轨 30 s（字节与 A 不同）。 */
const MAP_B: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 949602, title: '49f Cache B', audioSeconds: 30, objectMs: 22_000, objectCount: 8, background: false }

interface Probe49f {
  mainDecodes: number
  stretchWorkers: number
  mainStarts: { durationSec: number }[]
  /** 主音轨解码结果的弱引用（只记弱引用，不拦回收）：用来看缓存放手之后它是不是真的能被回收。 */
  decodedRefs: WeakRef<AudioBuffer>[]
}

/** `page.addInitScript(installProbe49f)`。会被序列化进浏览器，**不能引用外部标识符**。 */
function installProbe49f(): void {
  const w = window as unknown as { __p49f: Probe49f }
  w.__p49f = { mainDecodes: 0, stretchWorkers: 0, mainStarts: [], decodedRefs: [] }
  const proto = BaseAudioContext.prototype as unknown as { decodeAudioData: (this: BaseAudioContext, data: ArrayBuffer, ...rest: unknown[]) => Promise<AudioBuffer> }
  const nativeDecode = proto.decodeAudioData
  proto.decodeAudioData = function patchedDecode(this: BaseAudioContext, data: ArrayBuffer, ...rest: unknown[]): Promise<AudioBuffer> {
    const gameplayMounted = document.querySelector('[data-testid="gameplay"]') !== null
    const result = nativeDecode.call(this, data, ...rest)
    // 主音轨 = 游玩屏挂着时解出来、长过 3 s 的那几次（失败音效 1.5 s、打击音采样更短）。
    result.then(
      (decoded) => {
        if (gameplayMounted && decoded.duration > 3) {
          w.__p49f.mainDecodes += 1
          w.__p49f.decodedRefs.push(new WeakRef(decoded))
        }
      },
      () => undefined,
    )
    return result
  }
  const NativeWorker = window.Worker
  window.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      if (String(url).includes('timeStretchWorker')) w.__p49f.stretchWorkers += 1
    }
  }
  const nativeStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>) {
    if (this.buffer && this.buffer.duration > 3) w.__p49f.mainStarts.push({ durationSec: this.buffer.duration })
    return nativeStart.apply(this, args)
  } as typeof AudioBufferSourceNode.prototype.start
}

interface Counts {
  decodes: number
  stretches: number
  /** 主音轨每次起播的缓冲时长（s）。 */
  startDurations: number[]
}

async function readCounts(page: Page): Promise<Counts> {
  return page.evaluate(() => {
    const p = (window as unknown as { __p49f: Probe49f }).__p49f
    return { decodes: p.mainDecodes, stretches: p.stretchWorkers, startDurations: p.mainStarts.map((s) => s.durationSec) }
  })
}

/** 让页面里的 V8 做一次完整回收（CDP `HeapProfiler.collectGarbage`，不需要 `--expose-gc`）。 */
async function collectGarbage(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('HeapProfiler.collectGarbage')
  } finally {
    await cdp.detach().catch(() => undefined)
  }
}

/** 先回收一次，再数页内记下的主音轨解码结果里还活着的有几份。 */
async function aliveDecodedAfterGc(page: Page): Promise<number> {
  await collectGarbage(page)
  return page.evaluate(() => (window as unknown as { __p49f: Probe49f }).__p49f.decodedRefs.filter((ref) => ref.deref() !== undefined).length)
}

/** 只看计数，不看时长。 */
async function readPair(page: Page): Promise<{ decodes: number; stretches: number }> {
  const c = await readCounts(page)
  return { decodes: c.decodes, stretches: c.stretches }
}

// ---------------------------------------------------------------------------------------------
// 操作
// ---------------------------------------------------------------------------------------------

async function setup(page: Page): Promise<{ errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installProbe49f)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(MAP_A))
  return { errors }
}

/** Mods 浮层里只留 `chip`（`null` = 全不选）；同一页面里选中的 mod 跨局保留（22m），所以每次都先清空。 */
async function setMod(page: Page, chip: 'dt' | 'ht' | null): Promise<void> {
  await openSongSelectMods(page)
  const clear = page.getByTestId('mod-deselect-all')
  if (await clear.isEnabled()) await clear.click()
  for (const id of ['dt', 'ht']) await expect(page.getByTestId(`mod-chip-${id}`)).not.toHaveClass(/active/)
  if (chip) {
    await page.getByTestId(`mod-chip-${chip}`).click()
    await expect(page.getByTestId(`mod-chip-${chip}`)).toHaveClass(/active/)
  }
  await closeSongSelectMods(page)
}

/** 从选歌页点开始，手动时钟走完首次进场，等到 playing，过渡屏卸载。 */
async function startAndReachPlaying(page: Page): Promise<void> {
  await startFromSelect(page)
  await advanceToAssembled(page)
  await advanceToRelease(page)
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200)
  await expect(loaderRoot(page)).toHaveCount(0)
}

async function rememberGameplayNode(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __p49fOldGameplay?: Element | null }).__p49fOldGameplay = document.querySelector('[data-testid="gameplay"]')
  })
}

async function waitForNewGameplayNode(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="gameplay"]')
      return el !== null && el !== (window as unknown as { __p49fOldGameplay?: Element | null }).__p49fOldGameplay
    },
    undefined,
    { timeout: 20_000 },
  )
}

/** 暂停菜单「重试」：普通重开，手动时钟走过进场缩放（650 ms，新一局才挂）与去抖（500 ms）。 */
async function restartNormal(page: Page): Promise<void> {
  await rememberGameplayNode(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-restart').click()
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
  await setLoaderElapsed(page, 650)
  await waitForNewGameplayNode(page)
  await waitForAssembled(page)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
  await setLoaderElapsed(page, 1150)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200)
  await expect(loaderRoot(page)).toHaveCount(0)
}

/** 按住 quickRetry（`` ` ``）到点：快速重开，新一局立刻挂，装配完成就放行（时钟不动）。 */
async function restartQuick(page: Page): Promise<void> {
  await rememberGameplayNode(page)
  await page.keyboard.down('Backquote')
  await expect(loaderRoot(page)).toBeVisible({ timeout: 5_000 })
  await page.keyboard.up('Backquote')
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'quick')
  await waitForNewGameplayNode(page)
  await waitForAssembled(page)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200)
  await expect(loaderRoot(page)).toHaveCount(0)
}

/** 暂停菜单「退出」回选歌页。 */
async function quitToSelect(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
}

/** 选中标题为 `title` 的集合（做法同 `tests/32b-settings-reach-game.spec.ts` 的 `selectSetByTitle`）。 */
async function selectSetByTitle(page: Page, title: string): Promise<void> {
  const current = await page.getByTestId('selected-title').textContent({ timeout: 5_000 }).catch(() => null)
  if (current?.trim() !== title) await page.getByTestId('beatmap-set').filter({ hasText: title }).first().click()
  await expect(page.getByTestId('selected-title')).toHaveText(title)
}

const DT = 1.5
const HT = 0.75

// ---------------------------------------------------------------------------------------------
// 同一游玩会话里重开：复用
// ---------------------------------------------------------------------------------------------

test.describe('49f 重开复用解码与伸缩结果', () => {
  // 拔线：重开仍每局 `loadTrack`（缓存不接）→ 第二局的解码计数是 2，红。
  test('不开 mod：普通重开、快速重开都不再解码主音轨，每局出声的仍是 40 s 的原始音轨', async ({ page }) => {
    const { errors } = await setup(page)
    await startAndReachPlaying(page)
    expect(await readPair(page), '第一局：解码一次，没有伸缩').toEqual({ decodes: 1, stretches: 0 })

    await restartNormal(page)
    expect(await readPair(page), '普通重开之后').toEqual({ decodes: 1, stretches: 0 })
    await restartQuick(page)
    expect(await readPair(page), '快速重开之后').toEqual({ decodes: 1, stretches: 0 })

    const { startDurations } = await readCounts(page)
    expect(startDurations.length, '每局都起播了主音轨（快速重开还会因自动跳前奏多起一次）').toBeGreaterThanOrEqual(3)
    for (const d of startDurations) expect(d).toBeCloseTo(MAP_A.audioSeconds, 1)
    expect(errors).toEqual([])
  })

  // 拔线：伸缩结果不缓存（每局 `stretchTrack`）→ worker 计数 2、3，红；缓存里放的不是伸缩后的 buffer → 起播时长回到 40 s，红。
  for (const mod of [
    { chip: 'dt', tempo: DT },
    { chip: 'ht', tempo: HT },
  ] as const) {
    test(`${mod.chip.toUpperCase()}：普通重开、快速重开都不再解码、不再新建伸缩 worker，每局出声的仍是伸缩后的音轨（${MAP_A.audioSeconds} s ÷ ${mod.tempo}）`, async ({ page }) => {
      const { errors } = await setup(page)
      await setMod(page, mod.chip)
      await startAndReachPlaying(page)
      expect(await readPair(page), '第一局：解码一次、伸缩一次').toEqual({ decodes: 1, stretches: 1 })

      await restartNormal(page)
      expect(await readPair(page), '普通重开之后').toEqual({ decodes: 1, stretches: 1 })
      await restartQuick(page)
      expect(await readPair(page), '快速重开之后').toEqual({ decodes: 1, stretches: 1 })

      const { startDurations } = await readCounts(page)
      expect(startDurations.length, '每局都起播了主音轨').toBeGreaterThanOrEqual(3)
      for (const d of startDurations) expect(d, '出声的是伸缩后的音轨').toBeCloseTo(MAP_A.audioSeconds / mod.tempo, 1)
      expect(errors).toEqual([])
    })
  }
})

// ---------------------------------------------------------------------------------------------
// 离开游玩、换 tempo、换谱面：不命中旧缓存
// ---------------------------------------------------------------------------------------------

test.describe('49f 不命中旧缓存', () => {
  // 契约：离开游玩之后新一次游玩重新解码、重新伸缩。注意这条拔不掉「释放」——从选歌页开始每次都重新取一份字节（`loadPlayMaterials`），缓存按字节身份认，
  // 不释放也只是不命中；「放手」本身由下面两条回收用例锁住（变异核实：去掉 `handleBackToSelect` 里的释放，本条与下一条过渡屏用例仍绿，回收用例红）。
  test('离开游玩（暂停菜单退出）之后再开同一首、同一个 tempo：重新解码、重新伸缩', async ({ page }) => {
    const { errors } = await setup(page)
    await setMod(page, 'dt')
    await startAndReachPlaying(page)
    await restartNormal(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    await quitToSelect(page)
    await startAndReachPlaying(page)
    expect(await readPair(page), '离开游玩时释放：新一次游玩重新解码、重新伸缩').toEqual({ decodes: 2, stretches: 2 })
    await restartQuick(page)
    expect(await readPair(page), '新一次游玩里的重开又复用').toEqual({ decodes: 2, stretches: 2 })
    expect(errors).toEqual([])
  })

  // 拔线：缓存只按谱面字节、不看 tempo → HT 起播的缓冲时长还是 26.7 s（DT 的那一份），红。
  test('DT 换 HT：新一局按 0.75 重新伸缩，起播的是 40 s ÷ 0.75，不是旧的 DT 那份', async ({ page }) => {
    const { errors } = await setup(page)
    await setMod(page, 'dt')
    await startAndReachPlaying(page)
    await restartNormal(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    await quitToSelect(page)
    await setMod(page, 'ht')
    await startAndReachPlaying(page)
    const afterStart = await readCounts(page)
    expect({ decodes: afterStart.decodes, stretches: afterStart.stretches }, 'HT 的第一局：重新解码、重新伸缩').toEqual({ decodes: 2, stretches: 2 })
    expect(afterStart.startDurations.at(-1)!, 'HT 起播的是按 0.75 伸缩的音轨').toBeCloseTo(MAP_A.audioSeconds / HT, 1)

    await restartNormal(page)
    const afterRestart = await readCounts(page)
    expect({ decodes: afterRestart.decodes, stretches: afterRestart.stretches }, 'HT 局里的重开复用 HT 那份').toEqual({ decodes: 2, stretches: 2 })
    expect(afterRestart.startDurations.at(-1)!).toBeCloseTo(MAP_A.audioSeconds / HT, 1)
    expect(errors).toEqual([])
  })

  // 拔线：缓存不看音轨字节（只看有没有缓存）→ 谱面 B 起播的是 A 的伸缩音轨（26.7 s），红。
  test('换谱面（音轨字节不同）：重新解码、重新伸缩，起播的是 B 的音轨（30 s ÷ 1.5）', async ({ page }) => {
    const { errors } = await setup(page)
    await setMod(page, 'dt')
    await startAndReachPlaying(page)
    await restartQuick(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    await quitToSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(loaderOsz(MAP_B))
    await expect(page.getByTestId('beatmap-set').filter({ hasText: MAP_B.title })).toBeVisible({ timeout: 30_000 })
    await selectSetByTitle(page, MAP_B.title)
    await startAndReachPlaying(page)
    const afterStart = await readCounts(page)
    expect({ decodes: afterStart.decodes, stretches: afterStart.stretches }, '谱面 B 的第一局：重新解码、重新伸缩').toEqual({ decodes: 2, stretches: 2 })
    expect(afterStart.startDurations.at(-1)!, 'B 起播的是 B 的伸缩音轨').toBeCloseTo(MAP_B.audioSeconds / DT, 1)

    await restartNormal(page)
    expect(await readPair(page), 'B 局里的重开复用 B 那份').toEqual({ decodes: 2, stretches: 2 })
    expect(errors).toEqual([])
  })

  // 契约：重开的过渡屏上 Esc 回选歌页之后，再开同一首重新解码、重新伸缩（同上，这条不单独锁释放）。
  test('重开之后在过渡屏上 Esc 回选歌页（新一局还没挂）：缓存随离开释放，再开同一首重新解码、重新伸缩', async ({ page }) => {
    const { errors } = await setup(page)
    await setMod(page, 'dt')
    await startAndReachPlaying(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    // 普通重开，手动时钟停在 0：旧一局 250 ms 后卸载，新一局要等进场缩放走完（650 ms）才挂，所以此刻没有任何 `Gameplay` 在，缓存还握在手里。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-restart').click()
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await expect(page.getByTestId('gameplay'), '旧一局卸载了、新一局还没挂').toHaveCount(0, { timeout: 5_000 })
    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 400) // 过渡屏退场走完
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })

    await startAndReachPlaying(page)
    expect(await readPair(page), '离开游玩时释放：再开同一首重新解码、重新伸缩').toEqual({ decodes: 2, stretches: 2 })
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 离开游玩：缓存放手（解码结果回到只有缓存握着、随后连缓存也放掉，能被回收）
// ---------------------------------------------------------------------------------------------

test.describe('49f 离开游玩缓存放手', () => {
  // 拔线：`App.handleBackToSelect` 不释放 → 重开的过渡屏上 Esc 之后，缓存还握着解码结果（旧一局重开时已卸载、没有人替它放；新一局还没挂），
  // 回收不掉，轮询到超时，红。前一步的「握着」读数是对照：此刻没有 Gameplay，能握住它的只有缓存，读到 1 才说明下面读到 0 是缓存放手了、不是页内记录失灵。
  test('重开之后在过渡屏上 Esc 回选歌页：缓存放手，解码出来的那份能被回收', async ({ page }) => {
    const { errors } = await setup(page)
    await startAndReachPlaying(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 0 })

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-restart').click()
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
    await expect(page.getByTestId('gameplay'), '旧一局卸载了、新一局还没挂').toHaveCount(0, { timeout: 5_000 })
    expect(await aliveDecodedAfterGc(page), '重开的间隙：只有缓存握着解码结果').toBe(1)

    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 400) // 过渡屏退场走完
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect
      .poll(() => aliveDecodedAfterGc(page), { message: '回到选歌页：缓存放手，解码结果能被回收', timeout: 20_000, intervals: [250, 500, 1_000] })
      .toBe(0)
    expect(errors).toEqual([])
  })

  // 拔线：`App.handleBackToSelect` 与 `Gameplay` 卸载处都不释放 → 回选歌页后缓存握着解码结果，回收不掉，红。（两处放的是同一份，任去一处这条仍绿；去 `App` 那处由上一条红。）
  test('重开之后暂停菜单退出回选歌页：缓存放手，解码出来的那份能被回收', async ({ page }) => {
    const { errors } = await setup(page)
    await startAndReachPlaying(page)
    await restartQuick(page)
    expect(await readPair(page), '快速重开复用，没有再解码').toEqual({ decodes: 1, stretches: 0 })
    expect(await aliveDecodedAfterGc(page), '游玩中：解码结果在用').toBe(1)

    await quitToSelect(page)
    await expect
      .poll(() => aliveDecodedAfterGc(page), { message: '回到选歌页：缓存放手，解码结果能被回收', timeout: 20_000, intervals: [250, 500, 1_000] })
      .toBe(0)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 105：结算页「重试」同样复用（官方 `ResultsScreen.cs:211-227`：重试 = `player.Restart`，不重新解码）
// ---------------------------------------------------------------------------------------------
//
// 一局要真的打完才有结算页：用 AT（自动游玩）跑一局短谱面。结算页的「重试」（实况、重看、autoplay 三类）都走 `App.loadPlayMaterials`，每次从归档重新切一份字节；
// 缓存按归档对象 + 音频文件名认（`playTrackCache.ts` 的 `PlayTrackKey`），游玩屏通关进结算页时不释放，离开结算页（回选歌页 / 主菜单）才放。
//
// 拔线：缓存改回按字节对象认 ⇒ 结算页重试之后计数是 { 2, 2 }（无 mod：{ 2, 0 }），红；`Gameplay` 通关卸载时仍释放 ⇒ 同样 { 2, 2 }，红；
//       `App` 离开结算页不释放 ⇒ 最后一条「回收」用例轮询到超时，红。

/** 谱面 R：音轨 14 s，第一个物件在 3 s，共 4 个：AT 一局很快打完，进结算页。 */
const MAP_R: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 949610, title: '105 Results Retry', audioSeconds: 14, objectMs: 3_000, objectCount: 4, background: false }

/** Mods 浮层里只留 `chip`（`null` = 无速度 mod）与 AT。 */
async function setModWithAutoplay(page: Page, chip: 'dt' | 'ht' | null): Promise<void> {
  await openSongSelectMods(page)
  const clear = page.getByTestId('mod-deselect-all')
  if (await clear.isEnabled()) await clear.click()
  if (chip) {
    await page.getByTestId(`mod-chip-${chip}`).click()
    await expect(page.getByTestId(`mod-chip-${chip}`)).toHaveClass(/active/)
  }
  await page.getByTestId('mod-chip-at').click()
  await expect(page.getByTestId('mod-chip-at')).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

async function setupResults(page: Page): Promise<{ errors: string[] }> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installProbe49f)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(MAP_R))
  return { errors }
}

/** 等 AT 局打完、结算页出现（真实时间：音轨在放）。 */
async function waitForResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results-retry')).toBeVisible({ timeout: 60_000 })
}

/** 结算页点「重试」（普通）：过渡屏按重开进入，手动时钟走完进场缩放与去抖，新一局放行并起播。 */
async function retryNormalFromResults(page: Page): Promise<void> {
  await rememberGameplayNode(page)
  await page.getByTestId('results-retry').click()
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
  await setLoaderElapsed(page, 650)
  await waitForNewGameplayNode(page)
  await waitForAssembled(page)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
  await setLoaderElapsed(page, 1150)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200)
  await expect(loaderRoot(page)).toHaveCount(0)
}

test.describe('105 结算页重试复用解码与伸缩结果', () => {
  for (const mod of [
    { chip: 'dt', tempo: DT, expected: { decodes: 1, stretches: 1 } },
    { chip: 'ht', tempo: HT, expected: { decodes: 1, stretches: 1 } },
    { chip: null, tempo: 1, expected: { decodes: 1, stretches: 0 } },
  ] as const) {
    test(`${mod.chip ?? '无速度 mod'}：打完一局进结算页，点「重试」不再解码、不再新建伸缩 worker，起播的仍是${mod.tempo === 1 ? '原始' : '伸缩后'}的音轨`, async ({ page }) => {
      test.setTimeout(240_000)
      const { errors } = await setupResults(page)
      await setModWithAutoplay(page, mod.chip)
      await startAndReachPlaying(page)
      expect(await readPair(page), '第一局').toEqual(mod.expected)
      await waitForResults(page)
      expect(await readPair(page), '进结算页之后（卸载游玩屏）没有再解码').toEqual(mod.expected)

      await retryNormalFromResults(page)
      expect(await readPair(page), '结算页重试之后').toEqual(mod.expected)
      const { startDurations } = await readCounts(page)
      expect(startDurations.at(-1)!, '重试起播的是缓存里的那份').toBeCloseTo(MAP_R.audioSeconds / mod.tempo, 1)
      expect(errors).toEqual([])
    })
  }

  test('DT：结算页按住 quickRetry 快速重试，同样复用', async ({ page }) => {
    test.setTimeout(240_000)
    const { errors } = await setupResults(page)
    await setModWithAutoplay(page, 'dt')
    await startAndReachPlaying(page)
    await waitForResults(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    await restartQuick(page)
    expect(await readPair(page), '结算页快速重试之后').toEqual({ decodes: 1, stretches: 1 })
    expect(errors).toEqual([])
  })

  test('DT：结算页点回选歌页再开同一首——离开这条链就释放，重新解码、重新伸缩', async ({ page }) => {
    test.setTimeout(240_000)
    const { errors } = await setupResults(page)
    await setModWithAutoplay(page, 'dt')
    await startAndReachPlaying(page)
    await waitForResults(page)
    expect(await readPair(page)).toEqual({ decodes: 1, stretches: 1 })

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await startAndReachPlaying(page)
    expect(await readPair(page), '离开结算页时释放：新一次游玩重新解码、重新伸缩').toEqual({ decodes: 2, stretches: 2 })
    expect(errors).toEqual([])
  })

  // 内存：缓存只握着当前这一首；离开结算页回选歌页之后解码结果能被回收（与上面「回收」两条同一个判据）。
  test('DT：结算页回选歌页之后，缓存放手，解码出来的那份能被回收；结算页上它还握着', async ({ page }) => {
    test.setTimeout(240_000)
    const { errors } = await setupResults(page)
    await setModWithAutoplay(page, 'dt')
    await startAndReachPlaying(page)
    await waitForResults(page)
    expect(await aliveDecodedAfterGc(page), '结算页上：缓存握着解码结果（重试要用）').toBe(1)

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect
      .poll(() => aliveDecodedAfterGc(page), { message: '回到选歌页：缓存放手，解码结果能被回收', timeout: 20_000, intervals: [250, 500, 1_000] })
      .toBe(0)
    expect(errors).toEqual([])
  })
})
