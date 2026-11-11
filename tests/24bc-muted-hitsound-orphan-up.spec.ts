// 24b 收尾票（票面 `.scratch/rebuild/issues/24b-challenge-mods-take-effect.md` 末尾「追加（2026-09-14
// leader 收尾）」一节）欠账 1、2 的端到端证明：
//   1. MU 的打击音压低总线（`#hitSoundDimGain`）与节拍器（`#metronomeGain`/`playMetronomeClick`）
//      从真实入口（选歌页勾 MU → 开始 → 真实点击）观测——此前 `tests/24b-challenge-mods.spec.ts`
//      只验过音乐轨（`__owGameplayClockVolume`），打击音/节拍器一次都没被真实入口下观测过。
//   2. 「孤儿 up 不被吞」——osu! SG 场景：按住 Z（leftButton，放行，光标区间打开），Z 仍按着时点 X
//      （rightButton，SG 门拦下第二个不同动作，`applyInput` 从未被调用，光标区间不受影响），
//      松开 X（`activeClickActions` 仍有 leftButton，`InputCapture` 不发 `'up'`），最后松开 Z——
//      `InputCapture` 这才发一次不带 actionId 的 `'up'`，必须正常到达 `ruleset.applyInput()` 并
//      闭合 Z 那次按下开的区间。若重新加回「吞掉这次 up」的旧逻辑，区间永不闭合、
//      `__owOsuCursorIsDownAt()` 会在松开 Z 之后仍然读到 true——这条会变红。
//
// 每条用例在对应接线点被拔掉时必须变红——具体拔线点见报告。
//
// 24bc 修复轮追加（核实方 m1/m2）：
//   - m1：节拍器总线增益此前从未按官方公式（`metronomeVolume = dimFactor = combo/muteComboCount`）
//     断言过——只断言过「响没响」（`__owMetronomeClickCount`），拔掉 `setMetronomeGainCurve` 调用
//     不会让任何用例变红。现在两条用例都追加读 `__owMetronomeGainTarget` 并核对公式绝对值。
//   - m2：`getHitSoundDimGainTarget`/`getMetronomeGainTarget` 只证明"算对了目标值"，不证明声音
//     真的接上了对应总线——把 `SamplePlayer.ts` 里 `panner.connect(this.#getHitSoundDimGain())`/
//     `gain.connect(this.#getMetronomeGain())` 换成直连 `effectGain`（绕开总线）不会让上面两条
//     断言变红。新增 `__owHitSoundBusConnectCount`/`__owMetronomeBusConnectCount`（读
//     `SamplePlayer.#connectHitSoundDimBus`/`#connectMetronomeBus` 这两个唯一连接入口的累计调用
//     次数）弥补这个空隙。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame, waitUntilTrackTime as waitUntilTrackTimeReal } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs = 8000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** 与 `24b-challenge-mods.spec.ts` 的 `buildOsu` 同形状，额外带一段 `[TimingPoints]`——那份
 *  夹具没有写任何 timing point（`timingPointAt` 落到默认值），节拍器需要一个已知的 `beatLength`
 *  才能把「几秒内应该响几次」算成一个可断言的下界。`0,40,4,2,0,100,1,0`：起点 0ms、
 *  beatLength=40ms、meter=4、sampleSet=soft(2)、sampleIndex=0、volume=100、
 *  uninherited=1（未继承/正拍点）、effects=0。
 *
 *  02b 号票修复轮：beatLength 从最初的 500ms（120 BPM）先改成 200ms（300 BPM），修复轮 1
 *  服务器 6 路混合并发下仍然复现出「15s 轮询窗口内一拍都没响，钩子本身健在（不是组件提前卸载，
 *  是 `Received: 0`）」——`src/mods/metronome.ts` 的 `advanceMetronome` 只在"这一帧"落在拍点
 *  16ms 容差窗口内才触发（逐字对应官方 `BeatSyncedContainer`），200ms 周期下容差窗口占空比只有
 *  16/200=8%；持续低帧率（GPU 争用不是一次性的启动毛刺，而是全程偏低）下，若渲染帧恰好落在某个
 *  与拍点相位错开的准周期上，这 8% 的窗口可能连续 15 秒一次都不命中。改成 40ms（16/40=40% 占空
 *  比）——不是放松"至少响过一拍"这条断言本身，是把拍点密度调到任何一帧只要落进容差窗口附近就
 *  大概率命中，即使在持续偏低的真实帧率下也是如此；纯测试夹具的合成节拍，不代表任何真实谱面
 *  BPM，与"至少响过一拍"这条语义无关。
 *
 *  收尾轮第三次接手（02b-c2，2026-09-23）实验复核：独立核实方 rv1 §3.3 指出「40ms 只是把偶发压成
 *  更罕见的偶发（概率按摩），不是结构性修复」——为了回应这条质疑，把 beatLength 撤回到 500ms 跑了
 *  3 批 5-槽异构混合并发，其中 1 批 1/5 槽出现真红（`tests/24bc-muted-hitsound-orphan-up.spec.ts:253`
 *  `expect(finalClickCount).toBeGreaterThan(clickCountBeforeAnyHit)`，`Expected > 1, Received 1`）。
 *  当时把这条红归因成"500ms 周期下拍点密度太低，局内剩余时间没能再响一拍"——**这个归因是错的**，
 *  被终态核实（opus，v-02bf）推翻：核实方打开同一条红的 trace 发现 8 次 `waitUntilTrackTime` 的
 *  超调全部在 17.3–19.9ms（帧节奏正常），随后在未改动的钉住树上实测
 *  `AudioContext.currentTime` 以约 20.32ms 为一步量化（p50），而 `MISTIMED_ALLOWANCE_MS` 只有
 *  16ms——拍点之后第一个观测值往往已经超过 16ms 容差，这一拍就被判成"错时"丢掉，漏不漏由量化网格
 *  相对拍点的相位决定，与帧率是否正常无关。beatLength=500 时 8 局实测「响了几拍/总拍数」：
 *  11/11、11/11、11/11、8/11、6/11、11/11、11/11、3/11——这条用例在 500ms 下一共只跑了 12 次
 *  （不是 3 批 492 次的分母），红了 1 次，约 8%（上一版"约 0.2%"的分母混进了同批次里无关的用例，
 *  是错的）。
 *
 *  **这是一个嫌疑产品缺陷，不是测试夹具的问题**：官方时钟是插值的（`InterpolatingFramedClock`
 *  一类），更新频率高，16ms 门槛在那里基本不会生效；本仓时钟直接用 `AudioContext.currentTime`
 *  外推，量化粒度本身接近容差窗口大小，"逐字对应官方 `BeatSyncedContainer`/
 *  `MISTIMED_ALLOWANCE_MS`" 只是**常量**一致，行为并不对等。已请 leader 另开 **24d 号票**承接
 *  「MU 节拍器在 60Hz 加量化时钟下按谱面 BPM 相位不规律漏拍」这条嫌疑缺陷的确认与修复。
 *
 *  本票处理（不越权去修 24d 范围内的产品缺陷）：**保留 beatLength=40ms**，但把这条用例的验收范围
 *  说实话——**它只验证节拍器接线本身**（MU 开启后真实入口下确实会响、确实走 `#metronomeGain`
 *  总线），**不覆盖、也不能覆盖逐拍精度**（是否每一拍都不漏，取决于上面那个时钟量化缺陷，
 *  不取决于这条用例的夹具密度）。40ms 只是把"接线用例本身因为漏拍撞见 0 次点击而假红"这个概率
 *  压到实践中可接受的量级，不是把漏拍消灭掉——`toBeGreaterThan(0)`/
 *  `toBeGreaterThan(clickCountBeforeAnyHit)` 两条阈值原样保留，没有放松，但断言语义本身
 *  （"给够时间就至少响一拍/会继续响"）与"逐拍精确"这两件事被原来的注释混在一起说了，这里拆开。
 *
 *  **24d 号票修复轮 2 收尾（2026-09-24）：撤回，改回 beatLength=500**。上面这段历史里"嫌疑产品
 *  缺陷"已经由 24d 号票修复轮 1+2 修掉，根因不是"量化步长天生比容差窗口粗"（那个事实仍然成立），
 *  是"节拍器原来只有反应式命中一条路径，命中窗口全靠某一帧恰好落进 16ms 容差"——24d 修复轮 1 把
 *  调度改成前瞻式（`advanceMetronome` 提前一整个"最近帧步长×2"的窗口就把这一拍的精确谱面时刻
 *  交给 `AudioClock.contextTimeAtTrackTime()` 换算、再用 `AudioBufferSourceNode.start(when)`
 *  精确排定），不再要求"恰好有一帧落进 16ms 窗口"——量化步长粗糙与否已经不影响漏拍与否。修复轮 2
 *  在此基础上补了两处会让"排定了但没真响"的残留 bug（decode 飞行期间的双重播放竞态、
 *  `#pendingScheduledMetronomeSource` 记账），并在自己的
 *  `tests/24d-clock-interpolation.spec.ts` 里用 beatLength=500 的夹具实测"两个真实观测点之间
 *  跨越的拍点必须逐一响过（绝对计数）"通过（`0,500,...`，`36/36` 精确命中，不是"大概率命中"）——
 *  与本票"只验证接线，不验证逐拍精度"的范围声明不同，24d 那条用例就是专门验证逐拍精度的，且已经
 *  通过。本票不需要再借 40ms 压概率——改回 500ms 让这条用例读起来更接近真实谱面 BPM（120），
 *  且不再需要"这只是接线用例、不是精度用例"这条特别说明（虽然本票范围声明本身仍然成立，只是不再
 *  需要靠夹具密度掩盖任何东西）。若这里将来又开始出现偶发红，那是 24d 修复轮 2 之后的新回归，不是
 *  这段历史里记录的旧缺陷复发——不要凭直觉把 beatLength 改回小值掩盖，先去查 24d 范围的代码。 */
function buildOsu(title: string, setId: number, circles: CircleFixture[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,2,0,100,1,0

[Metadata]
Title:24bc 号票 ${title}
TitleUnicode:24bc 号票 ${title}
Artist:24bc-agent
ArtistUnicode:24bc-agent
Creator:24bc-agent
Version:${title}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

// 修复轮 2（核实方推翻「地基级不成立」）：本地重复定义的 `waitUntilTrackTime` 已删除——本文件下面
// 「孤儿 up」用例只读取判定状态机的纯函数（光标按下状态），已换成 `seekToTrackTime()`；「节拍器真的
// 响过」用例的点击循环仍然必须依赖真实经过的时间（节拍器由渲染主循环随真实时间持续触发，
// `seekToTrackTime()` 不驱动它，见 `gameplayReady.ts` 头注释），改用 `tests/helpers/gameplayReady.ts`
// 收口的 `waitUntilTrackTime`（这里重命名导入为 `waitUntilTrackTimeReal` 避免和本文件其余全部改用
// seek 的调用点混淆）——它会返回实际 resolve 时的谱面时间，供下面的 overshoot 守卫使用。

async function stageOrigin(page: import('@playwright/test').Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

async function clickAt(page: import('@playwright/test').Page, clientX: number, clientY: number, button: 0 | 2): Promise<void> {
  await page.evaluate(
    ({ clientX, clientY, button }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button, bubbles: true, cancelable: true }
      const buttons = button === 0 ? 1 : 2
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    },
    { clientX, clientY, button },
  )
}

// -------------------------------------------------------------------------------------------
// MU：打击音总线 + 节拍器，从真实入口观测。拔掉 `Gameplay.svelte:713`（打击音 dim curve 调用）
// 后 `__owHitSoundDimGainTarget()` 会恒为 1、不随连击变化；拔掉 `:1091`（`advanceMutedMetronome`
// 调用）后 `__owMetronomeClickCount()` 恒为 0——两条各自必须红。（24bc 修复轮 2：行号随本轮插行
// 再次过时，已订正；改动接线文件时请回来复核这两个行号。）
// -------------------------------------------------------------------------------------------
test('osu MU: 打击音总线增益随连击变化（真实点击），节拍器真的响过（真实入口）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 修复轮 1（核实方证伪：服务器 6 路混合并发下两次复现，`window.__owMetronomeClickCount is
  // not a function`）：原来 8 个圆圈从 1000ms 起、间隔 800ms，整局最晚 6600ms 判完——全量连跑下
  // GPU 争用可能让「`clock.play()` 之后到第一次真正渲染」之间有一段长空档（同 32b/24b 那两条的
  // 根因），音频时钟不受影响持续前进；一旦这第一帧真正跑起来，`OsuRuleset.advance()` 在一次调用
  // 里就能把所有尚未判定的圆圈一次性判成 miss（逐物件检查 `canBeHit`，不是分步追赶），
  // 8 个圆圈全部落空、`ruleset.isComplete()` 立即为真，游玩在我们的节拍器 `expect.poll` 还没来得
  // 及观测到任何一次点击之前就已经进了结算页（`Gameplay.svelte` 卸载会 `delete
  // window.__owMetronomeClickCount`，实测复现的两次错误现场 error-context 都显示「结算」页、
  // 8/8 全 miss）。这与本文件「孤儿 up」用例（下方）此前就用「把第二个物件放到 32s 开外」避开的
  // 是同一个坑。
  //
  // leader 收尾轮（02b，2026-09-23）：当时的修法是把圆圈时间/音轨时长整体推大来压低撞见「起步到
  // 第一帧真正渲染」空档的概率——票面红线点名这是「压成更罕见，不是关掉」。本轮已经把
  // `waitForNextRenderFrame()` 并入 `waitForGameplayPlaying()`（见 `gameplayReady.ts` 头注释），
  // 让这段空档结构性关闭（`waitForGameplayPlaying()` resolve 时渲染主循环必然已经跑过至少一帧），
  // 因此这里的夹具余量撤回原值——8 个圆圈重新从 1000ms 起、间隔 800ms（末尾圆圈 6600ms），
  // `test.setTimeout(60000)` 一并去掉（回到 `playwright.config.ts` 默认 30s）。异构并发验证：
  // 见 `.tmp/fix3-02b-runs/step2-*.log`。
  const circleCount = 8
  const circles: CircleFixture[] = Array.from({ length: circleCount }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 1000 + i * 800,
  }))
  const osz = buildOsz(buildOsu('MU2', 824101, circles), 'mu2.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'mu2.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。必须在任何读
  // __owCurrentTrackTimeMs()/节拍器计数之前，确认时钟真的已经起步。
  await waitForGameplayPlaying(page)

  // 节拍器：beatLength=40ms（02b 号票修复轮 1 为容差窗口占空比调密，见 `buildOsu` 头注释），
  // 从第一个物件之前一小节开始响（`metronome.ts` 头注释"play metronome from one measure
  // before the first object"）。
  //
  // 02b 号票修复轮：原断言是「等到谱面时间到 circles[2].timeMs 那一刻，读一次计数」——这是个
  // 单点快照,本质上依赖"在这段谱面时间内至少有一次 rAF 回调恰好落在某个拍点 16ms 容差窗口内"。
  // `advanceMetronome`（`src/mods/metronome.ts`）只检查"当前这一帧"是否贴着拍点边界,不检测
  // "两帧之间是否跨过了一个拍点"（逐字对应官方 `BeatSyncedContainer`/`AllowMistimedEventFiring
  // =false`，不是移植缺陷）——真实全量连跑抢 CPU 时,rAF 可能只稀疏地跳几次,即使拍点已经调密
  // （200ms），只要某一次"追赶"跨度足够大、恰好没有任何一帧落进任何一个 16ms 窗口，单点快照就会
  // 读到 0。这已经在服务器上用 4 路真实并发复现过两次（`.tmp/02b-report.md`「复现」一节）——
  // 单纯调密拍点（500ms→200ms）不足以杜绝，因为问题不是"拍点太疏"，是"快照只采样一次"。
  // 改成 `expect.poll`：不再绑定某个固定的谱面时间,只要求"给够合理的真实时间,节拍器最终至少
  // 响过一拍"——阈值仍是精确的 `toBeGreaterThan(0)`,不放松;真正改变的是采样方式（一次性读值 →
  // 持续轮询直到为真或超时），这是让一个本质上"最终会为真"的异步信号变得可断言的标准模式，
  // 不是给一个真正会挂住的操作续命。
  // 修复轮 1：防御性加固（leader 终态修复轮更正：上一句原来写「圆圈已经推到 17s 开外」——陈旧，
  // 夹具余量已撤回原值，8 个圆圈实际从 1000ms 起、间隔 800ms，末尾圆圈在 6600ms，不是 17s；这条
  // 防御本身与具体数字无关，`expect.poll` 15s 超时窗口内组件正常不会提前卸载）——万一某次真的
  // 撞上更极端的空档、组件提前卸载，这里显式探测
  // `typeof ... === 'function'` 并退回 -1，让失败落在「toBeGreaterThan(0)」这条断言本身、报出
  // 清晰的诊断信息，而不是被 `TypeError: ... is not a function` 直接炸穿 `expect.poll`。
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const fn = (window as unknown as { __owMetronomeClickCount?: () => number }).__owMetronomeClickCount
          return typeof fn === 'function' ? fn() : -1
        }),
      {
        timeout: 15000,
        message: '节拍器开启（MU 默认 enableMetronome=true），给足合理真实时间后应该至少响过一拍（-1 表示钩子已经消失，游玩可能已提前结束）',
      },
    )
    .toBeGreaterThan(0)
  // 02b 号票：click 与 busConnect 两个计数必须在**同一次** page.evaluate 里原子读出——分两次
  // `await page.evaluate(...)` 各读一个,中间隔着一次 Node<->浏览器往返,渲染主循环完全可能在
  // 这个间隙里再推进一帧、把节拍器计数往前推一格,两次读到的就不是同一时刻的快照,会各差 1
  // （已在服务器 4 路真实并发下复现：busConnectCount 比 clickCount 多 1，见 `.tmp/02b-report.md`
  // 「复现」一节）。合并成一次 evaluate 读一个对象，两个字段天然出自同一个 JS 事件循环 tick。
  const { click: clickCountBeforeAnyHit, busConnect: busConnectBeforeAnyHit } = await page.evaluate(() => ({
    click: (window as unknown as { __owMetronomeClickCount: () => number }).__owMetronomeClickCount(),
    busConnect: (window as unknown as { __owMetronomeBusConnectCount: () => number }).__owMetronomeBusConnectCount(),
  }))
  // 24bc 修复轮（核实方 m2）：单纯读 `getMetronomeClickCount()` 只证明"确实调用过 playMetronomeClick"，
  // 不证明这一路声音真的接上了节拍器总线（`#metronomeGain`）——如果把
  // `gain.connect(this.#getMetronomeGain())` 换成直连 `effectGain`（绕开总线），点击计数照样增长，
  // 而这个钩子读的是真正调用过总线连接入口（`#connectMetronomeBus`，唯一入口）的次数，两者必须
  // 同步增长。
  expect(busConnectBeforeAnyHit, `节拍器总线连接次数应该与点击计数一致（真实接进了 #metronomeGain），实际=${busConnectBeforeAnyHit}，点击计数=${clickCountBeforeAnyHit}`).toBe(clickCountBeforeAnyHit)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 修复轮 2（核实方 R2-m1 同形复现：39b:576 overshoot 打空整个 beatmap）：这个循环仍然必须靠
  // `waitUntilTrackTimeReal`（真实播放，见文件头注释——不能换成 seek，节拍器/打击音总线连接次数
  // 是靠真实声音路径产生的），overshoot 守卫——resolve 时实际谱面时间如果已经甩开目标物件的名义
  // 时刻太多，这个物件的判定窗口早已经关闭，此刻点击只会打在一个已经和这个物件无关的时空点上——
  // 跳过它，继续下一个，而不是无条件地在一个建立在错误时间假设上的位置发一次没有意义的点击。
  // 8 个物件只需要至少 1 个被真正点中就能让 `hitSoundBusConnectCount > 0` 成立，不要求全部命中。
  // leader 终态修复轮（02b-c2，2026-09-23）更正：上一句原来写「超过半个物件间距 1000ms，物件间距
  // 2000ms」——物件间距实际是 800ms（`circles` 用 `timeMs: 1000 + i * 800` 生成，见上方夹具构造
  // 处），阈值取 1000ms 不是"半个间距"，是独立选的一个绝对容差（略大于一个间距，给判定窗口关闭
  // 之后仍有机会命中下一个物件留余量），不是按间距推导出来的比例值，这里改成实话。
  const OVERSHOOT_SKIP_THRESHOLD_MS = 1000
  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs > OVERSHOOT_SKIP_THRESHOLD_MS) continue
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  // 🔴 不能等结算页出现再读：`Gameplay.svelte` 卸载时会 `delete window.__owMetronomeClickCount`
  // （同 `__owGameplayClockVolume` 先例，见该文件卸载回调）——最后一次点击之后、结算页出现之前
  // 立刻原子读一次，这是这个钩子仍然可信的最后时间点。02b 号票：这里原来的注释就说"原子读"，
  // 但实现是两次分开的 `await page.evaluate(...)`——并不原子，中间那次 Node<->浏览器往返足够让
  // 渲染主循环再推进一帧、把两个计数中的一个先往前推，服务器 4 路真实并发下已经复现过一次
  // （busConnectCount=33、clickCount=32）。同上，合并成一次 evaluate。
  const { click: finalClickCount, busConnect: finalBusConnectCount } = await page.evaluate(() => ({
    click: (window as unknown as { __owMetronomeClickCount: () => number }).__owMetronomeClickCount(),
    busConnect: (window as unknown as { __owMetronomeBusConnectCount: () => number }).__owMetronomeBusConnectCount(),
  }))
  expect(finalClickCount, '整局打完节拍器计数应该继续增长（不止是第一次读数那一刻）').toBeGreaterThan(clickCountBeforeAnyHit)
  expect(finalBusConnectCount, `节拍器总线连接次数应该继续与点击计数同步，实际=${finalBusConnectCount}，点击计数=${finalClickCount}`).toBe(finalClickCount)

  // 打击音总线路由：整局至少响过一次打击音（8 个圆圈里至少 1 个被真正点中——修复轮 2 加了
  // overshoot 守卫，不再要求全部命中，见上方循环头注释），真正接进 `#hitSoundDimGain` 的
  // 次数应该 > 0——同一理由：绕开总线直连 `effectGain` 不会被 `getHitSoundDimGainTarget()` 那条
  // 断言发现，只有这个连接计数会。
  const hitSoundBusConnectCount = await page.evaluate(() => (window as unknown as { __owHitSoundBusConnectCount: () => number }).__owHitSoundBusConnectCount())
  expect(hitSoundBusConnectCount, `打击音总线连接次数应该 > 0（整局打过 ${circleCount} 个圆圈），实际=${hitSoundBusConnectCount}`).toBeGreaterThan(0)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  expect(errors, `MU 打击音/节拍器用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu MU: 连击上升后打击音总线增益读数等于官方公式绝对值 1 - combo/100（AffectsHitSounds 默认开）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 修复轮 1：与上面「节拍器真的响过」用例同一份根因分析（`OsuRuleset.advance()` 一次调用就能把
  // 全部未判定圆圈判成 miss，不是分步追赶）——本用例的 `initialDim`/`initialMetronome` 读的是瞬时
  // 增益值不需要真实经过的时间，但当时 `waitForGameplayPlaying()` resolve 与下面第一次
  // `seekToTrackTime()` 之间仍有一段无法消除的真实间隙（渲染主循环的第一帧可能在这段间隙里才跑）。
  //
  // leader 收尾轮（02b，2026-09-23）：这段间隙已经被 `waitForGameplayPlaying()` 并入
  // `waitForNextRenderFrame()` 结构性关闭（理由同上一条用例头注释），圆圈时间/音轨时长撤回原值——
  // 10 个圆圈重新从 500ms 起、间隔 800ms。异构并发验证：见 `.tmp/fix3-02b-runs/step2-*.log`。
  const circleCount = 10
  const circles: CircleFixture[] = Array.from({ length: circleCount }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 800,
  }))
  const osz = buildOsz(buildOsu('MU3', 824102, circles), 'mu3.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'mu3.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。必须在任何读
  // __owCurrentTrackTimeMs()/节拍器计数之前，确认时钟真的已经起步。
  await waitForGameplayPlaying(page)

  const readDim = () => page.evaluate(() => (window as unknown as { __owHitSoundDimGainTarget: () => number }).__owHitSoundDimGainTarget())
  // 24bc 修复轮（核实方 m1）：此前只断言了打击音总线（`mainVolumeAdjust`），节拍器总线
  // （`metronomeVolumeAdjust`）从未在真实入口下被断言随连击变化过——拔掉
  // `Gameplay.svelte` 的 `setMetronomeGainCurve` 调用不会让任何既有用例变红。
  // `computeMutedVolumes`：`metronomeVolume = dimFactor`，默认（非反转）模式下
  // `dimFactor = combo / muteComboCount`——与打击音总线的 `1 - dimFactor` 互补。
  const readMetronome = () => page.evaluate(() => (window as unknown as { __owMetronomeGainTarget: () => number }).__owMetronomeGainTarget())

  const initialDim = await readDim()
  expect(initialDim, `combo=0 时打击音总线增益应为 1，实际=${initialDim}`).toBeCloseTo(1, 5)
  const initialMetronome = await readMetronome()
  expect(initialMetronome, `combo=0 时节拍器总线增益应为 0（dimFactor=0/muteComboCount=0），实际=${initialMetronome}`).toBeCloseTo(0, 5)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 修复轮 1：`afterDim`/`afterMetronome` 都是纯 combo 的函数（`computeMutedVolumes`），不需要
  // 真实经过的时间——与 24b 号票「MU 连击驱动音量」同一个修法，用 `seekToTrackTime` 替代
  // `waitUntilTrackTime`，见 `gameplayReady.ts` 头注释。
  for (const c of circles) {
    await seekToTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  // leader 收尾轮（02b，2026-09-23，任务 A）：与 24b-challenge-mods.spec.ts「MU：音乐增益」用例
  // 同一根因——`combo` 由最后一次点击同步写进 DOM，但 `afterDim`/`afterMetronome` 依赖的
  // `applyMutedVolumesForCombo()` 只在 `Gameplay.svelte:1306` 帧循环里被调用，最后一次点击与下面
  // 原子读之间若一帧都没跑，读到的是上一格的旧增益。补一次 `waitForNextRenderFrame()`。
  await waitForNextRenderFrame(page)

  const { combo, afterDim, afterMetronome } = await page.evaluate(() => {
    const comboEl = document.querySelector('[data-testid="hud-combo"]') as HTMLElement
    const comboText = comboEl?.textContent ?? '0x'
    return {
      combo: Number(comboText.replace('x', '')),
      afterDim: (window as unknown as { __owHitSoundDimGainTarget: () => number }).__owHitSoundDimGainTarget(),
      afterMetronome: (window as unknown as { __owMetronomeGainTarget: () => number }).__owMetronomeGainTarget(),
    }
  })
  expect(combo, `前提不成立：${circleCount} 个圆圈打完之后 combo=${combo}，测不出 MU 的连击驱动`).toBeGreaterThanOrEqual(6)

  const expectedDim = 1 - combo / 100
  expect(afterDim, `连击=${combo} 时打击音总线增益应等于官方公式绝对值 1 - combo/100 = ${expectedDim}，实际=${afterDim}`).toBeCloseTo(expectedDim, 5)

  const expectedMetronome = Math.min(1, combo / 100)
  expect(afterMetronome, `连击=${combo} 时节拍器总线增益应等于官方公式绝对值 dimFactor = combo/100（夹紧到 1）= ${expectedMetronome}，实际=${afterMetronome}`).toBeCloseTo(expectedMetronome, 5)

  expect(errors, `MU 打击音增益用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 「孤儿 up 不被吞」：osu SG，见文件头注释的完整场景论证。
// -------------------------------------------------------------------------------------------
test('osu SG: 重叠按键——被门拦下的按下不需要，随后合并发出的 up 必须正常闭合光标按下区间（孤儿 up 不被吞）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 第二个物件故意放得很远（30s 开外）——只是为了让 `nonGameplayPeriods`/`isComplete()` 有意义地
  // 构造出来，不参与这条用例的任何点击。若两个物件都很近，物件 1 判完（无论命中与否）后
  // `ruleset.isComplete()` 可能在我们读完三次 `readCursorDown` 之前就变真，`Gameplay.svelte`
  // 卸载会 `delete window.__owOsuCursorIsDownAt`，把"钩子被卸载"误判成"断言变红"——这条与
  // 24b 修复轮踩过的 `__owMetronomeClickCount` 陷阱同一个坑，这里用"整局不会自然打完"从根上避开。
  const circles: CircleFixture[] = [
    { x: 256, y: 192, timeMs: 1000 },
    { x: 256, y: 192, timeMs: 32000 },
  ]
  const osz = buildOsz(buildOsu('SGOrphan', 824103, circles), 'sg-orphan.osu', 34000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'sg-orphan.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。必须在任何读
  // __owCurrentTrackTimeMs()/节拍器计数之前，确认时钟真的已经起步。
  await waitForGameplayPlaying(page)

  const readCursorDown = () => page.evaluate(() => (window as unknown as { __owOsuCursorIsDownAt: () => boolean }).__owOsuCursorIsDownAt())

  // 第一个物件的谱面时间——早已进入「游玩时段」（非游玩时段只覆盖第一个物件之前），SG 门此刻会
  // 真正生效。z=leftButton（`keybinds.ts OSU_DEFAULTS`）。修复轮 2：这条只读取光标按下状态（纯
  // 函数），换成 `seekToTrackTime()`（同步跳转，不再有 overshoot 风险）。
  await seekToTrackTime(page, circles[0]!.timeMs)

  await page.keyboard.down('z')
  await expect.poll(readCursorDown, { message: '按下 Z（leftButton，SG 首次按键必放行）之后光标应处于按下状态' }).toBe(true)

  // 24bc 修复轮（核实方 m6）：读一次门拦截计数作为前提——确保下面「X 拦下」这句描述不是靠
  // 「光标状态没变化」这个间接观察推断出来的。
  const readGateBlockedCount = () =>
    page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)
  const gateBlockedBeforeX = await readGateBlockedCount()

  // Z 仍按着时点 X（rightButton）——SG 门拦下（`lastAcceptedAction='primary'`，
  // `createSingleTapGate` 只放行同一个动作），`applyInput()` 从未被调用，光标区间不受影响。
  await page.keyboard.down('x')
  await page.keyboard.up('x')

  // 前提断言：X 这次按下确实被 SG 门拦下了（走到了 `Gameplay.svelte` 的早退分支），不是"因为
  // 别的原因光标状态碰巧没变"。若这条断言本身就假（门没拦），后面「光标仍应按下」的断言即使通过
  // 也不能说明什么。
  const gateBlockedAfterX = await readGateBlockedCount()
  expect(gateBlockedAfterX, `X（rightButton）应该被 SG 门拦下一次，拦截计数应该 +1；拦截前=${gateBlockedBeforeX}，拦截后=${gateBlockedAfterX}`).toBe(gateBlockedBeforeX + 1)

  // `InputCapture` 的 `activeClickActions` 此刻仍有 leftButton（z 还按着），不会发 'up'——
  // 光标应该仍然是按下状态。
  await expect.poll(readCursorDown, { message: 'X 拦下、松开之后，Z 仍按着，光标应该仍处于按下状态' }).toBe(true)

  // 松开 Z——`activeClickActions` 清空，`InputCapture` 这才发一次不带 actionId 的 'up'，
  // 必须正常到达 `ruleset.applyInput()` 并闭合区间。若重新加回"吞掉这次 up"的旧逻辑，
  // 这次 up 会被吞掉，光标会一直读到"按下"状态——这条断言会红。
  await page.keyboard.up('z')
  await expect.poll(readCursorDown, { message: '松开 Z 之后，孤儿 up（不带 actionId 的合并 up）必须正常闭合光标按下区间，光标应该回到未按下状态' }).toBe(false)

  expect(errors, `SG 孤儿 up 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
