// 38 号票（修复轮）：全局工具栏 / 点唱机 / 统一通知通道 / beatSync 的端到端验收。
//
// **第三修复轮更新**：这份文件不再是"只写、不跑"——本轮按票面要求，用隔离配置/独立端口自己跑过
// （`npx vite build --outDir .tmp/38fix3-dist` 后 `OW_E2E_PORT=4221 OW_E2E_DIST=.tmp/38fix3-dist
// npx playwright test -c playwright.isolated.config.ts tests/shell-toolbar-jukebox.spec.ts`），
// 具体运行记录、拔线变红证据见本轮报告，不再声称"手动跑过等价脚本"这种间接证据。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { enterRoamFromMainMenu, enterSoloFromMainMenu, gotoMainMenuInitial, gotoSongSelect, installFastLoaderClock, revealToolbar, waitRulesetPersisted } from './helpers/navigation'
import zhAccount from '../src/i18n/locales/zh/account.ts'
import zhRoam from '../src/i18n/locales/zh/roam.ts'
import { ROAM_FAKE_SETS, installFakeMirror, officialApiSet } from './helpers/fakeMirror31'
import { goToMenu, openJukeboxPopover } from './helpers/jukeboxFlow'
import { toneWav } from './helpers/menu05b'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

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

function buildOsz(setId: number, beatLengthMs = 333): Uint8Array {
  return zipSync({
    'shell38.osu': new TextEncoder().encode(buildOsu(setId, beatLengthMs)),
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

  // #76：工具栏的通知按钮打开的是通知面板（官方 `NotificationOverlay`，`ToolbarNotificationButton.cs:42`），不是「收起 toast 托盘」。
  // 以前 `aria-expanded` 开局就是 true、点了什么也不打开（托盘空着时看不出变化）。
  test('通知按钮打开面板：aria-expanded 开局为 false；打开时托盘里的 toast 转进面板；「全部清除」清空通知分区；Esc 收起', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const button = page.getByTestId('toolbar-notifications')
    const panel = page.getByTestId('notification-panel')
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(panel).toHaveCount(0)

    await page.evaluate(() => {
      const push = (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification
      push('76 first error')
      push('76 second error')
    })
    await expect(page.locator('[data-testid="notification-item"]')).toHaveCount(2)
    await expect(page.getByTestId('toolbar-notification-badge')).toHaveText('2')

    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(panel).toHaveAttribute('data-open', 'true')
    await expect(page.locator('[data-testid="notification-item"]'), '托盘里的卡转进了面板').toHaveCount(0, { timeout: 5000 })
    const inPanel = page.getByTestId('panel-notification-item')
    await expect(inPanel).toHaveCount(2)
    await expect(inPanel.first()).toContainText('76 second error') // 最新的在最前
    await expect(page.getByTestId('notification-section-count-notifications')).toHaveText('2')
    await expect(inPanel.first(), '面板里的错误卡是 group，不是 alert（一批旧卡同时挂上，不能被读屏一口气念完）').toHaveAttribute('role', 'group')

    // 面板是模态：开着时在选歌页打字不能漏进搜索框（`modalOverlayOpen()` 含通知面板；不含时选歌页会把点面板空白处掉下来的焦点收回搜索框）。
    await page.getByTestId('notification-section-notifications').locator('h2').click()
    await page.keyboard.type('zq')
    await expect(page.getByTestId('search-input')).toHaveValue('')

    await page.getByTestId('notification-clear-all-notifications').click()
    await expect(inPanel).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(panel).toHaveCount(0, { timeout: 5000 })
    await expect(button, '收起后焦点回到工具栏的通知按钮').toBeFocused()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('song-select'), 'Esc 只收面板（官方 `OsuFocusedOverlayContainer` 先收下 Back），选歌页不当返回键').toBeVisible()
    await expect(page.getByTestId('toolbar-notification-badge'), '收起时全部已读').toHaveCount(0)
    expect(errors).toEqual([])
  })

  // 同一件事在主菜单上：Esc 在 TopLevel 是「回到 Initial」（`ButtonSystem.goBack`），面板开着时这一下归面板（官方焦点浮层先收下 Back）。
  test('通知面板开着时在主菜单按 Esc：只收面板，主菜单留在 TopLevel', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    const menu = page.getByTestId('main-menu')
    await page.getByTestId('menu-logo').click()
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
    await page.keyboard.press('Control+n')
    await expect(page.getByTestId('notification-panel')).toHaveAttribute('data-open', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('notification-panel')).toHaveCount(0, { timeout: 5000 })
    await page.waitForTimeout(600)
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
    expect(errors).toEqual([])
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

  // ppy/osu PR 38604：点唱机也在「侧边浮层互相取消」名单里（`OsuGame.cs:1269`）：开设置、通知收点唱机，开点唱机收设置、通知。
  test('点唱机与设置、通知互相取消：开设置收点唱机；开点唱机收设置；开通知收点唱机', async ({ page }) => {
    await gotoSongSelect(page)
    const popover = page.getByTestId('jukebox-popover')
    const settings = page.getByTestId('settings-screen')

    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toBeVisible()
    await page.getByTestId('toolbar-settings').click()
    await expect(settings).toBeVisible()
    await expect(popover, '开设置时点唱机被收起').toBeHidden()

    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toBeVisible()
    await expect(settings, '开点唱机时设置被收起').toBeHidden()

    await page.keyboard.press('Control+n') // 点唱机开着时点工具栏按钮只算「点在浮层外」收浮层，所以用热键开通知
    await expect(page.getByTestId('notification-panel')).toHaveAttribute('data-open', 'true')
    await expect(popover, '开通知时点唱机被收起').toBeHidden()
  })

  // 点唱机四个顽疾（产品裁定）：队列是整座库、主动操作从 0:00 起、上一首按本次起播后已播时长判。
  // 三首单难度谱面：两个物件相隔 30 s（谱面长度 30 s），预览点 12 s，音频 35 s ——预览点远大于 5 s，与 0:00 分得开。
  const QUEUE_SETS = [
    { setId: 960001, title: 'JB Queue Alpha' },
    { setId: 960002, title: 'JB Queue Bravo' },
    { setId: 960003, title: 'JB Queue Charlie' },
  ] as const
  function queueOsu(setId: number, title: string): string {
    return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
PreviewTime: 12000

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:jukebox-queue
ArtistUnicode:jukebox-queue
Creator:jukebox-queue
Version:Normal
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
0,500,4,2,0,60,1,0

[HitObjects]
100,100,0,5,0,0:0:0:0:
400,300,30000,1,0,0:0:0:0:
`
  }
  async function importQueueSets(page: import('@playwright/test').Page): Promise<import('@playwright/test').Locator> {
    await page.getByTestId('osz-file-input').setInputFiles(
      QUEUE_SETS.map((x) => ({
        name: `jukebox-queue-${x.setId}.osz`,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(zipSync({ 'queue.osu': new TextEncoder().encode(queueOsu(x.setId, x.title)), 'audio.wav': toneWav(35) })),
      })),
    )
    const rows = page.getByTestId('beatmap-set')
    await expect(rows).toHaveCount(QUEUE_SETS.length, { timeout: 15_000 })
    return rows
  }
  type JukeboxProbeState = { queueLength: number; currentId: string | null; currentTitle: string | null; playing: boolean; songSelectActive: boolean; startMs: number | null; timeMs: number; lengthMs: number }
  const jukeboxState = (page: import('@playwright/test').Page): Promise<JukeboxProbeState> =>
    page.evaluate(() => (window as unknown as { __owJukeboxProbe: { state: () => JukeboxProbeState } }).__owJukeboxProbe.state())

  test('队列是整座库：选歌页搜索筛到一首、回主菜单，队列仍是全库；曲终切到下一首且从 0:00 起', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importQueueSets(page)
    await expect.poll(async () => (await jukeboxState(page)).queueLength, { message: '导入之后队列是全库' }).toBe(3)

    // 搜索筛到只剩 Bravo：列表只剩一个集合，队列仍是三首（搜索只决定前缀顺序，不裁小）。
    await page.getByTestId('search-input').fill('Bravo')
    await expect(rows).toHaveCount(1)
    await page.waitForTimeout(600) // 让筛选的防抖与队列的 `$effect` 都走完，再读
    expect((await jukeboxState(page)).queueLength, '筛到一首之后队列没有被裁小').toBe(3)

    // 回主菜单：主菜单照常放，队列仍是全库（旧实现此时只剩一首，单曲循环）。
    await goToMenu(page)
    await expect.poll(async () => (await jukeboxState(page)).playing, { message: '主菜单上点唱机在放' }).toBe(true)
    expect((await jukeboxState(page)).queueLength).toBe(3)

    // 曲终：seek 到末尾附近触发 ended，切到下一首（队列里另一首），且从 0:00 起播。
    const before = (await jukeboxState(page)).currentId
    await page.evaluate(() => {
      const probe = (window as unknown as { __owJukeboxProbe: { state: () => { lengthMs: number }; seekToMs: (ms: number) => void } }).__owJukeboxProbe
      probe.seekToMs(probe.state().lengthMs - 400)
    })
    await expect.poll(async () => (await jukeboxState(page)).currentId, { message: '曲终切到队列里的另一首' }).not.toBe(before)
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    const after = await jukeboxState(page)
    expect(after.startMs, '切到下一首从 0:00 起播').toBe(0)
    expect(after.timeMs).toBeLessThan(5_000)
    expect(errors).toEqual([])
  })

  test('#87 去过漫游台之后库队列完好：漫游台上点唱机换成电台（队列只有在播那张），回主菜单那首接着响，进选歌页它仍接着响，玩家选了库里的谱面才换回库：队列仍是全库三首、当前是库里的', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await importQueueSets(page)
    await expect.poll(async () => (await jukeboxState(page)).queueLength).toBe(3)
    await goToMenu(page)

    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => (await jukeboxState(page)).currentId, { message: '电台放上在播的那张', timeout: 20_000 }).toMatch(/^roam:/)
    expect((await jukeboxState(page)).queueLength, '电台期间队列只有在播那张').toBe(1)

    await page.getByTestId('roam-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    expect((await jukeboxState(page)).currentId, '回主菜单：电台那首接着放完（Q6）').toMatch(/^roam:/)

    await enterSoloFromMainMenu(page)
    await expect(page.getByTestId('song-select')).toBeVisible()
    // #199：漫游里放的那首不在库里，选歌页只选中一行看详情，不把它切走；玩家自己点了别的谱面才换回库里的曲目，那一刻库队列里没有漫游曲目。
    await page.waitForTimeout(2000)
    expect((await jukeboxState(page)).currentId, '选歌页不切走电台那首').toMatch(/^roam:/)
    expect((await jukeboxState(page)).playing).toBe(true)
    await page.locator('[data-testid="beatmap-set"]:not([aria-expanded="true"])').first().click()
    await expect.poll(async () => (await jukeboxState(page)).currentId, { message: '玩家选了库里的谱面，换回库里的曲目' }).not.toMatch(/^roam:/)
    await expect.poll(async () => (await jukeboxState(page)).queueLength, { message: '队列仍是全库，漫游曲目没进去' }).toBe(3)
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    expect(errors).toEqual([])
  })

  test('主动操作从 0:00 起播，上一首按本次起播后已播时长判：选歌页上浮层点曲目 / 下一首 / 上一首都是 0:00，刚起播按上一首真的切歌', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const rows = await importQueueSets(page)
    await expect.poll(async () => (await jukeboxState(page)).queueLength).toBe(3)

    // 轮播选行（`ensurePlaying`）：选歌页从预览点起播（约 12 s，不是 0）。
    await rows.filter({ hasText: QUEUE_SETS[0].title }).click()
    await expect.poll(async () => (await jukeboxState(page)).currentTitle).toBe('JB Queue Alpha')
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    const picked = await jukeboxState(page)
    expect(picked.songSelectActive).toBe(true)
    expect(picked.startMs, '选歌页轮播选行：预览点').toBeGreaterThan(5_000)

    // 刚起播（已播 < 5 s，绝对位置却 ≈ 12 s）按上一首：真的切到上一首，不是重播当前；从 0:00 起。
    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-prev').click()
    await expect.poll(async () => (await jukeboxState(page)).currentId, { message: '起播不到 5 秒：上一首切歌' }).not.toBe(picked.currentId)
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    expect((await jukeboxState(page)).startMs, '上一首：0:00').toBe(0)

    // 下一首：0:00。
    const afterPrev = (await jukeboxState(page)).currentId
    await popover.getByTestId('jukebox-next').click()
    await expect.poll(async () => (await jukeboxState(page)).currentId).not.toBe(afterPrev)
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    expect((await jukeboxState(page)).startMs, '下一首：0:00').toBe(0)

    // 点播放列表里的曲目：0:00。
    await popover.getByTestId('jukebox-playlist-toggle').click()
    const current = (await jukeboxState(page)).currentTitle
    const target = QUEUE_SETS.map((x): string => x.title).find((title) => title !== current)!
    await popover.getByTestId('jukebox-queue-item').filter({ hasText: target }).click()
    await expect.poll(async () => (await jukeboxState(page)).currentTitle).toBe(target)
    await expect.poll(async () => (await jukeboxState(page)).playing).toBe(true)
    expect((await jukeboxState(page)).startMs, '浮层点曲目：0:00').toBe(0)

    // 起播 5 秒之后按上一首：重播当前（seek 到 0）。
    const playingId = (await jukeboxState(page)).currentId
    await page.evaluate(() => (window as unknown as { __owJukeboxProbe: { seekToMs: (ms: number) => void } }).__owJukeboxProbe.seekToMs(8_000))
    await popover.getByTestId('jukebox-prev').click()
    await expect.poll(async () => (await jukeboxState(page)).timeMs, { message: '播过 5 秒再按上一首：重播当前' }).toBeLessThan(3_000)
    expect((await jukeboxState(page)).currentId).toBe(playingId)
    expect(errors).toEqual([])
  })

  // 118 A-17：这里原有一条「beatSync：点唱机按钮随拍呼吸（idle / beat-live、--beat-length、--beat-pulse 驱动 box-shadow）」的用例。
  // 官方 `ToolbarMusicButton`（`osu.Game/Overlays/Toolbar/ToolbarMusicButton.cs`）没有任何节拍脉动，118 按官方去掉了这层，用例随之删除；
  // 「按钮不随拍变化」现在由 `tests/118-shell-overlays.spec.ts` 的 A-15 / A-17 用例守。

  // 118 A-17：这里原有一条「核实方证伪第二轮 #7：点唱机按钮的 opacity 由 CSS 读 --beat-pulse 算出」的用例。
  // 官方 `ToolbarMusicButton` 没有节拍脉动，118 去掉了按钮上的 beatSync，这条用例随之删除（「不随拍变化」由 118 spec 的 A-15 / A-17 守）。

})

// -------------------- merged from tests/301-global-ruleset.spec.ts --------------------
test.describe('301-global-ruleset', () => {
  // 301：全局模式（ruleset）与工具栏的模式选择器。官方 `Toolbar.cs:116-141`（选择器在左侧设置、主菜单之后）、`ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、
  // `OsuGame.cs:420-436`（模式持久化）、`OsuGame.cs:751-757`（呈现别的模式的谱面时切模式）、`BeatmapCarouselFilterMatching.cs:56`（选歌页只列当前模式）。

  const activeMode = (page: Page) => page.locator('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')

  /** 线的中心与当前模式按钮的中心相差多少像素（线在动画之后落在按钮下面）。 */
  async function lineOffsetFromActive(page: Page): Promise<number> {
    return page.evaluate(() => {
      const line = document.querySelector<HTMLElement>('.ruleset-line')
      const active = document.querySelector<HTMLElement>('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')
      if (!line || !active) return Number.POSITIVE_INFINITY
      const l = line.getBoundingClientRect()
      const a = active.getBoundingClientRect()
      return Math.abs(l.left + l.width / 2 - (a.left + a.width / 2))
    })
  }

  test('点击模式按钮即切换，线滑到新按钮下面，刷新之后仍是这个模式', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await revealToolbar(page)

    await page.getByTestId('toolbar-ruleset-taiko').click()
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
    await expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 }).toBeLessThan(2)

    // 345：刷新前等模式真的落盘（设置写回防抖 100 ms），否则刷新后读回的仍是 osu!
    await waitRulesetPersisted(page, 'taiko')
    await page.reload()
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

    expect(errors).toEqual([])
  })

  // #160: Ctrl+5-8 now select the arcade modes (covered by `tests/160a-arcade-seam.spec.ts` and the `rulesetHotkey` unit test); Ctrl+9 is still an empty slot.
  test('Ctrl+1..4 切到对应模式；Ctrl+9 没有对应模式，当前模式不动', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await revealToolbar(page)

    await page.keyboard.press('Control+3')
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
    await page.keyboard.press('Control+9')
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
    await page.keyboard.press('Control+4')
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
    await page.keyboard.press('Control+1')
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

    expect(errors).toEqual([])
  })
})

// ---- #50：osu! 账号登录（工具栏用户按钮 + 登录浮层）。全部用路由桩：`/api/osu/*`（同源中转）、`osu.ppy.sh`（授权页）、`a.ppy.sh`（头像），不碰真实的 osu!。----

interface RelayLogEntry {
  path: string
  body?: Record<string, string>
  auth?: string | null
  hashAtRequest?: string
}

const STUB_USER = { id: 7, username: 'StubPlayer', avatar_url: 'https://a.ppy.sh/7?1.png', statistics: { global_rank: 1234 } }
const STUB_AVATAR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6a8"/></svg>'

/** 启用态的假中转：换令牌按体分流，`me` 回固定用户。`refreshStatus` 不是 200 时续期被拒。所有请求记进返回的数组。 */
async function installEnabledRelay(page: Page, opts: { codeExpiresIn?: number; refreshStatus?: number } = {}): Promise<RelayLogEntry[]> {
  const log: RelayLogEntry[] = []
  await page.route('**/api/osu/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
    if (path === '/api/osu/token') {
      const body = req.postDataJSON() as Record<string, string>
      log.push({ path, body, hashAtRequest: await page.evaluate(() => location.hash) })
      if ('code' in body) return route.fulfill({ json: { token_type: 'Bearer', expires_in: opts.codeExpiresIn ?? 86400, access_token: 'acc-1', refresh_token: 'ref-1' } })
      if ((opts.refreshStatus ?? 200) !== 200) return route.fulfill({ status: opts.refreshStatus, json: { error: 'invalid_grant' } })
      return route.fulfill({ json: { token_type: 'Bearer', expires_in: 86400, access_token: 'acc-2', refresh_token: 'ref-2' } })
    }
    if (path === '/api/osu/v2/me') {
      log.push({ path, auth: req.headers()['authorization'] ?? null })
      return route.fulfill({ json: STUB_USER })
    }
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  await page.route('https://a.ppy.sh/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: STUB_AVATAR_SVG }))
  return log
}

/** 读登录用的 IndexedDB（库 `osu-web-account`、store `auth`）里所有的键。 */
async function accountDbKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('osu-web-account')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('auth')) {
            db.close()
            resolve([])
            return
          }
          const req = db.transaction('auth', 'readonly').objectStore('auth').getAllKeys()
          req.onsuccess = () => {
            db.close()
            resolve(req.result.map(String))
          }
          req.onerror = () => reject(req.error)
        }
      }),
  )
}

test.describe('#50 osu! 账号登录（路由桩）', () => {
  test('中转未启用（纯静态托管、enabled:false、非 JSON、404）：用户按钮整个不出现，控制台无错误，只探测一次', async ({ page }) => {
    test.setTimeout(90_000) // 四次整页载入（每次都过 Intro）
    const errors = collectPageErrors(page)
    let variant: 'static' | 'disabled' | 'html' | '404' = 'static'
    let statusCalls = 0
    await page.route('**/api/osu/**', (route) => {
      statusCalls++
      // 纯静态托管（GitHub Pages、vite preview / dev）：不拦，由静态服务器回答——构建里带着一份「未启用」的静态探测文件（`public/api/osu/status`）。
      if (variant === 'static') return route.continue()
      if (variant === 'disabled') return route.fulfill({ json: { enabled: false } })
      if (variant === 'html') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>spa fallback</title>' })
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
    })
    for (const v of ['static', 'disabled', 'html', '404'] as const) {
      variant = v
      statusCalls = 0
      await gotoMainMenuInitial(page)
      await expect.poll(() => statusCalls, { message: `${v}：探测发出` }).toBe(1)
      await revealToolbar(page)
      // 探测的结果落到状态要一个微任务；多等一点，再确认按钮没有出现、也没有重试。
      await page.waitForTimeout(500)
      await expect(page.getByTestId('toolbar-user')).toHaveCount(0)
      await expect(page.getByTestId('toolbar-clock')).toBeVisible()
      expect(statusCalls, `${v}：不重试`).toBe(1)
    }
    // 只有故意回 404 的那一次，浏览器自己会记一条资源加载失败（不是产品代码写的，JS 拦不住）；纯静态托管那一次由静态探测文件回 200，不许有；其余一律不许有。
    const networkLine = /Failed to load resource: the server responded with a status of 404.*\/api\/osu\/status/
    expect(errors.filter((e) => networkLine.test(e)).length).toBe(1)
    expect(errors.filter((e) => !networkLine.test(e))).toEqual([])
  })

  test('登录闭环：跳授权页（参数与 state）→ 带 fragment 回来 → 先抹 fragment 再换令牌 → 快过期自动续一次 → 显示用户名与头像 → 退出后 IndexedDB 没有令牌', async ({ page }) => {
    const errors = collectPageErrors(page)
    // 这一条测整页跳转的那条路（弹窗被浏览器拦截时的退路，也是弹窗里没人接手时回调页自己的处理）；弹窗登录见下面 `#199` 一组。
    await page.addInitScript(() => {
      window.open = () => null
    })
    // 换来的令牌 30 s 后过期，落在续期余量（60 s）里：取资料之前要先续一次。
    const log = await installEnabledRelay(page, { codeExpiresIn: 30 })
    let authorizeUrl: URL | null = null
    await page.route('https://osu.ppy.sh/**', (route) => {
      authorizeUrl = new URL(route.request().url())
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>authorize stub</title>' })
    })

    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    const userButton = page.getByTestId('toolbar-user')
    await expect(userButton).toHaveAttribute('data-phase', 'signedOut')
    await expect(page.getByTestId('toolbar-username')).toHaveText(zhAccount['account.guest'])
    // 官方顺序：音乐、用户、时钟、通知（`Toolbar.cs:172-180`）。
    const order = await page.getByTestId('toolbar-right').evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('[data-testid]')].map((e) => e.dataset.testid).filter((id) => ['toolbar-jukebox-toggle', 'toolbar-user', 'toolbar-clock', 'toolbar-notifications'].includes(id ?? '')),
    )
    expect(order).toEqual(['toolbar-jukebox-toggle', 'toolbar-user', 'toolbar-clock', 'toolbar-notifications'])

    await userButton.click()
    await expect(page.getByTestId('login-overlay')).toHaveAttribute('data-open', 'true')
    await expect(page.getByTestId('login-privacy')).toHaveText(zhAccount['account.privacy'])
    await page.getByTestId('login-sign-in').click()
    await expect.poll(() => authorizeUrl?.origin ?? '').toBe('https://osu.ppy.sh')
    const authorize = authorizeUrl as unknown as URL
    expect(authorize.pathname).toBe('/oauth/authorize')
    const origin = new URL(test.info().project.use.baseURL!).origin
    expect(authorize.searchParams.get('client_id')).toBe('4242')
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${origin}/api/osu/callback`)
    expect(authorize.searchParams.get('response_type')).toBe('code')
    expect(authorize.searchParams.get('scope')).toBe('identify public')
    const state = authorize.searchParams.get('state') ?? ''
    expect(state).toMatch(/^[0-9a-f]{64}$/)
    expect(log.filter((e) => e.path === '/api/osu/token')).toEqual([])

    // osu! 授权后，中转的 callback 302 回站点根、授权结果在 fragment 里；这里直接导航到它会给的地址。
    await page.goto(`/#osu_code=code-1&osu_state=${state}`)
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => log.filter((e) => e.path === '/api/osu/v2/me').length).toBe(1)
    expect(new URL(page.url()).hash).toBe('')
    const tokenCalls = log.filter((e) => e.path === '/api/osu/token')
    expect(tokenCalls.map((e) => e.body)).toEqual([{ code: 'code-1' }, { refresh_token: 'ref-1' }])
    expect(tokenCalls[0]!.hashAtRequest, '换令牌之前 fragment 已抹掉').toBe('')
    expect(log.filter((e) => e.path === '/api/osu/v2/me').map((e) => e.auth)).toEqual(['Bearer acc-2'])
    expect(await page.evaluate(() => sessionStorage.getItem('osu-oauth-state')), 'state 用一次即删').toBeNull()

    await revealToolbar(page)
    await expect(userButton).toHaveAttribute('data-phase', 'signedIn')
    await expect(page.getByTestId('toolbar-username')).toHaveText('StubPlayer')
    await expect(userButton.getByTestId('osu-avatar-img')).toHaveAttribute('src', 'https://a.ppy.sh/7?1.png')
    expect(await accountDbKeys(page)).toEqual(expect.arrayContaining(['token', 'me']))

    // 打开浮层：已登录卡片；资料在 TTL 内，不再请求 `me`。
    await userButton.click()
    await expect(page.getByTestId('login-overlay')).toHaveAttribute('data-phase', 'signedIn')
    await expect(page.getByTestId('login-username')).toHaveText('StubPlayer')
    expect(log.filter((e) => e.path === '/api/osu/v2/me').length).toBe(1)

    await page.getByTestId('login-sign-out').click()
    await expect(userButton).toHaveAttribute('data-phase', 'signedOut')
    await expect(page.getByTestId('toolbar-username')).toHaveText(zhAccount['account.guest'])
    await expect.poll(() => accountDbKeys(page)).toEqual([])
    expect(await page.evaluate(() => sessionStorage.getItem('osu-oauth-state'))).toBeNull()
    expect(errors).toEqual([])
  })

  test('state 对不上：不换令牌，提示失败，fragment 照样抹掉', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installEnabledRelay(page)
    await installFastLoaderClock(page)
    await page.goto('/#osu_code=code-1&osu_state=not-the-one-we-sent')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('notification-item').filter({ hasText: zhAccount['account.notice.state_mismatch'] })).toHaveCount(1)
    expect(new URL(page.url()).hash).toBe('')
    expect(log.filter((e) => e.path === '/api/osu/token')).toEqual([])
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    expect(errors).toEqual([])
  })

  test('续期被拒：清令牌、回未登录、提示一次', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installEnabledRelay(page, { codeExpiresIn: 30, refreshStatus: 400 })
    // 模拟「点登录时存下的 state」：只在带着这个 state 回来的那次导航里写进 sessionStorage。
    await page.addInitScript(() => {
      if (location.hash.includes('osu_state=st-e2e')) sessionStorage.setItem('osu-oauth-state', 'st-e2e')
    })
    await installFastLoaderClock(page)
    await page.goto('/#osu_code=code-1&osu_state=st-e2e')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('notification-item').filter({ hasText: zhAccount['account.notice.session_expired'] })).toHaveCount(1)
    expect(log.filter((e) => e.path === '/api/osu/token').map((e) => e.body)).toEqual([{ code: 'code-1' }, { refresh_token: 'ref-1' }])
    expect(log.filter((e) => e.path === '/api/osu/v2/me')).toEqual([])
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    await expect.poll(() => accountDbKeys(page)).toEqual([])
    // 续期被拒的那个 400，浏览器自己会记一条资源加载失败（不是产品代码写的）；其余一律不许有。
    const networkLine = /Failed to load resource: the server responded with a status of 400.*\/api\/osu\/token/
    expect(errors.filter((e) => networkLine.test(e)).length).toBe(1)
    expect(errors.filter((e) => !networkLine.test(e))).toEqual([])
  })
})

// ---- #50 D2：登录后漫游画像吃到官方 Best。路由桩：`/api/osu/*`、镜像站（`installFakeMirror`）。----

/** 10 条官方 Best（osu! 模式，星级 6.0 … 6.9），字段照 `SoloScoreInfo.cs` 写。 */
function stubBestScores() {
  return Array.from({ length: 10 }, (_, i) => ({
    id: 7000 + i,
    user_id: 7,
    beatmap_id: 80_000 + i,
    ruleset_id: 0,
    passed: true,
    total_score: 900_000,
    accuracy: 0.97,
    max_combo: 500,
    rank: 'A',
    mods: [],
    statistics: { great: 480 },
    ended_at: '2026-11-01T00:00:00Z',
    user: { id: 7, username: 'StubPlayer' },
    beatmap: { id: 80_000 + i, beatmapset_id: 90_000 + i, checksum: `best-md5-${i}`, mode_int: 0, difficulty_rating: 6 + i / 10, total_length: 120, cs: 4, version: 'Insane' },
    beatmapset: { id: 90_000 + i, creator: 'BestMapper', title: 'Best', artist: 'Best' },
  }))
}

test.describe('#50 D2 漫游画像接官方 Best（路由桩）', () => {
  test('未登录时调谐抽屉「成绩不足」；登录后建议星级来自官方 Best（6.15 — 7.05），抽屉里多一行说明；Best 只拉一次', async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    const bestCalls: string[] = []
    await page.route('**/api/osu/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
      if (url.pathname === '/api/osu/v2/me') return route.fulfill({ json: STUB_USER })
      // 登录后漫游搜谱先走中转的官方搜索（#133）：把同一组漫游集合回成官方形状，免得 404 进页面错误。
      if (url.pathname === '/api/osu/v2/beatmapsets/search') {
        return route.fulfill({ json: { beatmapsets: ROAM_FAKE_SETS.map((set) => ({ ...officialApiSet(set), status: 'ranked' })), cursor: null, total: ROAM_FAKE_SETS.length } })
      }
      if (url.pathname === '/api/osu/v2/users/7/scores/best') {
        bestCalls.push(`${url.pathname}${url.search}`)
        return route.fulfill({ json: stubBestScores() })
      }
      return route.fulfill({ status: 404, json: { error: 'not_found' } })
    })
    await page.route('https://a.ppy.sh/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: STUB_AVATAR_SVG }))

    const openTuning = async (): Promise<void> => {
      await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('roam-footer-tuning').click()
      await expect(page.getByTestId('roam-stars-locked')).toBeVisible()
    }

    // 未登录（中转启用）：本地没有成绩，建议星级没有样本，没有官方说明。
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    await enterRoamFromMainMenu(page)
    await openTuning()
    await expect(page.getByTestId('roam-stars-locked')).toContainText(zhRoam['roam.stage.auto_stars_no_sample'])
    await expect(page.getByTestId('roam-official-note')).toHaveCount(0)
    expect(bestCalls).toEqual([])

    // 登录（往账号库写一份会话，同 `osuAccount.ts` 的存储形状），刷新后再进漫游台。
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('osu-web-account', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('auth')) req.result.createObjectStore('auth')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const put = (key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction('auth', 'readwrite')
          tx.objectStore('auth').put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      await put('token', { accessToken: 'acc-e2e', refreshToken: 'ref-e2e', expiresAt: Date.now() + 86_400_000 })
      await put('me', { user: { id: 7, username: 'StubPlayer', avatarUrl: null, globalRank: 1234, isSupporter: false }, fetchedAt: Date.now() })
      db.close()
    })
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')
    await enterRoamFromMainMenu(page)
    await openTuning()
    // 官方 10 条（6.0 … 6.9）按星级均匀抽 5 条：6.0 / 6.2 / 6.5 / 6.7 / 6.9，62 分位 6.596，区间 ±0.45（`officialSamples.test.mts` 同一组手算）。
    await expect(page.getByTestId('roam-stars-locked')).toContainText('★ 6.15 — 7.05')
    await expect(page.getByTestId('roam-official-note')).toHaveText(zhRoam['roam.stage.official_note'].replace('{count}', '5'))
    expect(bestCalls).toEqual(['/api/osu/v2/users/7/scores/best?mode=osu&limit=100'])
    expect(errors).toEqual([])
  })
})

// ---- #199：登录在居中的弹窗里进行，主窗口不跳走。协议与单测见 `src/online/oauthPopup.ts`；这里用真浏览器验：开窗、回传（opener 与 COOP 切断后的频道两条路）、校验、取消、关窗、被拦截。----

test.describe('#199 osu! 登录弹窗（路由桩）', () => {
  /**
   * 弹窗回到站点根、带上授权结果（中转的 callback 302 回来的样子）。必须由弹窗自己发起导航：`popup.goto` 是浏览器侧发起的跨站导航，
   * Chromium 会换浏览上下文组、把 `window.opener` 切断，那就测不到「没有 COOP 时 opener 还在」这条路了。
   */
  async function popupReturns(page: Page, popup: Page, query: string): Promise<void> {
    const target = `${new URL(page.url()).origin}/#${query}`
    await popup.evaluate((url) => location.assign(url), target)
  }

  async function prepare(page: Page, opts: { coop?: boolean } = {}): Promise<{ log: RelayLogEntry[]; errors: string[] }> {
    const errors = collectPageErrors(page)
    const log = await installEnabledRelay(page)
    // 弹窗是另一个 Page：授权页的桩挂在 context 上，弹窗才拦得到。
    await page.context().route('https://osu.ppy.sh/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>authorize stub</title>', headers: opts.coop ? { 'Cross-Origin-Opener-Policy': 'same-origin' } : {} }),
    )
    // 记下回调页加载时 `window.opener` 是不是空的（COOP 切断之后应当是空的）。
    await page.context().addInitScript(() => {
      if (location.hash.includes('osu_state=')) localStorage.setItem('oauth-popup-opener-null', String(window.opener === null))
    })
    await gotoMainMenuInitial(page)
    await page.evaluate(() => {
      ;(window as unknown as { __oauthMainAlive: string }).__oauthMainAlive = 'alive'
    })
    await revealToolbar(page)
    await page.getByTestId('toolbar-user').click()
    await expect(page.getByTestId('login-overlay')).toHaveAttribute('data-open', 'true')
    return { log, errors }
  }

  async function clickSignIn(page: Page): Promise<{ popup: Page; state: string }> {
    const opened = page.waitForEvent('popup')
    await page.getByTestId('login-sign-in').click()
    const popup = await opened
    await popup.waitForURL(/osu\.ppy\.sh\/oauth\/authorize/)
    return { popup, state: new URL(popup.url()).searchParams.get('state') ?? '' }
  }

  /** 主窗口没有被导航走：页面里放的标记还在，地址没变。 */
  async function expectMainUntouched(page: Page): Promise<void> {
    expect(await page.evaluate(() => (window as unknown as { __oauthMainAlive?: string }).__oauthMainAlive)).toBe('alive')
    expect(new URL(page.url()).pathname).toBe('/')
    expect(new URL(page.url()).hash).toBe('')
  }

  for (const coop of [false, true]) {
    test(`授权成功（${coop ? '授权站点带 COOP，opener 被切断，走 BroadcastChannel' : '走 opener.postMessage'}）：弹窗自己关掉，主窗口不跳走、换令牌、显示用户`, async ({ page }) => {
      const { log, errors } = await prepare(page, { coop })
      const { popup, state } = await clickSignIn(page)
      expect(state).toMatch(/^[0-9a-f]{64}$/)
      await expectMainUntouched(page)
      expect(log.filter((e) => e.path === '/api/osu/token')).toEqual([])

      const closed = popup.waitForEvent('close')
      await popupReturns(page, popup, `osu_code=code-1&osu_state=${state}`)
      await closed
      const userButton = page.getByTestId('toolbar-user')
      await expect(userButton).toHaveAttribute('data-phase', 'signedIn')
      await expect(page.getByTestId('toolbar-username')).toHaveText('StubPlayer')
      expect(log.filter((e) => e.path === '/api/osu/token').map((e) => e.body)).toEqual([{ code: 'code-1' }])
      expect(log.filter((e) => e.path === '/api/osu/v2/me').length).toBe(1)
      await expectMainUntouched(page)
      expect(await page.evaluate(() => localStorage.getItem('oauth-popup-opener-null')), coop ? 'COOP 之后回调页的 opener 为空' : '回调页还有 opener').toBe(String(coop))
      expect(await page.evaluate(() => sessionStorage.getItem('osu-oauth-state')), 'state 用一次即删').toBeNull()
      expect(errors).toEqual([])
    })
  }

  test('授权站点回 osu_error（玩家点了取消）：主窗口提示已取消（不是错误样式），保持未登录，不换令牌，弹窗关掉', async ({ page }) => {
    const { log } = await prepare(page)
    const { popup, state } = await clickSignIn(page)
    const closed = popup.waitForEvent('close')
    await popupReturns(page, popup, `osu_error=access_denied&osu_state=${state}`)
    await closed
    const note = page.locator('[data-testid="notification-item"][data-kind="info"]').filter({ hasText: zhAccount['account.notice.denied'] })
    await expect(note).toHaveCount(1)
    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toHaveCount(0)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    expect(log.filter((e) => e.path === '/api/osu/token')).toEqual([])
    await expectMainUntouched(page)
  })

  test('玩家直接关掉弹窗：主窗口没有卡在登录中，登录按钮还能再点，再点开新弹窗', async ({ page }) => {
    await prepare(page)
    const first = await clickSignIn(page)
    await first.popup.close()
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    await expect(page.getByTestId('login-connecting')).toHaveCount(0)
    await expectMainUntouched(page)
    const second = await clickSignIn(page)
    expect(second.state).toMatch(/^[0-9a-f]{64}$/)
    expect(second.state).not.toBe(first.state)
  })

  test('弹窗还开着时再点登录：只把它提到前台，不开第二个窗口', async ({ page }) => {
    await prepare(page)
    const { popup } = await clickSignIn(page)
    let extra = 0
    page.context().on('page', () => extra++)
    await page.getByTestId('login-sign-in').click()
    await page.waitForTimeout(300)
    expect(extra).toBe(0)
    expect(popup.isClosed()).toBe(false)
  })

  test('state 对不上的回传一律丢弃：不换令牌、不提示、不消耗正在等的 state；之后正确的那条照常完成', async ({ page }) => {
    const { log } = await prepare(page)
    const { popup, state } = await clickSignIn(page)
    // 同源的页面可以往频道、往自己的窗口发任意消息：这里发两条 state 不对的，一条格式不对的。
    await page.evaluate(() => {
      const forged = { type: 'osu-oauth-result', fragment: { code: 'evil', state: 'not-the-one', error: null } }
      new BroadcastChannel('osu-oauth-relay').postMessage(forged)
      window.postMessage(forged, '*')
      window.postMessage({ type: 'osu-oauth-result', fragment: { code: 1 } }, '*')
    })
    await page.waitForTimeout(400)
    expect(log.filter((e) => e.path === '/api/osu/token')).toEqual([])
    await expect(page.getByTestId('notification-item')).toHaveCount(0)
    expect(await page.evaluate(() => sessionStorage.getItem('osu-oauth-state'))).toBe(state)
    const closed = popup.waitForEvent('close')
    await popupReturns(page, popup, `osu_code=code-ok&osu_state=${state}`)
    await closed
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')
    expect(log.filter((e) => e.path === '/api/osu/token').map((e) => e.body)).toEqual([{ code: 'code-ok' }])
  })

  test('弹窗被浏览器拦截（window.open 返回 null）：退回整页跳转到授权页', async ({ page }) => {
    await page.context().addInitScript(() => {
      window.open = () => null
    })
    await installEnabledRelay(page)
    let authorize: URL | null = null
    await page.route('https://osu.ppy.sh/**', (route) => {
      authorize = new URL(route.request().url())
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>authorize stub</title>' })
    })
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await page.getByTestId('toolbar-user').click()
    await page.getByTestId('login-sign-in').click()
    await expect.poll(() => (authorize as URL | null)?.pathname ?? '').toBe('/oauth/authorize')
    expect(page.context().pages().length).toBe(1)
  })
})
