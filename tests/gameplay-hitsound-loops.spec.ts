// 28b-fix 号（B 段）：`SamplePlayer.playLoop` 此前零调用——osu! 滑条滑行循环音
// （`DrawableSlider.Update()`/`HitObject.CreateSlidingSamples()`）与暂停/失败时循环音必须停
// （票面第 1 条）的端到端验收。新建独立 spec 文件，不改动既有 `tests/gameplay-hitsounds.spec.ts`
// （CLAUDE.md「既有 spec 文件不许改」）。
//
// 复用 `tests/gameplay-hitsounds.spec.ts` 头注释记录的三个坑（pointerdown/up 而非合成
// mousedown/up、不用真实 demo 谱面、rAF 轮询时基收口）——`OsuRuleset.sound.test.mts` 已经在单测
// 层面验证过 loop 事件本身的语义（active 跟随 tracking、sliderslide/sliderwhistle 采样派生、
// spinner 同理），这里只验证"事件真的驱动了 SamplePlayer 起播/停播一个真正的 AudioBufferSourceNode"
// 这条链路没有被剪断——与 `gameplay-hitsounds.spec.ts` 存在的理由完全一致
// （opus 核实："只读日志测不出转发是否真的接上"）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

type AudioSourceEvent = { duration: number; loop: boolean }

/** 同 `gameplay-hitsounds.spec.ts` 的 `installAudioSourceStartCapture`，额外 patch `.stop()`——
 *  验证"暂停时循环音真的被停掉"需要能看见 `stop()` 调用本身,只看"启动过"不够。 */
async function installAudioSourceCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const starts: AudioSourceEvent[] = []
    const stops: AudioSourceEvent[] = []
    ;(window as unknown as { __owAudioSourceStarts: AudioSourceEvent[] }).__owAudioSourceStarts = starts
    ;(window as unknown as { __owAudioSourceStops: AudioSourceEvent[] }).__owAudioSourceStops = stops
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    const originalStop = proto.stop
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (starts.length > 2000) starts.splice(0, starts.length - 2000)
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
    proto.stop = function patchedStop(this: AudioBufferSourceNode, ...args: unknown[]) {
      stops.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (stops.length > 2000) stops.splice(0, stops.length - 2000)
      return (originalStop as (...a: unknown[]) => void).apply(this, args)
    }
  })
}

async function readLoopStarts(page: Page): Promise<AudioSourceEvent[]> {
  return page.evaluate(() => ((window as unknown as { __owAudioSourceStarts?: AudioSourceEvent[] }).__owAudioSourceStarts ?? []).filter((s) => s.loop))
}

async function readLoopStops(page: Page): Promise<AudioSourceEvent[]> {
  return page.evaluate(() => ((window as unknown as { __owAudioSourceStops?: AudioSourceEvent[] }).__owAudioSourceStops ?? []).filter((s) => s.loop))
}

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

/** 一条居中、足够长（3 秒）的直线滑条——3 秒长是为了给"暂停时循环音必须停"这条用例留出充裕的
 *  操作窗口（点下去→等一小段确认已经在响→按 Escape 暂停→确认真的 stop() 过）。hitSound=0：
 *  只有 hitnormal,没有 hitwhistle 加成,循环音只有 sliderslide 一条,不引入 sliderwhistle 的
 *  额外变量。 */
const SLIDER_START_MS = 1000
const SLIDER_DURATION_MS = 3000
const AUDIO_DURATION_MS = 8000

function buildSliderOsz(): Buffer {
  // 256,192 → 256,32（竖直向上，几何长度 160px）。
  // 28cA2 号：opus 二次核实推翻了此前"跟随圈半径不够/往返延迟"的两版猜测——真正根因是这份
  // fixture 的 `pixelLength`（HitObjects 第 8 段，840 = 0.28×3000）与几何长度（160px）**不相等**，
  // `computeSliderGeometry`（`src/beatmap/sliderPath.ts`，逐字对应官方
  // `SliderPath.calculateLength` 的 `ExpectedDistance` 延伸规则）会把路径**沿同一方向延伸**到
  // 840px 长——真实滑条球在 3000ms 内跑到 (256, 192-840)=(256,-648)，远超画面；测试侧却一直按
  // "几何终点 256,32、匀速 160px/3000ms" 来算跟随位置，两者速度差 5.25 倍，几百毫秒内就能把
  // 光标甩出 87.5px 的跟随圈——这是测试夹具数值选错，不是产品 bug。
  // 修法：让 `pixelLength` 与几何长度相等（`SliderMultiplier:1.6` + `beatLength:3000` ⇒
  // velocity=100×1.6/3000≈0.05333px/ms，×3000ms=160px，与 `L|256:32` 的几何长度逐位相等），
  // 滑条球真实速度与测试侧算的完全一致，不再有虚构的位置漂移。
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:28b-fix Loop Hitsound Fixture
TitleUnicode:28b-fix Loop Hitsound Fixture
Artist:28b-fix
ArtistUnicode:28b-fix
Creator:28b-fix
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.6
SliderTickRate:1

[TimingPoints]
0,3000,4,1,0,50,1,0

[HitObjects]
256,192,${SLIDER_START_MS},2,0,L|256:32,1,160
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: AUDIO_DURATION_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  const files: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': audioBytes,
  }
  return Buffer.from(zipSync(files))
}

async function startFixture(page: Page): Promise<{ stageLeft: number; stageTop: number; transform: ReturnType<typeof createOsuPlayfieldTransform> }> {
  const errors = collectPageErrors(page)
  await installAudioSourceCapture(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-slider.osz',
    mimeType: 'application/octet-stream',
    buffer: buildSliderOsz(),
  })

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  expect(errors, `装配阶段有页面错误:\n${errors.join('\n')}`).toEqual([])
  return { stageLeft: stageBox.left, stageTop: stageBox.top, transform }
}

/** 在浏览器里用 rAF 轮询 `__owCurrentTrackTimeMs()` 等到目标谱面时间，再 dispatch 一个
 *  pointerdown/pointermove（同 `gameplay-hitsounds.spec.ts` 的时基收口写法）。
 *
 *  28cA2 号：云端真实浏览器实测——原来这里没有显式设置 `buttons`,`PointerEvent` 的 `buttons`
 *  缺省是 `0`。`src/engine/InputCapture.ts` 的 `onPointerMove` 直接读 `e.buttons`（不像
 *  `onPointerDown` 那样有 `e.button` 兜底）：`PointerButtonsTracker.update(0, ...)` 会把
 *  "当前已按下的位" 全部判定成"这一刻松开了"——第一次 `pointermove` 就会伪造出一次真实的
 *  `pointerup`（`releasedClickActions` 非空 ⇒ `emit('up',...)` ⇒ `cursor.recordUp()` 真的把
 *  按下区间关闭）。`gameplay-hitsounds.spec.ts` 没踩中是因为它只发 down+up、不发 drag 用的
 *  move；本文件的滑条跟踪/暂停/转盘三条用例全部依赖"按下之后持续移动仍然算按下"，这个缺省值
 *  从一开始就是错的——用 Node 探针实测过（`__owGameplayRuleset().spinnerStates[0]`）：加了
 *  `buttons` 之前,转盘 `currentRotationDeg` 全程恒为 0（`isDownAt` 在第一次 `pointermove` 之后
 *  永远为 false）;暂停用例的"跟丢"同理——不是跟随圈半径不够,是光标状态被这个缺省值提前清空。
 *  `pointerup` 保持 `0`（真实松开）,`pointerdown`/`pointermove` 传 `1`（左键掩码,与
 *  `buttonIndexToButtonsBit(0)` 一致）。 */
async function waitAndDispatchPointer(page: Page, targetMs: number, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number): Promise<void> {
  const buttons = type === 'pointerup' ? 0 : 1
  await page.evaluate(
    async ({ targetMs, type, clientX, clientY, buttons }) => {
      await new Promise<void>((resolve) => {
        function poll() {
          if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= targetMs) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      stageEl.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 0, buttons, bubbles: true, cancelable: true }))
    },
    { targetMs, type, clientX, clientY, buttons },
  )
}

/** 28cA2 号：`waitAndDispatchPointer`（逐步 Node↔浏览器往返）以及把整串移动收进同一次
 *  `evaluate` 的批量写法,在这套云端环境里都会偶发永久跟丢——Node 探针
 *  （`__owGameplayRuleset().sliderStates[0].tracking`）逐帧核实过：根因不是 Node↔浏览器往返
 *  次数（批到同一次 `evaluate` 之后完全没变），而是这台云端渲染机的真实帧间隔（实测约 20fps
 *  量级,个别帧会一次跳过约 70ms）与本文件原先的步进节奏（每步 50ms 目标间隔）足够接近,产生
 *  "节拍对齐"偏差：两种写法都是预先在 Node 侧按**目标时刻** `targetMs`（不是真正派发那一刻的
 *  **实际**时刻）算好光标位置——每次真正派发时,真实 `__owCurrentTrackTimeMs()` 已经因为帧跳变
 *  滑过 `targetMs` 一截,派发进去的样本因此相对滑条球真实位置"系统性落后",且这套环境的帧节奏
 *  不保证这个落后量每步都能被完全追平,足以在某一步之后超出 87.5px 跟随圈半径且再也回不去。
 *
 *  修法：不预先按"目标时刻"算位置,而是在**真正派发的那一刻**用浏览器自己当场读到的
 *  `__owCurrentTrackTimeMs()` 重新算一次进度——与 `advanceSlider`/`isTrackingAt` 用的是同一个
 *  时间源,不存在"目标 vs 实际"的落差,与真实帧率快慢无关（真实玩家的鼠标位置本来就是"当场在哪就
 *  是哪",不存在"为上一刻的目标位置"这种滞后写法）。这里把 `sliderBallCanvasPositionAt` 与
 *  `PlayfieldTransform.toCanvas` 的仿射系数（`origin`/`scale`，是它唯一的线性变换,见
 *  `src/engine/PlayfieldTransform.ts` 的 `createOsuPlayfieldTransform`）一起序列化传进浏览器,
 *  在浏览器里原地重算,不复用 Node 侧算好的静态坐标数组。 */
async function trackSliderBallLive(
  page: Page,
  params: { stageLeft: number; stageTop: number; origin: { x: number; y: number }; scale: number; startMs: number; durationMs: number; maxProgress: number; headOsu: { x: number; y: number }; tailOsu: { x: number; y: number } },
): Promise<void> {
  await page.evaluate(async (p) => {
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const toClient = (osuX: number, osuY: number) => ({ x: p.stageLeft + p.origin.x + osuX * p.scale, y: p.stageTop + p.origin.y + osuY * p.scale })
    const now = () => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()

    const head = toClient(p.headOsu.x, p.headOsu.y)
    await new Promise<void>((resolve) => {
      function poll() {
        if (now() >= p.startMs) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
    stageEl.dispatchEvent(new PointerEvent('pointerdown', { clientX: head.x, clientY: head.y, button: 0, buttons: 1, bubbles: true, cancelable: true }))

    const endMs = p.startMs + p.durationMs * p.maxProgress
    await new Promise<void>((resolve) => {
      function tick() {
        const t = now()
        if (t >= endMs) {
          resolve()
          return
        }
        const progress = Math.min(p.maxProgress, Math.max(0, (t - p.startMs) / p.durationMs))
        const osuX = p.headOsu.x + (p.tailOsu.x - p.headOsu.x) * progress
        const osuY = p.headOsu.y + (p.tailOsu.y - p.headOsu.y) * progress
        const client = toClient(osuX, osuY)
        stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: client.x, clientY: client.y, button: 0, buttons: 1, bubbles: true, cancelable: true }))
        requestAnimationFrame(tick)
      }
      tick()
    })
  }, params)
}

test('osu! 滑条跟踪中 ⇒ sliderslide 循环音源真的以 loop:true 启动（AudioBufferSourceNode.start()）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { stageLeft, stageTop, transform } = await startFixture(page)

  const head = transform.toCanvas(256, 192)
  const mid = transform.toCanvas(256, 112) // 滑条中点附近，跟手移动
  const headClient = { x: stageLeft + head.x, y: stageTop + head.y }
  const midClient = { x: stageLeft + mid.x, y: stageTop + mid.y }

  await waitAndDispatchPointer(page, SLIDER_START_MS, 'pointerdown', headClient.x, headClient.y)
  await waitAndDispatchPointer(page, SLIDER_START_MS + SLIDER_DURATION_MS * 0.3, 'pointermove', midClient.x, midClient.y)
  await waitAndDispatchPointer(page, SLIDER_START_MS + SLIDER_DURATION_MS * 0.6, 'pointermove', midClient.x, midClient.y)
  await page.waitForTimeout(300) // 等 `SamplePlayer.#startLoopSample` 的 decode().then() 落地

  const loopStarts = await readLoopStarts(page)
  // 28b-fix 号：这是本文件存在的核心断言——`OsuRuleset.advanceSlider` 如果不再 emit `kind:'loop'`
  // 事件（或 `Gameplay.svelte` 的 `handleRulesetSound` 不再把它转发给 `samplePlayer.setLoopState`），
  // `OsuRuleset.sound.test.mts` 的单测依然全绿（单测直接读 `RulesetSoundEvent`,不经过
  // `Gameplay.svelte` 这一层转发），只有这条端到端会红。
  expect(loopStarts.length, '跟踪滑条期间应该真的启动过至少一个 loop:true 的 AudioBufferSourceNode').toBeGreaterThan(0)

  // 28c-A 号：opus 核实指出这里原来还有一次 `SLIDER_START_MS + SLIDER_DURATION_MS + 100`
  // 时刻的收尾 `pointerup`——但这份夹具只有这一个物件，`SLIDER_DURATION_MS=3000` 意味着它在
  // 4000ms（`SLIDER_START_MS+SLIDER_DURATION_MS`）就整体判完，游玩屏在最后一个物件判完后立即
  // 卸载（跳结算），4100ms 时 `[data-testid="playfield-stage"]` 已经是 `null`——
  // `waitAndDispatchPointer` 对 `null` 调用 `dispatchEvent` 会抛 `Cannot read properties of null`，
  // 这条用例在未变异的树上本来就稳定失败,与打击音接线是否正确无关。核心断言（上面 `loopStarts`
  // 那一行）在滑条判完之前已经跑完,不需要再补发这次多余的 `pointerup`——直接删掉即可,不需要
  // 尾随物件去撑起时间线。
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('暂停时 ⇒ 正在响的滑条循环音真的被 stop() 掉（票面"暂停时循环音必须停"）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { stageLeft, stageTop, transform } = await startFixture(page)

  // 28c-A 号：opus 核实指出原来的写法（暂停前只发一次 `pointermove`,之后一直不动）会在按
  // Escape 之前就先因为"光标静止、滑条球继续沿路径移动、越出跟随圈半径"而丢失 tracking
  // （`isTrackingAt` 的 `followRadius` 判据）,循环音因此在暂停之前就已经自然停过一次——下面
  // "暂停后应该真的停过"这条断言即使把 `pauseClock` 的 `stopAllLoops()` 删掉也会碰巧通过
  // （早前那次停留在了 `loopStops` 数组里,断言只看"有没有出现过",不看"是不是这次暂停造成
  // 的"）。
  //
  // 28cA2 号：云端逐轮核实过多层问题，缺一都还是会红：
  //   ① 派发的 `pointermove` 没有显式带 `buttons`——默认值 `0` 会被
  //      `src/engine/InputCapture.ts` 的 `onPointerMove` 直接读成"这一刻没有任何按键按下",
  //      `PointerButtonsTracker.update(0,...)` 在**第一次** `pointermove` 就把 `pointerdown`
  //      记的按下位判定成"松开",真的调用了一次 `cursor.recordUp()`——之后 `isTrackingAt`/
  //      `isDownAt` 永远为 false（转盘用例同一个 bug 表现为 `currentRotationDeg` 全程恒为
  //      0）。修法：`pointerdown`/`pointermove` 显式传 `buttons:1`（`pointerup` 传 `0`）。这条是
  //      真根因,已验证。
  //   ② 逐步派发（Node 侧按目标时刻算好位置、等真实时钟追上再派发）理论上可能因为"目标时刻 vs
  //      实际派发时刻"的落差跟丢——`trackSliderBallLive`（把整段移动收进一次 `page.evaluate`,
  //      在派发那一刻当场用 `__owCurrentTrackTimeMs()` 重新算进度）作为加固保留,但**不是**
  //      本用例曾经不稳定的真根因（见下面 ③）。
  //   ③（opus 二次核实推翻了上一版"跟随圈半径不够"与再上一版"额外 Node↔浏览器往返造成的
  //      漂移"两次猜测——两次都在拿"球速≈0.05px/ms"的错误前提做数量级核算）：真根因是
  //      `buildSliderOsz` 这份 fixture 的 `pixelLength`（HitObjects 第 8 段,原值
  //      840=0.28×3000）与滑条几何长度（`L|256:32` 只有 160px）**不相等**——
  //      `computeSliderGeometry`（`src/beatmap/sliderPath.ts`，逐字对应官方
  //      `SliderPath.calculateLength` 的 `ExpectedDistance` 延伸规则）会把路径**沿同一方向
  //      延伸**到 840px 长,真实滑条球在 3000ms 内跑到 (256,192-840)=(256,-648)、真实速度
  //      0.28px/ms,是测试侧一直假定的"匀速 160px/3000ms≈0.0533px/ms"的 5.25 倍——几百毫秒
  //      内就能把按几何终点计算的光标位置甩出 87.5px 跟随圈,且再也追不回来（真实球一直在向
  //      画面外狂奔,不是"跟丢又追回"那种瞬时抖动）。已在 `buildSliderOsz` 里把
  //      `SliderMultiplier`/`beatLength`/`pixelLength` 改成与几何长度精确相等（见该函数注释），
  //      消除虚构的位置漂移,不需要靠"零往返"这类测试写法上的加固来掩盖夹具数值错误。
  //   ④ 即使夹具数值已经修对,仍然保留"暂停前唯一一次额外往返"的写法（把移动+判定+读计数收进
  //      同一次 `page.evaluate`,只在暂停前留 `page.keyboard.press('Escape')` 这一次往返）——
  //      这是良性加固,不是补救虚构 bug 的手段。
  const headOsu = { x: 256, y: 192 }
  const tailOsu = { x: 256, y: 32 }
  const origin = transform.toCanvas(0, 0)
  const scale = transform.scale
  const probe = await page.evaluate(
    async (p) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const toClient = (osuX: number, osuY: number) => ({ x: p.stageLeft + p.origin.x + osuX * p.scale, y: p.stageTop + p.origin.y + osuY * p.scale })
      const now = () => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
      const getRuleset = (window as unknown as { __owGameplayRuleset?: () => { sliderStates: readonly { tracking: boolean }[] } | null }).__owGameplayRuleset
      const readTracking = (): boolean => {
        const ruleset = getRuleset ? getRuleset() : null
        const sliders = ruleset ? ruleset.sliderStates : null
        return !!(sliders && sliders.length > 0 && sliders[0]!.tracking)
      }
      const readLoopStopCount = (): number =>
        ((window as unknown as { __owAudioSourceStops?: { loop: boolean }[] }).__owAudioSourceStops ?? []).filter((s) => s.loop).length
      const readLoopStartCount = (): number =>
        ((window as unknown as { __owAudioSourceStarts?: { loop: boolean }[] }).__owAudioSourceStarts ?? []).filter((s) => s.loop).length

      await new Promise<void>((resolve) => {
        function poll() {
          if (now() >= p.startMs) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
      const head = toClient(p.headOsu.x, p.headOsu.y)
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { clientX: head.x, clientY: head.y, button: 0, buttons: 1, bubbles: true, cancelable: true }))

      // 每一帧都当场把光标摆到球此刻的真实位置（progress 用当场读到的时间重算,不用预先算好的
      // 目标时刻），一旦 tracking 变真且已经启动过至少一个 loop 源，立刻停在这一帧、原地读一次
      // stop 计数并返回——不再多做任何一次 evaluate 往返。给一个硬上限（`deadlineMs`）防止真出
      // bug 时挂死：到点仍未同时满足就带着诊断信息提前返回，让下面的 Node 侧断言给出明确失败。
      return await new Promise<{ ok: boolean; stopsBeforePause: number; sampleTimeMs: number; trackingSamples: boolean[] }>((resolve) => {
        const trackingSamples: boolean[] = []
        function tick() {
          const t = now()
          const progress = Math.min(p.maxProgress, Math.max(0, (t - p.startMs) / p.durationMs))
          const osuX = p.headOsu.x + (p.tailOsu.x - p.headOsu.x) * progress
          const osuY = p.headOsu.y + (p.tailOsu.y - p.headOsu.y) * progress
          const client = toClient(osuX, osuY)
          stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: client.x, clientY: client.y, button: 0, buttons: 1, bubbles: true, cancelable: true }))
          const tracking = readTracking()
          trackingSamples.push(tracking)
          if (tracking && readLoopStartCount() > 0) {
            resolve({ ok: true, stopsBeforePause: readLoopStopCount(), sampleTimeMs: t, trackingSamples })
            return
          }
          if (t - p.startMs > p.deadlineMs || progress >= p.maxProgress) {
            resolve({ ok: false, stopsBeforePause: readLoopStopCount(), sampleTimeMs: t, trackingSamples })
            return
          }
          requestAnimationFrame(tick)
        }
        tick()
      })
    },
    { stageLeft, stageTop, origin, scale, startMs: SLIDER_START_MS, durationMs: SLIDER_DURATION_MS, maxProgress: 0.5, deadlineMs: SLIDER_DURATION_MS * 0.5, headOsu, tailOsu },
  )
  expect(
    probe.ok,
    `前提自检：在球跟随窗口内应该出现过"tracking===true 且至少启动过一个 loop 源"的一帧,没有则说明跟踪/循环音接线本身有问题（诊断: sampleTimeMs=${probe.sampleTimeMs}, trackingSamples 尾部=${JSON.stringify(probe.trackingSamples.slice(-10))}）`,
  ).toBe(true)

  await page.keyboard.press('Escape') // 触发 requestPause（同 `gameplay-real-input.spec.ts` 写法）——
  // 紧跟在上面那次 evaluate 之后,是暂停前唯一的一次额外往返。
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(100)

  const loopStopsAfterPause = await readLoopStops(page)
  // 28b-fix 号：这是本文件第二条核心断言——`Gameplay.svelte` 的 `applyEffect('pauseClock')` 如果
  // 不调用 `samplePlayer.stopAllLoops()`,`loop()` 主循环的 `advance()` 分支在暂停期间不再跑,
  // `kind:'loop'` 事件从此不会再 emit,循环音会一直响到玩家恢复游玩——单测层面
  // （`SamplePlayer.test.mts` 的 `setSuppressed`/`resetAttempt`/`stopAllLoops` 用例）测不出
  // "暂停这条特定路径有没有真的调用 `stopAllLoops()`",只有这条端到端能证明。**与"跟丢造成的停"
  // 区分开之后**,这条断言的条件是"暂停前一刻仍在响（`probe.ok` 已确认）且暂停后出现了新的
  // stop"，不再是"任何时候出现过 stop 就算数"。
  expect(loopStopsAfterPause.length, '暂停后应该真的对之前启动的循环音源调用过 stop()').toBeGreaterThan(probe.stopsBeforePause)

  await page.getByTestId('pause-resume').click()
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 28c-A 号票面第 6 条："至少一条观测转盘真实发声（光标真的转圈 ⇒ spinnerspin 起；不动 ⇒ 不起）"。
// ---------------------------------------------------------------------------------------------

const SPINNER_START_MS = 1000
const SPINNER_DURATION_MS = 4000
const SPINNER_CENTER = { x: 256, y: 192 }
const SPINNER_RADIUS = 60

function buildSpinnerOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:28c-A Spinner Hitsound Fixture
TitleUnicode:28c-A Spinner Hitsound Fixture
Artist:28c-A
ArtistUnicode:28c-A
Creator:28c-A
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,50,1,0

[HitObjects]
${SPINNER_CENTER.x},${SPINNER_CENTER.y},${SPINNER_START_MS},12,0,${SPINNER_START_MS + SPINNER_DURATION_MS},0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: SPINNER_START_MS + SPINNER_DURATION_MS + 2000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  const files: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': audioBytes,
  }
  return Buffer.from(zipSync(files))
}

async function startSpinnerFixture(page: Page): Promise<{ stageLeft: number; stageTop: number; transform: ReturnType<typeof createOsuPlayfieldTransform> }> {
  const errors = collectPageErrors(page)
  await installAudioSourceCapture(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-spinner.osz',
    mimeType: 'application/octet-stream',
    buffer: buildSpinnerOsz(),
  })

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  expect(errors, `装配阶段有页面错误:\n${errors.join('\n')}`).toEqual([])
  return { stageLeft: stageBox.left, stageTop: stageBox.top, transform }
}

test("转盘：光标按下不动 ⇒ 不起 spinnerspin；光标真的转圈 ⇒ spinnerspin 真的以 loop:true 启动", async ({ page }) => {
  const errors = collectPageErrors(page)
  const { stageLeft, stageTop, transform } = await startSpinnerFixture(page)

  const toClient = (osuX: number, osuY: number) => {
    const canvas = transform.toCanvas(osuX, osuY)
    return { x: stageLeft + canvas.x, y: stageTop + canvas.y }
  }

  // 阶段一：按下但完全不移动——`updateSpinnerRotationTracker` 的 `currentRotationDeg` 恒为 0,
  // 永远追不上 `dampedRotationDeg`,不应该起播 spinnerspin（票面第 3 条修复的直接验收：旧实现
  // "按着键就算在转"在这里会被戳穿）。
  const downPoint = toClient(SPINNER_CENTER.x + SPINNER_RADIUS, SPINNER_CENTER.y)
  await waitAndDispatchPointer(page, SPINNER_START_MS, 'pointerdown', downPoint.x, downPoint.y)
  await page.waitForTimeout(400)
  const loopStartsWhileStill = await readLoopStarts(page)
  expect(loopStartsWhileStill.length, '按下但不移动 ⇒ 不应该启动任何 loop:true 的循环音源').toBe(0)

  // 阶段二：真的转圈——每步真实 dispatch 一次 pointermove,间隔足够短、角度步进足够大,让
  // `currentRotationDeg` 的增速稳态跑赢 10° 阈值（同 `OsuRuleset.sound.test.mts` 的
  // `spinAround`：20°/8ms 的转速已经证明能通关"转够 SpinsRequired 圈"）。
  const steps = 30
  const stepMs = 30
  const stepDeg = 24
  for (let i = 1; i <= steps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    const osuX = SPINNER_CENTER.x + SPINNER_RADIUS * Math.sin(angleRad)
    const osuY = SPINNER_CENTER.y - SPINNER_RADIUS * Math.cos(angleRad)
    const point = toClient(osuX, osuY)
    await waitAndDispatchPointer(page, SPINNER_START_MS + i * stepMs, 'pointermove', point.x, point.y)
  }
  await page.waitForTimeout(300) // 等 `#startLoopSample` 的 decode().then() 落地

  const loopStartsWhileSpinning = await readLoopStarts(page)
  expect(loopStartsWhileSpinning.length, '真的转圈之后应该真的启动过至少一个 loop:true 的 AudioBufferSourceNode（spinnerspin）').toBeGreaterThan(0)

  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
