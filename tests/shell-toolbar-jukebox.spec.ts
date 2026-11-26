// 38 号票（修复轮）：全局工具栏 / 点唱机 / 统一通知通道 / beatSync 的端到端验收。
//
// **第三修复轮更新**：这份文件不再是"只写、不跑"——本轮按票面要求，用隔离配置/独立端口自己跑过
// （`npx vite build --outDir .tmp/38fix3-dist` 后 `OW_E2E_PORT=4221 OW_E2E_DIST=.tmp/38fix3-dist
// npx playwright test -c playwright.isolated.config.ts tests/shell-toolbar-jukebox.spec.ts`），
// 具体运行记录、拔线变红证据见本轮报告，不再声称"手动跑过等价脚本"这种间接证据。
//
// 复用手法：`.osz` 拖入照抄 `tests/local-scores.spec.ts`；真实非零成绩的打分技法（`installTrack
// TimeCapture` + 精确点击命中）照抄 `tests/results-screen.spec.ts` 的 `playOnePerfectRound`。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// 改的是三处多集合用例，单集合（单个 `.osz`）的用例不动：单集合导入完成后自动选中并展开（官方 `attemptSelectSingleFilteredResult`），难度面板照旧都在。
//   C1：库里有多个集合时 `beatmap-row` 只剩展开集合的难度，数量断言改按集合面板 `beatmap-set`（「选中行跟着变」「P6 陪衬集合」两处）；
//   C4：「点第 n 个难度」改走 `selectDifficulty({ set, version })`（点集合面板选推荐难度并展开，再点要的那个难度）；
//   C8：「选中行跟着变」原先比较高亮行的标题文字，集内难度面板的标题行是「难度名 + 谱师」，不含曲名，改比较展开的集合面板的 `set-title`；
//   P6 的高亮行断言：难度名在集内难度面板的标题行（`.ss-row-title`），不在副行（副行现在是星级）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect, clickToolbarHomeAndReachSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { clickUnlessSelected, selectDifficulty } from './helpers/songSelect43o'
import { globalSettled } from './helpers/songSelect43m'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForTrayAnimations } from './helpers/motion118'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'

/** 读 IndexedDB 里设置键的当前值：`src/main.ts` 的 `bindPersistence()` 写回的就是 `settings` 库的 `kv` 仓库。 */
async function readPersistedSetting(page: Page, storeKey: string): Promise<unknown> {
  return page.evaluate(
    (key) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get(key)
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    storeKey,
  )
}

function synthWav(durationMs = 4000, freq = 440): Uint8Array {
  const sampleRate = 44100
  const numSamples = Math.floor((sampleRate * durationMs) / 1000)
  const buffer = new ArrayBuffer(44 + numSamples * 2)
  const view = new DataView(buffer)
  function writeStr(offset: number, str: string): void {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + numSamples * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, numSamples * 2, true)
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate
    view.setInt16(44 + i * 2, Math.sin(2 * Math.PI * freq * t) * 0.05 * 32767, true)
  }
  return new Uint8Array(buffer)
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

/** `beatLength` 可参数化——beatSync 验收需要一份"真实节拍不是 60 BPM 静息默认值"的谱面
 *  （默认值恰好也是 1000ms，选一个明显不同的数字才能证明读的是谱面自己的 timing point，
 *  不是凑巧撞上静息心跳）。`od` 是第三修复轮 gap3 加的——退出游玩回到选歌页要断言"高亮的是
 *  刚打的那个难度"，同一集合两个 OD 不同的难度是最直接的可观测信号（详情面板的 OD 数值）。 */
function buildOsu(
  setId: number,
  beatLengthMs: number,
  version = 'Normal',
  previewTime = -1,
  title = '38 号票 工具栏验收谱面',
  od = 0,
): string {
  const objects = CIRCLES.map((c) => `${c.x},${c.y},${c.timeMs},${c === CIRCLES[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
PreviewTime: ${previewTime}

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:38-agent
ArtistUnicode:38-agent
Creator:38-agent
Version:${version}
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:${od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${beatLengthMs},4,2,0,60,1,0

[HitObjects]
${objects}
`
}

/** 第三修复轮 gap1：判定中通知的回归用例需要一张能撑住 ≥15 秒"正在判定"区间、且不会中途失败的
 *  谱面——`HPDrainRate:0` 让血量几乎不掉，不需要精确点击命中就能一路停留在 `playState ===
 *  'playing'`，直到测试自己按 Escape 暂停。两个物件分别在开头与结尾附近，只是为了让谱面本身
 *  的"结束时间"晚于测试需要观察的窗口，不需要真的点中它们。 */
function buildLongOsu(setId: number, durationMs: number): string {
  const objects = [
    { x: 100, y: 100, t: 500 },
    { x: 400, y: 300, t: durationMs - 500 },
  ]
    .map((o, i) => `${o.x},${o.y},${o.t},${i === 0 ? 5 : 1},0,0:0:0:0:`)
    .join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
PreviewTime: -1

[Metadata]
Title:38 号票 gap1 判定中通知谱面
TitleUnicode:38 号票 gap1 判定中通知谱面
Artist:38-agent
ArtistUnicode:38-agent
Creator:38-agent
Version:Long
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,60,1,0

[HitObjects]
${objects}
`
}

function buildLongOsz(setId: number, durationMs: number): Uint8Array {
  return zipSync({
    'long.osu': new TextEncoder().encode(buildLongOsu(setId, durationMs)),
    'audio.wav': synthWav(durationMs + 3000),
  })
}

/** 第四修复轮 item2：一份会真的判失败（`data-play-state === 'failing'`）的谱面——5 个物件，
 *  一个都不点，配 AC（Accuracy Challenge）mod（`src/mods/challengeCatalogue.ts`：默认
 *  `minimumAccuracy=0.9`、`mode=MaximumAchievable`）。第一个物件自动 miss 之后，即使后面全部命中
 *  也已经拿不到 90% 的"理论最高可达准确率"，触发失败——不需要真的等 HP draining 到 0 那么久，
 *  物件数量少、墙钟预算友好。手法照抄 `tests/gameplay-rate-wiring.spec.ts` 已验证过的 AC 失败夹具
 *  （"Accuracy Challenge：连续不点触发失败演出"那条用例），不是本文件自己发明的新失败路径。 */
function buildFailFastOsu(setId: number): string {
  const objects = Array.from({ length: 5 }, (_, i) => `100,100,${1000 + i * 600},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
PreviewTime: -1

[Metadata]
Title:38 号票 gap-fail 判失败通知谱面
TitleUnicode:38 号票 gap-fail 判失败通知谱面
Artist:38-agent
ArtistUnicode:38-agent
Creator:38-agent
Version:Fail
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,60,1,0

[HitObjects]
${objects}
`
}

function buildFailFastOsz(setId: number): Uint8Array {
  return zipSync({
    'fail.osu': new TextEncoder().encode(buildFailFastOsu(setId)),
    'audio.wav': synthWav(6000),
  })
}

function buildOsz(setId: number, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'shell38.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs)),
    'audio.wav': synthWav(),
  })
}

function buildOszTitled(setId: number, title: string, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'shell38.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Normal', -1, title)),
    'audio.wav': synthWav(),
  })
}

/** 同一个谱面集（同一个 `BeatmapSetID`）下两份难度，共用一份音频——核实方证伪第二轮 #3 的
 *  回归用例需要"同一集合内换难度"这个场景，官方对应的是同一个 `Track` 对象跨难度复用
 *  （`WorkingBeatmap.TransferTo` 头注释）。 */
/** 第三修复轮 gap3：同一集合两个 OD 不同的难度——退出游玩回到选歌页要断言"高亮/详情面板恢复的
 *  是刚打的那个"，OD 是详情面板上可以直接读到的数字，比"标题相同分不清谁是谁"更直接。 */
function buildOszTwoDiffsDistinctOd(setId: number, odA: number, odB: number, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'diff-normal.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Normal', -1, '38 号票 工具栏验收谱面', odA)),
    'diff-hard.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Hard', -1, '38 号票 工具栏验收谱面', odB)),
    'audio.wav': synthWav(),
  })
}

/** 第三修复轮 gap4：同一集合两个 `previewTime` 不同的难度——`selectRow()` 里 `jukebox.
 *  replaceQueueEntry(trackForRow(row))` 这一行如果被去掉，点唱机播的会是"集合排序后第一次出现"
 *  的代表难度自己的 `previewTime`，不是被点开的那个；两个难度共用同一份音频但 `previewTime`
 *  差出一大截（170ms vs 1570ms，见 `previewStartMs()` 的换算：`lengthMs` 由 `estimateLengthMs()`
 *  决定，取的是 `CIRCLES` 最后一个物件时间减第一个，`= 2100 - 300 = 1800`），足够用
 *  `jukebox.currentStartMs()` 分辨到底播的是哪一个。 */
function buildOszTwoDiffsDistinctPreview(setId: number, previewA: number, previewB: number, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'diff-normal.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Normal', previewA)),
    'diff-hard.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Hard', previewB)),
    'audio.wav': synthWav(),
  })
}

function buildOszTwoDiffs(setId: number, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'diff-normal.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Normal')),
    'diff-hard.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs, 'Hard')),
    'audio.wav': synthWav(),
  })
}

/** 精确点击全部命中圈（不负责开局）。照抄 `tests/results-screen.spec.ts` 的
 *  `playOnePerfectRound`（含 `PlayfieldTransform` 手法）里"命中"这一段，拆成独立函数是因为
 *  本文件有的用例需要在"点开始"与"命中"之间插一句"断言工具栏此刻隐藏"。 */
async function clickAllCircles(page: import('@playwright/test').Page): Promise<void> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  await page.evaluate(async (scheduledTargets) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          const now = (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
          if (now >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      const eventInit = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', eventInit))
      stageEl.dispatchEvent(new PointerEvent('pointerup', eventInit))
    }
  }, targets)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

/** 点开始 + 精确点击全部命中圈 + 等结算页出现，一次完整回合——不需要在中途断言什么的用例用这个。 */
async function playOnePerfectRound(page: import('@playwright/test').Page): Promise<void> {
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await clickAllCircles(page)
}

test.describe('38 号票（修复轮）：全局工具栏 / 点唱机 / 通知 / beatSync', () => {
  test('工具栏跨屏一致：选歌页可见，含首页/点唱机/设置/通知四个入口；游玩中隐藏，结算页重新出现', async ({
    page,
  }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)

    const toolbar = page.getByTestId('toolbar')
    await expect(toolbar).toBeVisible()
    await expect(toolbar.getByTestId('toolbar-home')).toBeVisible()
    await expect(toolbar.getByTestId('toolbar-jukebox-toggle')).toBeVisible()
    await expect(toolbar.getByTestId('toolbar-settings')).toBeVisible()
    await expect(toolbar.getByTestId('toolbar-notifications')).toBeVisible()

    // 设置覆盖层：工具栏仍然可见（官方 SettingsOverlay 是叠在当前屏幕之上的浮层，不是独立屏）。
    await toolbar.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect(toolbar).toBeVisible()
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).not.toBeVisible()

    // 导入并开始一局——游玩中工具栏必须隐藏（CLAUDE.md 12% letterbox 不变量：playfield 对边缘
    // 空间敏感）；官方 Player.cs 同一时刻也把 NotificationOverlay 的 OverlayActivationMode 设成
    // Disabled（见下面单独一条通知隐藏用例）。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910001)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await expect(toolbar).not.toBeVisible()

    // 精确点击全部命中圈（照抄 `playOnePerfectRound`）——不是为了验证分数，是为了确保这局
    // 真的会走到结算页而不是卡在"物件全部 miss、血条清空提前结束"的分支；本条用例只关心
    // "回到结算页后工具栏是否重新可见"，分数/UR/热力图的精确验收在下面 beatSync 用例与
    // `results-screen.spec.ts` 里。
    await clickAllCircles(page)
    await expect(toolbar).toBeVisible()

    expect(errors).toEqual([])
  })

  test('工具栏是纯 DOM 层，不引入第二个渲染上下文——选歌页/设置页下工具栏里 canvas 数为 0', async ({ page }) => {
    // 只覆盖"工具栏本身不引入渲染上下文"这一点，不是"全站任何时刻都没有 canvas"——游玩画面
    // 本来就应该有一个 `.stage-host` canvas，那是它自己的职责，不是工具栏的。
    // 309：此前用全页计数（`page.locator('canvas')`）。285 起共享 logo 带两张画布——三角纹（`.menu-logo-triangles` 里的 `canvas.surface`）
    // 与频谱环（`canvas[data-testid="logo-visualiser"]`），选歌页和设置页下它们都在页面里（探针：都不在 `[data-testid="toolbar"]` 里），
    // 全页计数从此恒为 2。判据收窄到工具栏内部：抓的仍然是「工具栏多加了 canvas」。
    await gotoSongSelect(page)
    const toolbar = page.getByTestId('toolbar')
    await expect(toolbar).toBeVisible()
    await expect(toolbar.locator('canvas')).toHaveCount(0)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect(toolbar.locator('canvas')).toHaveCount(0)
  })

  test('点唱机浮层的按钮照官方 NowPlayingOverlay 五个（上一首/播放/下一首/随机/列表）；Esc、点浮层外面、再点音乐按钮三种方式都能收起', async ({ page }) => {
    // 收起走官方的三条路：
    // `OsuFocusedOverlayContainer` 的 Back（Esc）、点浮层外面、再点工具栏的音乐按钮。
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const toggle = page.getByTestId('toolbar-jukebox-toggle')
    const popover = page.getByTestId('jukebox-popover')

    await toggle.click()
    await expect(popover).toBeVisible()
    const buttons = await popover.getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
    expect(buttons.sort(), '浮层里只有官方有的五个钮').toEqual([
      'jukebox-next',
      'jukebox-play-pause',
      'jukebox-playlist-toggle',
      'jukebox-prev',
      'jukebox-shuffle',
    ])

    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    await toggle.click()
    await expect(popover).toBeVisible()
    await page.mouse.click(10, 400) // 浮层与工具栏之外的空白处
    await expect(popover).toHaveCount(0)

    await toggle.click()
    await expect(popover).toBeVisible()
    await toggle.click()
    await expect(popover).toHaveCount(0)

    expect(errors).toEqual([])
  })

  test('导入损坏的 .osz 触发一条 error 通知——统一通知通道覆盖"导入失败"这一类', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'broken.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('this is not a valid zip file at all'),
    })

    const errorItem = page.locator('[data-testid="notification-item"][data-kind="error"]')
    await expect(errorItem).toBeVisible()

    expect(errors).toEqual([])
  })

  test('批量导入触发进度通知，完成后收尾并自动消失', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([
      { name: 'a.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(buildOsz(910010)) },
      { name: 'b.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(buildOsz(910011)) },
    ])

    // 两个文件导入几乎是瞬时的（合成谱面很小）——不强行断言"中途进度百分比"这种时序敏感的中间态
    // （真撞上了是加分，撞不上不代表接线是错的），只断言"进度通知这个类别确实出现过、且最终会
    // 变成完成态再消失"这个端到端形状，避免像上一轮那样断言一个几乎不可能被撞见的窗口。
    const progressOrDone = page.locator('[data-testid="notification-item"][data-kind="progress"]')
    await expect(progressOrDone).toBeVisible({ timeout: 5000 })
    await expect(progressOrDone).toHaveCount(0, { timeout: 15_000 })
  })

  test('点唱机浮层：点开工具栏入口后能看到播放/暂停/上一首/下一首/随机播放控件', async ({ page }) => {
    await gotoSongSelect(page)

    await page.getByTestId('toolbar-jukebox-toggle').click()
    const popover = page.getByTestId('jukebox-popover')
    await expect(popover).toBeVisible()
    await expect(popover.getByTestId('jukebox-play-pause')).toBeVisible()
    await expect(popover.getByTestId('jukebox-prev')).toBeVisible()
    await expect(popover.getByTestId('jukebox-next')).toBeVisible()
    await expect(popover.getByTestId('jukebox-shuffle')).toBeVisible()
    // 官方 MusicController.Shuffle 默认 true——核实方证伪 #6 点名要核对的默认值。
    await expect(popover.getByTestId('jukebox-shuffle')).toHaveAttribute('aria-pressed', 'true')
  })

  test('导入一份谱面后选中它，点唱机浮层的"当前曲目"随选歌页联动（同一份状态的两个渲染视图，' +
    '核实方证伪 #2：选歌页预览播放现在统一交给点唱机，不是自己单独一路 previewPlayer）', async ({
    page,
  }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910002)),
    })

    await page.getByText('38 号票 工具栏验收谱面').first().click()

    await page.getByTestId('toolbar-jukebox-toggle').click()
    const popover = page.getByTestId('jukebox-popover')
    await expect(popover.getByTestId('jukebox-current-title')).toContainText('38 号票 工具栏验收谱面')
    // 暂停/播放按钮此刻应显示"暂停"（正在播放中）——不是恒为空/恒为禁用（上一轮的证伪 #2）。
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
    await expect(popover.getByTestId('jukebox-play-pause')).toBeEnabled()

    expect(errors).toEqual([])
  })

  // 118 A-17：这里原有一条「beatSync：点唱机按钮随拍呼吸（idle / beat-live、--beat-length、--beat-pulse 驱动 box-shadow）」的用例。
  // 官方 `ToolbarMusicButton`（`osu.Game/Overlays/Toolbar/ToolbarMusicButton.cs`）没有任何节拍脉动，118 按官方去掉了这层，用例随之删除；
  // 「按钮不随拍变化」现在由 `tests/118-shell-overlays.spec.ts` 的 A-15 / A-17 用例守。

  test('通知入口现在是可交互按钮：点击收起/展开当前显示的 toast 集合（核实方证伪 #8——旧实现是' +
    '不可交互的 div[role=status]）', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'broken.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('not a valid zip'),
    })
    const tray = page.getByTestId('notification-tray')
    await expect(tray).toBeVisible()

    const notifBtn = page.getByTestId('toolbar-notifications')
    await expect(notifBtn).toHaveAttribute('aria-expanded', 'true')
    await notifBtn.click()
    await expect(tray).not.toBeVisible()
    await expect(notifBtn).toHaveAttribute('aria-expanded', 'false')
    // 角标计数不受收起状态影响——收起只是不显示，不是清空。
    await expect(notifBtn.getByTestId('toolbar-notification-badge')).toHaveText('1')

    await notifBtn.click()
    await expect(tray).toBeVisible()
  })

  test('Ctrl+T 切换工具栏可见性（keybinds.ts 默认表 toggleToolbar，核实方证伪 #8 leftUnwired）', async ({
    page,
  }) => {
    await gotoSongSelect(page)
    const toolbar = page.getByTestId('toolbar')
    await expect(toolbar).toBeVisible()

    await page.keyboard.press('Control+t')
    await expect(toolbar).not.toBeVisible()

    await page.keyboard.press('Control+t')
    await expect(toolbar).toBeVisible()
  })

  test('结算页 beatSync 读的是"刚打完的这份谱面"，不是点唱机（核实方证伪 #7）：`App.svelte` 的' +
    '`handleStart` 一进游玩就 `jukebox.pause()`（draft §2.3「点唱机让位」，核实方证伪第二轮 #1 ' +
    '把 `stop()` 改成了 `pause()`），点唱机因此不再是结算页的节拍源——旧实现（结算页读 `jukebox.' +
    'beatSyncSource()`）在"点唱机暂停中，`#playing` 为假"的前提下只能退回 idle 静息心跳；这里' +
    '断言 beat-live 且 --beat-length 精确等于这局谱面自己的 timing point，证明结算页确实换了一个' +
    '不依赖点唱机状态的数据源。附带第三修复轮 gap5（46e D282 起改读光晕）：评级光晕的 filter 确实读 --beat-pulse ' +
    '算出来（旧实现若把 `main:global(.beat-live) .rank-glow` 那条改成常量，这里会红：' +
    '两个 --beat-pulse 值算出的字符串会保持相同）。', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-results.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910004, 250)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()
    await playOnePerfectRound(page)

    const resultsMain = page.getByTestId('results')
    await expect(resultsMain).toHaveClass(/beat-live/, { timeout: 5000 })
    await expect(resultsMain).toHaveCSS('--beat-length', '250ms')

    // 冻结契约不受影响：SS/SH 之外的评级不应该出现银色光晕相关的样式类（本条只是形状性检查，
    // 精确评级数值由 `results-screen.spec.ts` 覆盖）。
    const rank = page.getByTestId('results-rank')
    await expect(rank).toBeVisible()

    // 第三修复轮 gap5，46e D282 之后：节拍脉冲驱动的是评级光晕（`.rank-glow` 的 filter 模糊半径），`.rank` 本身已没有 text-shadow。
    // 固定 --beat-pulse 为两个值，光晕的计算 filter 必须跟着变——与 Toolbar.svelte 测试用例同一个手法（内联样式优先级最高，同步读取不会被下一帧覆盖）。
    const glow = page.getByTestId('results-rank-glow')
    const filterAt = (pulse: number) =>
      glow.evaluate((el, p) => {
        ;(el as HTMLElement).style.setProperty('--beat-pulse', String(p))
        return getComputedStyle(el).filter
      }, pulse)
    const filterLow = await filterAt(0)
    const filterHigh = await filterAt(1)
    expect(filterHigh, `光晕的 filter 应当随 --beat-pulse 变化（低 ${filterLow}，高 ${filterHigh}）`).not.toEqual(filterLow)

    expect(errors).toEqual([])
  })

  test('设置持久化端到端：从工具栏进入设置页、改一项设置、刷新页面，设置仍在', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()

    const settingsScreen = page.getByTestId('settings-screen')
    await expect(settingsScreen).toBeVisible()

    const fpsToggle = page.getByTestId('settings-fps-toggle')
    const wasChecked = await fpsToggle.isChecked()
    await fpsToggle.click()
    await expect(fpsToggle).toBeChecked({ checked: !wasChecked })

    // `bindPersistence()` 防抖 100 ms（`src/settings/store.ts`），写回 IndexedDB：刷新前读这个键，等它真的是新值，
    // 不靠固定时长去赛跑（上一轮的证伪 #9 点名的问题）。
    await expect
      .poll(() => readPersistedSetting(page, SETTINGS_SCHEMA.fpsMeterEnabled.key), { message: '设置写回 IndexedDB', timeout: 5_000 })
      .toBe(!wasChecked)

    // 修复轮 2（leader 裁定 2026-09-23 item 11）：05b 把首屏换成主菜单后，裸 `page.reload()`
    // 不再直接落回带工具栏的屏幕（先经过 Intro→主菜单，两者都不渲染 `Toolbar`，见
    // `App.svelte`），`reloadToSongSelect()` 先兜住这一段两头兼容的导航，落回选歌页之后再点
    // 设置——路由本身怎么记住"刚才在设置页"仍然不是本票范围，这里只验证设置值本身有没有从
    // IndexedDB 里活过来。
    await reloadToSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-fps-toggle')).toBeChecked({ checked: !wasChecked })
  })

  test('皮肤加载失败——设置页导入一份损坏的 .osk 触发 error 通知（统一通知通道覆盖第二类）', async ({
    page,
  }) => {
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()

    await page.getByTestId('settings-skin-import').setInputFiles({
      name: 'broken.osk',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('not a valid zip either'),
    })

    const errorItem = page.locator('[data-testid="notification-item"][data-kind="error"]')
    await expect(errorItem).toBeVisible()
    await expect(errorItem).toContainText('皮肤加载失败')
  })

  test('第三修复轮 gap5：设置页 beat-live 背景光晕的 opacity 确实读 --beat-pulse（此前只有 ' +
    'Toolbar 的 .idle 有测试，SettingsScreen/Results 的消费者完全没有测试守护）', async ({ page }) => {
    await gotoSongSelect(page)

    // 先让点唱机进入 beat-live（选中一份谱面），再打开设置页——`SettingsScreen.svelte` 的
    // beatSync 挂载点读的正是 `jukebox.beatSyncSource()`（见该文件头注释）。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-settings-beat.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910013, 333)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()

    await page.getByTestId('toolbar-settings').click()
    const settingsScreen = page.getByTestId('settings-screen')
    await expect(settingsScreen).toHaveClass(/beat-live/, { timeout: 5000 })

    // 46b：光晕从根节点的 `::before` 改成根节点下的 `.settings-beat-glow` 层，逐帧的 `--beat-pulse` 只写在这一层（登记为不继承），
    // 根节点的行内样式里没有它——根节点声明着一批继承的自定义属性，每帧改它的行内样式要把整个根节点重算。
    const glow = settingsScreen.locator(':scope > .settings-beat-glow')
    const inlinePulse = (el: Element) => (el as HTMLElement).style.getPropertyValue('--beat-pulse')
    await expect.poll(() => glow.evaluate(inlinePulse), { message: '逐帧的 --beat-pulse 写在光晕层上', timeout: 5000 }).not.toBe('')
    expect(await settingsScreen.evaluate(inlinePulse), '根节点的行内样式里没有逐帧的 --beat-pulse').toBe('')

    // 设两个值、同一个任务里读回（beatSync 的下一帧写入还没来）：光晕层的 opacity 必须跟着变。
    const opacityAt = (pulse: number) =>
      glow.evaluate((el, p) => {
        ;(el as HTMLElement).style.setProperty('--beat-pulse', String(p))
        return getComputedStyle(el).opacity
      }, pulse)
    const low = Number(await opacityAt(0))
    const high = Number(await opacityAt(1))
    expect(high).toBeGreaterThan(low)
  })

  // ---- 38 号票第二修复轮：逐条缺口的端到端回归 -------------------------------------------------

  test('核实方证伪第二轮 #1：退出游玩回到选歌页后点唱机自动从暂停处恢复（不是静音到底），' +
    '同一首曲目——不拉回预览起点也不换成另一首', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-resume.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910005)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()

    await page.getByTestId('toolbar-jukebox-toggle').click()
    let popover = page.getByTestId('jukebox-popover')
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 5000 })
    const titleBeforeGameplay = await popover.getByTestId('jukebox-current-title').textContent()
    await page.getByTestId('toolbar-jukebox-toggle').click() // 收起浮层，不挡后面的点击

    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await expect(page.getByTestId('toolbar')).not.toBeVisible()

    // 用暂停 → 退出，走真实的 PauseMenu 交互（照抄 `tests/gameplay-pause-fail.spec.ts` 的手法），
    // 不绕开 UI 直接操作状态。
    // D315：等 playState 真正切到 'playing' 再按 Escape，不固定等 500 ms（过渡屏长帧时 Escape 会退回选歌页）。
    await waitForGameplayPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()

    await expect(page.getByTestId('toolbar')).toBeVisible()
    await expect(page.getByTestId('song-select')).toBeVisible()

    await page.getByTestId('toolbar-jukebox-toggle').click()
    popover = page.getByTestId('jukebox-popover')
    // 不用户手动点过播放——应该自动从暂停处恢复，不是永远静音。
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 5000 })
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(titleBeforeGameplay ?? '')

    expect(errors).toEqual([])
  })

  test('核实方证伪第二轮 #2：点唱机里点"下一首"换曲时，选歌页选中行跟着变（同一份全局' +
    '"当前谱面"状态，不是只有选歌页→点唱机一个方向）', async ({ page }) => {
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles([
      { name: 'a.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(buildOszTitled(910006, '38 号票 曲目 A')) },
      { name: 'b.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(buildOszTitled(910007, '38 号票 曲目 B')) },
    ])
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 10000 })

    const rows = page.getByTestId('beatmap-set')
    await expect(rows).toHaveCount(2)
    await rows.first().click()

    // 选中的是哪一首：展开的那个集合面板的标题（集内难度面板的标题行不含曲名）。
    const expandedSet = page.locator('[data-testid="beatmap-set"][aria-expanded="true"]')
    await expect(expandedSet).toHaveCount(1)
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    // 43m-c（R3）：点击之后全局选中 150 ms 才落定；窗口里点唱机「下一首」会被待决的选中赢下（官方 `ensureGlobalBeatmapValid` 首行 flush），测的就不是「点唱机换曲、选中跟着变」了。
    await globalSettled(page)
    const titleBefore = await expandedSet.getByTestId('set-title').textContent()

    await page.getByTestId('toolbar-jukebox-toggle').click()
    await page.getByTestId('jukebox-next').click()

    // 只有两首曲目：无论洗牌排列是什么，next() 一定会切到"另外那一首"（见测试文件头注释的推导）。
    await expect(expandedSet).toHaveCount(1)
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await expect(async () => {
      const titleAfter = await expandedSet.getByTestId('set-title').textContent()
      expect(titleAfter).not.toEqual(titleBefore)
    }).toPass({ timeout: 5000 })
  })

  test('核实方证伪第二轮 #3：同一谱面集内切换难度——已经在播时不重播；用户在点唱机里手动暂停过' +
    '之后，切换到同一集合的另一难度应该保持暂停（不会被强制拉回播放）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'two-diffs.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOszTwoDiffs(910008)),
    })
    const rows = page.getByTestId('beatmap-row')
    await expect(rows).toHaveCount(2, { timeout: 10000 })

    // 点第一个难度——应该开始播放。
    await clickUnlessSelected(rows.first()) // 43m-a：第一个难度（推荐难度）导入时就已选中，再点它 = 开局
    await page.getByTestId('toolbar-jukebox-toggle').click()
    const popover = page.getByTestId('jukebox-popover')
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 5000 })

    // 用户在点唱机里手动暂停。
    await popover.getByTestId('jukebox-play-pause').click()
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')

    // 收起浮层，点第二个难度（同一个集合）。
    await page.getByTestId('toolbar-jukebox-toggle').click()
    // 43m-c（R3）：点唱机跟全局选中，`ensurePlaying` 在 150 ms 之后提交时才可能发生；不等的话下面「保持暂停」的断言先于它读到，会假绿。
    // 门禁修复 jukebox：经 helper 点面板正文并等全局落到这一行——43n 起整行包围盒中心是「未游玩」钮，裸 `click()` 没选中也会假绿。
    await clickUnlessSelected(rows.nth(1))

    await page.getByTestId('toolbar-jukebox-toggle').click()
    // 用户暂停过、且还是同一个集合——不应该被选中另一难度强制拉回播放（核实方证伪第二轮 #3）。
    await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')

    expect(errors).toEqual([])
  })

  test('核实方证伪第二轮 #4：游玩判定中隐藏通知，暂停后恢复展示（官方 Player.cs 的 ' +
    'Playing/Break 区分——此前这条断言不存在）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-notif.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910009)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    // 可见不等于时钟已经起步（`gameplayReady.ts` 头注释）：等 playState 为 playing，才是真的判定中。
    await waitForGameplayPlaying(page)

    // 真正处于判定中时注入一条通知——`window.__owPushTestNotification` 是本票新增的测试专用钩子
    // （`App.svelte`），不依赖任何游玩内部状态，只是给统一通知通道推一条 error。
    await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('判定中注入的测试通知'))

    // 判定中：托盘不应该出现（对应官方 OverlayActivationMode.Disabled）。
    await expect(page.getByTestId('notification-tray')).not.toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()

    // 暂停：通知应该恢复展示（官方 Break 状态回到 UserTriggered）。
    await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('判定中注入的测试通知')

    expect(errors).toEqual([])
  })

  // ---- 38 号票第三修复轮：逐条缺口的端到端回归 -------------------------------------------------

  test('第三修复轮 gap1：判定中发出的通知不会被静默丢失——处理门把"真正显示 + 开始倒计时"' +
    '延后到重新可用那一刻，不是在判定中就已经开始倒计时（官方 `NotificationOverlay.cs` 的 ' +
    '`updateProcessingMode()`/`processingPosts`/`postScheduler`，核实方 probe P3：旧实现的 ' +
    '`__owPushTestNotification` 固定传 `autoDismissMs: null`，恰好把这条问题掩盖掉）。这里用' +
    '默认时长（12000ms）过了超过 12 秒再暂停，若处理门没有真正把倒计时延后，这条通知会在判定中' +
    '就被自己的计时器静默 dismiss，暂停后再也看不到。', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-gap1.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildLongOsz(910020, 18000)),
    })
    await page.getByText('38 号票 gap1 判定中通知谱面').first().click()
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    // 222：先等真正进入判定中，再注入。此前这里是 `waitForTimeout(1000)`——`playfield-stage` 可见不等于 `playState` 已是 `playing`
    // （`gameplayReady.ts` 头注释），单独跑（冷启动：音频解码、Pixi 装配都没有前面用例留下的热缓存）时远端 `playing` 要晚 1 s 以上，
    // 注入落在加载期：官方 `Player.cs:559` 里加载期 `OverlayActivationMode` 是 `UserTriggered`，通知照常处理、照常显示，
    // 之后 `playing` 一到处理门关闭、`FlushAllToasts()`（`NotificationOverlay.cs:143-144`）把它收走，
    // 暂停时自然看不到——产品行为与官方一致，错的是用例的前提（它测的是「判定中发出」）。
    await waitForGameplayPlaying(page)
    await page.waitForTimeout(1000)

    await page.evaluate(() =>
      (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('判定中发出的测试通知'),
    )
    await expect(page.getByTestId('notification-tray')).not.toBeVisible()

    // 超过官方 12000ms 的默认自动消失时长——核心断言：处理门必须让这条通知在判定中根本没有
    // 开始倒计时，而不是"开始了倒计时、只是托盘被卸载看不见"。
    await page.waitForTimeout(12500)

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()

    // 暂停后处理门重新打开（250ms 延迟补跑排队中的动作）——通知这时候才真正显示，仍然能看到。
    await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('判定中发出的测试通知')

    expect(errors).toEqual([])
  })

  test('第三修复轮 gap1（另外两处）：观看回放时通知照常显示，不因为 `data-play-state` 是 ' +
    '\'playing\' 就隐藏——官方 `Player.cs:550`：`HasReplayLoaded` 时 `inGameplay` 恒为假，' +
    '`playingState` 是 `NotPlaying`，对应 `UserTriggered`（通知正常处理）', async ({ page }) => {
    // `playOnePerfectRound` 的 `clickAllCircles` 依赖 `window.__owCurrentTrackTimeMs`——
    // 与 line 471 那条既有测试同一个手法，忘了调用这个会在真实浏览器里当场报
    // `window.__owCurrentTrackTimeMs is not a function`。
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-gap1-replay.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910021, 250)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()
    await playOnePerfectRound(page)
    await expect(page.getByTestId('results')).toBeVisible()

    // 修复轮 2（leader 裁定 2026-09-23 item 11）：05b 把工具栏「首页」的目的地从选歌页换成了真正的
    // 主菜单，裸的 `toolbar-home` 点击 + 直接断言 `song-select` 可见在新构建下会卡住——
    // `clickToolbarHomeAndReachSongSelect()` 两头兼容。
    await clickToolbarHomeAndReachSongSelect(page)

    await page.getByText('38 号票 工具栏验收谱面').first().click()
    await page.getByTestId('ranking-tab').click()
    // 第 3 次终态核实（opus，2026-09-23）K1：点击 score-row 观看回放是另一次真正的跨局边界
    // （新的 `Gameplay` 挂载，`loadTrack()` 重新 decode 出全新的 `AudioBuffer` 对象）——上面
    // `playOnePerfectRound` 那一局的主音轨此刻已经 stop() 过，这里不先 reset 的话
    // `tests/helpers/trackTime.ts` 现在会显式抛错（见该文件「第 3 次终态核实」K1 段），而不是像
    // 旧版本那样静默给错数字。回放本身不读 `__owCurrentTrackTimeMs()`，之前能侥幸不报错纯属旧实现
    // 的静默容忍，不是这条用例真的不需要跨这道边界。
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await page.getByTestId('score-row').first().click()
    // 30 号票：点卡片先进成绩详情页，回放从详情页的「回放」进。
    await page.getByTestId('results-replay').click()

    // 观看回放期间 `data-play-state` 同样会经过 'playing'——但这是重放，不是真人判定中，
    // 通知不应该被隐藏。
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await page.evaluate(() =>
      (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('观看回放时发出的测试通知'),
    )
    await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 3000 })
    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('观看回放时发出的测试通知')
  })

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
  ]) {
    test(`第三修复轮 gap2：通知托盘照官方几何——锚点 TopRight、宽度 320、贴着工具栏底边` +
      `（${viewport.width}x${viewport.height}）。核实方证伪第二轮 refuted：上一轮挪到右下角，` +
      `理由"官方那块区域永远不会有游戏内容"是编造的——官方 toast 同样叠在选歌界面之上，这里不再` +
      `断言"不重叠"，只断言官方几何本身与"卡片之外的区域点击穿透"`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await gotoSongSelect(page)

      await page.getByTestId('osz-file-input').setInputFiles({
        name: `shell38-gap2-${viewport.width}.osz`,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(buildOsz(920000 + viewport.width)),
      })
      // 已选中难度——票面明确要求截图覆盖"已选中难度 + toast"这个状态，几何断言也在同一状态下做。
      await page.getByText('38 号票 工具栏验收谱面').first().click()
      await expect(page.getByTestId('details-panel')).toBeVisible()

      await page.getByTestId('osz-file-input').setInputFiles({
        name: 'broken.osz',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('this is not a valid zip file at all'),
      })
      const errorItem = page.locator('[data-testid="notification-item"][data-kind="error"]')
      await expect(errorItem).toBeVisible()
      // 118：卡片进场是从自身宽度滑入（500 ms OutQuint）、旧卡让位 150 ms（`Notification.cs:257-267`、`NotificationOverlayToastTray.cs:81-82`），走完再量几何。
      await waitForTrayAnimations(page)

      const toolbarBox = (await page.getByTestId('toolbar').boundingBox())!
      const trayBox = (await page.getByTestId('notification-tray').boundingBox())!
      const cardBox = (await errorItem.boundingBox())!
      expect(toolbarBox).not.toBeNull()
      expect(trayBox).not.toBeNull()
      expect(cardBox).not.toBeNull()

      // 锚点 TopRight：右边缘贴视口右边缘，顶边贴工具栏底边——`NotificationOverlay.cs` 的
      // `Anchor`/`Origin` 都是 `TopRight`，`OsuGame.cs:1723` 的 `overlayOffsetContainer.Padding.
      // Top = toolbarOffset`。
      expect(Math.round(trayBox.x + trayBox.width)).toBe(viewport.width)
      expect(Math.round(trayBox.y)).toBe(Math.round(toolbarBox.y + toolbarBox.height))
      // 宽度 320 个官方单位——`NotificationOverlay.WIDTH`；通知层在外层 `ScalingContainer` 里（`OsuGame.cs:1184-1193`），1 单位 = `--s1` = min(W/1024, H/768) px（49u 起；
      // 此前是固定 320 px，只在 s1 = 1 的 1024x768 下等价）。
      const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
      expect(Math.abs(trayBox.width - 320 * s1)).toBeLessThanOrEqual(1)
      // `Padding(20)`——卡片距托盘右边缘 20 单位，卡片自身宽度 320-40=280 单位。
      // 118：顶边再加卡片自己 `DragContainer` 的上内边距 3（`Notification.cs:137-141`，两张卡之间的 6 就是上下各 3），原值 20 → 新值 23。
      expect(Math.abs(cardBox.y - trayBox.y - 23 * s1)).toBeLessThanOrEqual(1)
      expect(Math.abs(trayBox.x + trayBox.width - (cardBox.x + cardBox.width) - 20 * s1)).toBeLessThanOrEqual(1)
      expect(Math.abs(cardBox.width - 280 * s1)).toBeLessThanOrEqual(1)

      // 官方那块区域确实会盖到选歌页内容（`ss-details` 详情面板）——不是需要修的 bug，见上面
      // script 头注释。真正要验证的是官方给出的机制：卡片之外的区域点击穿透，不拦截下面的内容。
      const passthroughPoint = { x: Math.round(trayBox.x + 4), y: Math.round(trayBox.y + 4) }
      const hitsTray = await page.evaluate(
        (p) => document.elementFromPoint(p.x, p.y)?.closest('[data-testid="notification-tray"]') !== null,
        passthroughPoint,
      )
      expect(hitsTray, '托盘框内、卡片之外（20px 内边距）的区域点击应该穿透，不应该命中托盘自己').toBe(false)

      // 第四修复轮修复：路径不再写死在 `.tmp/shots-38fix3/`——那样每次重跑（包括核实方自己的
      // 重跑）都会用同一个文件名覆盖上一轮的视觉证据（核实方 refuted 第 4 条实测抓到：现存文件
      // mtime 已经是核实方自己跑出来的，不是修复方那一轮的）。`testInfo.outputPath()` 按
      // "测试文件/用例标题/重试序号"分目录，每次运行天然不冲突，产物在 `test-results/` 下。
      await page.screenshot({ path: testInfo.outputPath(`gap2-${viewport.width}x${viewport.height}.png`) })
    })
  }

  // 118 A-17：这里原有一条「核实方证伪第二轮 #7：点唱机按钮的 opacity 由 CSS 读 --beat-pulse 算出」的用例。
  // 官方 `ToolbarMusicButton` 没有节拍脉动，118 去掉了按钮上的 beatSync，这条用例随之删除（「不随拍变化」由 118 spec 的 A-15 / A-17 守）。

  test('第三修复轮 gap3：退出游玩回到选歌页后恢复的是刚打的那个具体难度，不是集合排序后的' +
    '代表难度——核实方证伪第二轮 refuted（probe P1）：打 InsaneDiff（本用例用 Hard 版本名）、' +
    '暂停、退出，回来高亮的是同集的 NormalDiff。选中行/详情面板/点唱机三者一致地恢复成刚打的' +
    '那个难度', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    // OD0 的 Normal 排序在前（版本名 'Normal' < 'Hard' 字典序），OD9 的 Hard 排在后——
    // 点第二个（非代表难度）才能证明"不退回代表难度"这条断言真的在测点子上。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-gap3.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOszTwoDiffsDistinctOd(910030, 0, 9)),
    })
    const rows = page.getByTestId('beatmap-row')
    await expect(rows).toHaveCount(2, { timeout: 10000 })

    // Hard（OD9）——不是代表难度。门禁修复 jukebox：经 helper 点面板正文（43n 起整行包围盒中心是「未游玩」钮，点它不选中）。
    await clickUnlessSelected(rows.nth(1))
    await expect(page.getByTestId('difficulty-stats').locator('[data-stat="OD"] strong')).toHaveText('9')

    // 点选中那一行（`start-difficulty` 钩子只在选中面板的文字区上：选中的面板再点 = 开始）。
    await closeSongSelectMods(page)
    await rows.nth(1).getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    // D315：等 playState 真正切到 'playing' 再按 Escape（见 675 处注释）。
    await waitForGameplayPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()

    await expect(page.getByTestId('song-select')).toBeVisible()

    // 高亮行必须是 Hard（OD9），不是排序后排在前面的 Normal（OD0）。
    const activeRow = page.locator('.ss-row.active')
    await expect(activeRow).toHaveCount(1, { timeout: 5000 })
    // 43o（C2）原值 `activeRow.locator('.ss-row-sub')` 含 'Hard'：集内难度面板的副行只有星级与星星计数，难度名在 `row-version`（R37）。
    await expect(activeRow.getByTestId('row-version')).toHaveText('Hard')

    // 详情面板的 OD 必须是 9.00，不是 Normal 的 0.00——这是核实方 probe P1 实际截图里抓到的
    // 具体错误现象（`p1-after-quit.png`：OD 0.00）。
    await expect(page.getByTestId('difficulty-stats').locator('[data-stat="OD"] strong')).toHaveText('9')

    // 点唱机也要一致——打开浮层，标题里应该看不出区别（同一份音频/标题），但至少不应该报错，
    // 且 ensurePlaying 不应该把它拉去播放另一首。
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-popover')).toBeVisible()

    expect(errors).toEqual([])
  })

  test('第三修复轮 gap4（35d 改写前提）：`selectRow` 里 `jukebox.replaceQueueEntry(trackForRow(' +
    'row))` 有测试守护——同一谱面集两个难度用不同 `previewTime`，点开第二个（非代表）难度后，' +
    '队列里这个集合的槽位必须换成它自己的 `previewTime`（核实方证伪第二轮变异 B：注释掉这一行 ' +
    '18/18 仍绿，这里用 `jukebox.currentStartMs()` 精确区分两者，不再靠"共用同一份 ' +
    'previewTime=-1 分不出差别"的旧夹具）', async ({ page }) => {
    await gotoSongSelect(page)

    // lengthMs = estimateLengthMs(CIRCLES) = 2100 - 300 = 1800。previewA=200 → 170ms 起播；
    // previewB=1600 → 1570ms 起播——相差 1.4 秒，远大于任何合理的时序抖动。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-gap4.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOszTwoDiffsDistinctPreview(910031, 200, 1600)),
    })
    const rows = page.getByTestId('beatmap-row')
    await expect(rows).toHaveCount(2, { timeout: 10000 })

    // **35d 改写（前提被 35c 改变，见 DEBTS D59）**：原来这一步之后就直接断言
    // `currentStartMs() > 1400`，注释里写的前提是"这是这次播放的**第一次选择**（`isNewTrack`
    // 为真），`#selectAndStart` 会读队列里这个 id 当前的元数据"。**该前提自 35c（`7a1a175`）起
    // 不再成立**：导入完成即自动选中代表难度并起播（官方 `BeatmapCarousel.cs:477-481`
    // `HandleFilterCompleted` → `:564` `RequestRecommendedSelection` → `SongSelect.cs:336-340`
    // → `:577-587` → `:462` `Beatmap.Value`（在 `performDebounceSelection` 内）→ `:737` `updateVariousState` → `:747`
    // `ensurePlayingSelected`，与 35c 的 `runEmptySelectionFallback` 同一条链），此后点第二个
    // 难度属于**同一集合** ⇒ 官方那颗门 `if (!track.IsRunning && (UserPauseRequested != true ||
    // isNewTrack))`（`SongSelect.cs:498`）在"导入起播之后" `IsRunning` 已为真 ⇒ **整个条件
    // 为假、连判定都进不去 ⇒ 纯空操作**（不是"`isNewTrack` 假所以 `Play(false)`"——第二次点击
    // 根本没有调用 `Play`）。背后是 `MusicController.changeBeatmap`（`osu.Game/Overlays/
    // MusicController.cs:466-500`）的 `lastWorking.TryTransferTrack(current)` 在
    // `AudioEquals` 时（`WorkingBeatmap.cs:148-154`）把**同一个 `ITrack` 对象**交给新难度，
    // 于是 `last == track`。我方 `jukebox.ts:645-653` 镜像同一条门 ⇒ 读数停在代表难度的 170。
    // **产品是对的，依赖"第一次选择"的断言是过时的。**
    //
    // ⚠️ **这条自动选中只在筛选结果只剩一个集合时触发**——`attemptSelectSingleFilteredResult`
    // 见到第二个不同集合就 `return`（`BeatmapCarousel.cs:543-544`）。本用例的夹具是单个 `.osz`
    // （= 单集合）所以必触发；**日后若换成多集合夹具，这里的前提又会反过来失效**。
    //
    // 保留守护价值的手法：点选这一行本身仍然会跑 `replaceQueueEntry`（那不是播放动作），改成
    // 用一个**会重新开始播放**的入口去观测队列槽位的元数据——点唱机浮层里点队列那一项
    // （`jukebox.play(id)`，官方 `Play(requestedByUser: true)` 语义，无条件重新 `#startTrack`
    // 并重读队列里当前的条目，`jukebox.ts:537-545`）。拔掉 `replaceQueueEntry` 那一行 ⇒ 槽位
    // 仍是代表难度的 previewA=200 ⇒ 这里读到 170 ⇒ 红（此断言已按拔线变异实测验证，见 35d 报告）。
    // 43m-c（R3）：槽位替换（`replaceQueueEntry`）现在发生在防抖提交时；不等落定就点队列项，读到的是还没换的代表难度（170）。
    // 门禁修复 jukebox：经 helper 点面板正文并等全局落到这一行（43n 起整行包围盒中心是「未游玩」钮）。
    await clickUnlessSelected(rows.nth(1))

    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-popover')).toBeVisible()
    await openJukeboxPlaylist(page.getByTestId('jukebox-popover')) // 132：列表默认收着
    await page.getByTestId('jukebox-queue-item').first().click()

    await expect(async () => {
      const startMs = await page.evaluate(() => (window as unknown as { __owJukeboxStartMs: () => number | null }).__owJukeboxStartMs())
      expect(startMs).not.toBeNull()
      expect(startMs).toBeGreaterThan(1400)
      expect(startMs).toBeLessThan(1700)
    }).toPass({ timeout: 5000 })
  })

  // ---- 38 号票第四修复轮：逐条缺口的端到端回归 -------------------------------------------------

  /** 第四修复轮 item1（阻塞，第三修复轮引入的回归，核实方 refuted 第 1 条 probe P6）：选中集合里
   *  的非代表难度后，任何改变 `uniqueSetRows` 集合 id 序列、触发那个建队列 `$effect` 重跑的操作
   *  都会把选中行冲回代表难度——切换升/降序、导入另一个 `.osz`、搜索过滤掉别的集合，三种操作各测
   *  一次。成因链见 `SongSelect.svelte` 该 `$effect` 头注释的"第四修复轮修复"一段：`setQueue()`
   *  重建队列时无条件用 `rows` 里的代表难度建 `JukeboxTrack`，冲掉了 `selectRow()`/
   *  `replaceQueueEntry()` 留下的具体难度 `diffKey`，`#emit()` 让 `syncSelectedFromJukebox` 跟着
   *  把 `selected` 也改回代表难度。修法：给当前选中集合的槽位改用 `selected` 自己建 track。
   *
   *  **必须至少两个集合，标题排序键要真的不同**：默认 `sortMode` 是 `'title'`
   *  （`songSelectFilter.ts` `SORT_KEY.title`），`sortRows` 对相同 key 的行永远按插入序稳定排列
   *  （`a.index - b.index`，不受 `descending` 影响）——单独一个集合内两个难度共享同一个 `title`，
   *  谁是"代表难度"永远不变，切排序方向也不会让 `uniqueSetRows` 的 key（各集合 id 拼接）发生变化，
   *  测不出这条回归（踩过这个坑：只导入目标集合时"切排序方向"这个子用例即使在拔掉修复的代码上
   *  也会假绿）。每个子场景开局都额外带一个标题明显更靠后（`'ZZZ ...'`，Z 的 UTF-16 码位远大于
   *  目标集合标题开头的数字/中文字符）的"陪衬集合"，让升/降序切换真的会反转 `uniqueSetRows` 里
   *  两个集合的相对顺序、改变 `$effect` 的 key。 */
  const P6_REGRESSION_SCENARIOS: { label: string; setId: number; otherSetId: number; trigger: (page: import('@playwright/test').Page) => Promise<void> }[] = [
    {
      label: '切换排序方向（sort-direction）',
      setId: 910060,
      otherSetId: 910160,
      trigger: async (page) => {
        await page.getByTestId('sort-direction').click()
      },
    },
    {
      label: '导入另一个 .osz（改变 uniqueSetRows 的集合数量/顺序）',
      setId: 910061,
      otherSetId: 910161,
      trigger: async (page) => {
        await page.getByTestId('osz-file-input').setInputFiles({
          name: 'shell38-p6-third.osz',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(buildOszTitled(910261, '38 号票 P6 回归 第三个集合')),
        })
        await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 10000 })
      },
    },
    {
      label: '搜索过滤掉别的集合（search-input）',
      setId: 910062,
      otherSetId: 910162,
      trigger: async (page) => {
        // 精确搜代表难度的默认标题（`buildOsu` 的默认 `title`）——匹配自己这个集合的两个难度，
        // 不匹配"陪衬集合"，把它从可见列表里滤掉（改变 `uniqueSetRows` 的 key，触发重算）。
        await page.getByTestId('search-input').fill('38 号票 工具栏验收谱面')
      },
    },
  ]

  for (const scenario of P6_REGRESSION_SCENARIOS) {
    test(`第四修复轮 item1（阻塞回归）：选中非代表难度后${scenario.label}，高亮行与详情面板必须` +
      '仍是刚选的那个具体难度，不能被冲回集合排序后的代表难度', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)

      // 目标集合（两个难度，OD 区分）+ 一个标题明显靠后的陪衬集合——见上面 scenario 定义头注释。
      await page.getByTestId('osz-file-input').setInputFiles([
        {
          name: 'shell38-p6.osz',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(buildOszTwoDiffsDistinctOd(scenario.setId, 0, 9)),
        },
        {
          name: 'shell38-p6-other.osz',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(buildOszTitled(scenario.otherSetId, 'ZZZ 排序靠后的陪衬集合')),
        },
      ])
      // 43o：默认结构下两个集合 = 两个集合面板（目标集合在前：数字开头排在 `ZZZ` 之前）；Hard 是目标集合里的非代表难度（代表难度 = 显示顺序第一个 = Normal）。
      await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 10000 })
      await selectDifficulty(page, { set: '38 号票 工具栏验收谱面', version: 'Hard' }) // Hard（OD9）——非代表难度
      await expect(page.getByTestId('difficulty-stats').locator('[data-stat="OD"] strong')).toHaveText('9')

      await scenario.trigger(page)
      await page.waitForTimeout(300) // 给 `$effect` 一个 microtask/rAF 周期真正跑完。

      const activeRow = page.locator('.ss-row.active')
      await expect(activeRow).toHaveCount(1, { timeout: 5000 })
      await expect(activeRow.locator('.ss-row-title')).toContainText('Hard')
      await expect(page.getByTestId('difficulty-stats').locator('[data-stat="OD"] strong')).toHaveText('9')

      expect(errors).toEqual([])
    })
  }

  test('第四修复轮 item2：判失败后通知照常显示——官方 `Player.cs:550` `!GameplayState.HasFailed` ' +
    '与 `playState !== \'playing\'` 是同一件事的两种写法，此前没有任何用例覆盖"已失败"这个具体' +
    '状态（核实方变异 M1：把 failing 也当 Disabled，24 条既有用例仍然全绿）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-gapfail.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildFailFastOsz(910063)),
    })
    await page.getByText('38 号票 gap-fail 判失败通知谱面').first().click()
    // AC（Accuracy Challenge）——见 `buildFailFastOsu` 头注释：5 个物件全部不点，第一个自动 miss
    // 之后已经拿不到 90% 的理论最高可达准确率，比单纯等 HP drain 到 0 更快触发失败。
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-ac').click()
    await expect(page.getByTestId('mod-chip-ac')).toHaveClass(/active/)

    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()

    // 不点任何圆圈——等真的判失败（`data-play-state === 'failing'`），不是伪造这个状态。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 15_000 })

    await page.evaluate(() =>
      (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('已失败时发出的测试通知'),
    )
    // 超时必须明显短于 `FAIL_ANIMATION_DURATION_MS`（`gameplayFailSequence.ts` = 2500ms）——
    // 第一次这样写用的是 3000ms，比失败演出时长还宽，结果 M1 变异（把 failing 也当 Disabled）
    // 仍然绿：演出播完之后 `data-play-state` 自然转成 `finished`（不受 M1 影响，M1 只特判了
    // `failing`），`notificationsEnabled` 随之变回 true，判定中被处理门积压的这条通知这时候才
    // 补发出来，把 M1 的漏洞用一个无关的时序巧合掩盖掉了。这里把超时收紧到 1200ms（远小于
    // 2500ms），并且额外断言此刻仍然处于 `failing`——确保这条用例测的确实是"刚判失败那一刻"，
    // 不是"失败演出播完之后"。
    await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 1200 })
    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('已失败时发出的测试通知', {
      timeout: 500,
    })
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing')

    expect(errors).toEqual([])
  })

  test('第四修复轮 item3：退出游玩回到选歌页后，点唱机队列里这个集合的槽位也确实换成了刚打的那个' +
    '具体难度的元数据（不只是"选中行/详情面板对了、点唱机浮层能打开"）——核实方变异 M2：恢复时用' +
    '`selected = row` 代替 `selectRow(row)`（跳过 `replaceQueueEntry`），gap3 既有用例仍然全绿，' +
    '因为它只断言了"浮层可见"。这里用两个 `previewTime` 差出一大截的难度，退出重进后点开点唱机' +
    '浮层、点队列里那一条（`jukebox.play(id)` → 重新 `#startTrack`，会真正读一次队列里当前的' +
    '元数据），必须读到刚打的那个难度自己的起播点，不是代表难度的', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    // previewA=200（Normal，代表难度，见 gap4 用例同样的排序假设）→ 170ms 起播；
    // previewB=1600（Hard，非代表）→ 1570ms 起播，相差 1.4 秒。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-item3.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOszTwoDiffsDistinctPreview(910064, 200, 1600)),
    })
    const rows = page.getByTestId('beatmap-row')
    await expect(rows).toHaveCount(2, { timeout: 10000 })

    // **35d 改写（前提被 35c 改变，见 DEBTS D59）**：这里原本紧随点选再断言一次
    // `currentStartMs() > 1400`，前提与 gap4 同一句「这是这次播放的第一次选择（`isNewTrack`
    // 为真）」。35c 起导入完成就会自动选中代表难度并起播，同一集合内再点非代表难度不会重启，
    // 该断言读到的必然是 170 ⇒ 它已不再测量任何东西，删掉（机制与官方出处见 gap4 用例里那段
    // 完整注释）。**点选本身保留**——它对点唱机队列槽位的改动（`replaceQueueEntry`）正是本用例
    // 下面那段断言要验证的对象；产品在同一集合内不重启播放这件事由
    // `src/shell/jukebox.test.mts:557` 的提交态单测守护，不在这里重复。
    // 门禁修复 jukebox：经 helper 点面板正文并等全局落到这一行（43n 起整行包围盒中心是「未游玩」钮）。
    await clickUnlessSelected(rows.nth(1))

    await closeSongSelectMods(page)
    await rows.nth(1).getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    // D315：等 playState 真正切到 'playing' 再按 Escape（见 675 处注释）。
    await waitForGameplayPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible()

    // 恢复之后，选中行/详情面板已经是刚打的 Hard（`gap3` 用例已经覆盖）——这里额外强制点唱机
    // 重新 `#startTrack` 一次（打开浮层、点队列里唯一那一条），暴露队列槽位的元数据到底是不是
    // 刚打的那个具体难度的：如果恢复时跳过了 `replaceQueueEntry`（核实方变异 M2），队列槽位会
    // 停留在 `uniqueSetRows` 建队列 `$effect` 第一次重挂载时留下的**代表难度**（Normal，170ms）。
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-popover')).toBeVisible()
    await openJukeboxPlaylist(page.getByTestId('jukebox-popover')) // 132：列表默认收着
    await page.getByTestId('jukebox-queue-item').first().click()

    await expect(async () => {
      const startMs = await page.evaluate(() => (window as unknown as { __owJukeboxStartMs: () => number | null }).__owJukeboxStartMs())
      expect(startMs).not.toBeNull()
      expect(startMs).toBeGreaterThan(1400)
      expect(startMs).toBeLessThan(1700)
    }).toPass({ timeout: 5000 })

    expect(errors).toEqual([])
  })

  test('第四修复轮 item5：工具栏隐藏（Ctrl+T）时通知托盘跟着贴到视口顶边——官方 `OsuGame.cs:183` ' +
    '`toolbarOffset = Toolbar.Position.Y + Toolbar.DrawHeight` 是随工具栏位置算出来的，不是写死的' +
    '常量；上一轮 `top: var(--toolbar-height)` 恒定不变，从没跟着 `App.svelte` 的 `hidden` 状态' +
    '变化过', async ({ page }) => {
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'shell38-item5.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildOsz(910065)),
    })
    await page.getByText('38 号票 工具栏验收谱面').first().click()

    // 先在工具栏可见时发一条通知，确认贴着工具栏底边（gap2 已经断言过这个几何本身，这里只是
    // 拿它当"工具栏可见"这一态的对照基线）。
    await page.evaluate(() =>
      (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('item5 工具栏可见时的通知'),
    )
    await expect(page.getByTestId('notification-tray')).toBeVisible()
    const toolbarBox = (await page.getByTestId('toolbar').boundingBox())!
    let trayBox = (await page.getByTestId('notification-tray').boundingBox())!
    expect(Math.round(trayBox.y)).toBe(Math.round(toolbarBox.y + toolbarBox.height))

    // Ctrl+T 隐藏工具栏——`keybinds.ts` 默认表 `toggleToolbar`，与「Ctrl+T 切换工具栏可见性」
    // 那条既有用例同一个触发手法。
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).not.toBeVisible()

    // 托盘应该跟着贴到视口顶边（`top: 0`），不是继续悬空留一条工具栏高度的空白。
    await expect(async () => {
      trayBox = (await page.getByTestId('notification-tray').boundingBox())!
      expect(Math.round(trayBox.y)).toBe(0)
    }).toPass({ timeout: 3000 })

    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toBeVisible()
  })
})
