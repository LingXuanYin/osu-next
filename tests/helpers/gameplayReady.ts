import { expect, type Page, type TestInfo } from '@playwright/test'
import { parkPointerOffLoaderColumn } from './loaderPointer'

// 02b 号票：门禁偶发红的地基级修法——见 `.scratch/rebuild/issues/02b-flaky-clock-gate.md` 与
// `.scratch/DEBTS.md` D11。
//
// 背景（诊断过程，非猜测——用 CDP `Emulation.setCPUThrottlingRate` 在真实代码上复现过，见
// `.tmp/02b-report.md`「复现」一节）：
//
//   `src/screens/Gameplay.svelte` 的 `[data-testid="playfield-stage"]`（`.stage`）与
//   `[data-testid="hud-health"]` 都在 `onMount` 的异步装配（`clock.loadTrack()` /
//   `acquirePixiApp()` / `createModeRenderer()` 等一串 `await`）完成**之前**就已经在 DOM 里、
//   `toBeVisible()` 因此只证明"这个节点存在且未被隐藏"，不证明音频时钟已经起步——`clock.play()`
//   （同步调用 `AudioBufferSourceNode.start()`）与 `dispatch({type:'ready'})`（把 `playState` 从
//   `'loading'` 切到 `'playing'`）要等这一整串 `await` 全部落地才会执行。诊断脚本用 12x CPU 节流
//   实测：真实点击「开始」→ `playfield-stage` 可见的那一刻，`window.__owCurrentTrackTimeMs()`
//   仍读到未起步的哨兵值、`[data-testid="gameplay"]` 的 `data-play-state` 仍是 `'loading'`。
//   全量连跑抢 CPU 正是这种"装配变慢"的条件，历史上多次记录的偶发红（`tests/
//   24bc-muted-hitsound-orphan-up.spec.ts` 的节拍器计数、`tests/39b-imported-skin-gameplay.spec.ts`
//   的 DEBTS.md P4 用例）与 36b 号票已经修过的一条（`gameplaySeek.ts` 的 `requestSeek` 在时钟未
//   起步时静默 no-op）是同一形状的竞态：调用方只等了「节点存在」，没有等「时钟真的在走」。
//
//   诊断同时发现了第二条独立成因（不是同一个根因，不要合并成一句"偶发"）：`src/mods/metronome.ts`
//   的 `advanceMetronome` 只在"这一帧"落在拍点 16ms 容差窗口内才触发一次点击——`Gameplay.svelte`
//   的渲染主循环每帧调用一次，节流/掉帧越狠，rAF 越稀疏，越可能让好几个拍点的 16ms 窗口全部被
//   跳过。50x 节流下实测：8 个物件、7 个拍点机会，`__owMetronomeClickCount()` 到最后仍是 0。这与
//   官方 `BeatSyncedContainer`（`AllowMistimedEventFiring=false`）逐字同构，不是移植错误，而是
//   「给判定机会的时间窗口需要够长」这条 CI 时序余量问题——两条 spec 已各自按这条证据调整了
//   等到判定的时刻（见各自文件头注释），不属于本文件要解决的范围。
//
// 本文件只解决第一条（时钟起步竞态）：提供一个所有 spec 共用的「真正可交互」等待点，替代裸的
// `playfield-stage`/`hud-health` 可见性检查——不是每条 spec 各自打补丁（36b 曾经这样定点修过一条，
// 见该文件「修复轮 2」注释，本文件把它推广成地基级保证）。

/**
 * 329：屏上看得见的失败文字——错误通知的正文，加上打开着的 335 刷新提示的内容。
 * 文字压成单行，按屏上出现的先后取；没有就是空数组。`waitForGameplayPlaying` 报错时用的也是它。
 */
export async function readGameplayNotices(page: Page): Promise<string[]> {
  return [...(await readGameplaySnapshot(page)).notices]
}

/**
 * 等到游玩组件的 `playState` 状态机真正切到 `'playing'`——`Gameplay.svelte` 的 `clock.play()`
 * （同步触发 `AudioBufferSourceNode.start()`）与 `dispatch({type:'ready'})` 前后相邻在同一段
 * 同步代码里执行，Svelte 5 的 `data-play-state={playState}` 属性更新发生在这次 JS 同步执行**之后**
 * 的微任务里，所以只要观察到属性变成 `'playing'`，`AudioBufferSourceNode.start()` 就必然已经被
 * 调用过——`tests/helpers/trackTime.ts` 装的起播捕获钩子此刻必然已经写好，`window.
 * __owCurrentTrackTimeMs()`/`window.__owGameplayRuleset()` 等测试专用钩子读到的也必然是这一局真实
 * 的状态，不是装配未完成时的过渡值。
 *
 * 329：游玩屏挂上过（见过一局新的 `loading`）又消失，立即失败。调用之后新出现的错误通知（开局失败：分包加载失败、谱面加载失败）
 * 或 335 的刷新提示，游玩屏在 `GAMEPLAY_NOTICE_GRACE_MS` 内仍没挂上，也失败。报错里带上屏上的通知文字，不等满超时。
 * 调用时屏上已有的通知与确认框不算。重开时旧的一局停在 `restarting` 再卸载，它不算挂载（16d）。
 *
 * 调用时机：在 `start-difficulty` 点击 + `playfield-stage` 可见之后、任何依赖谱面时钟/判定核心
 * 状态的操作（`waitUntilTrackTime`、直接读 `__owCurrentTrackTimeMs()`、读 `__owGameplayRuleset()`
 * 等）之前。要靠「调用之后新出现的通知」判失败的，应当在点开始之前就调用（见 329 用例）。
 */
export async function waitForGameplayPlaying(page: Page, timeoutMs = 20000): Promise<void> {
  const startedAt = Date.now()
  // 329：只看调用之后新出现的通知。第一次读到的通知与刷新提示是调用时已有的，不算这一次的失败。
  let baseline: ReadonlySet<string> | null = null
  const seen = new Set<string>()
  // 只有见过一局新的游玩屏的 `loading` 才算挂载：新的一局总是先以 `loading` 挂上。重开时旧的一局停在 `restarting` 再卸载，
  // 它处于什么状态都不算挂载（16d：旧节点停 250 ms 才卸载，中间屏上没有游玩屏是正常的）。
  let mounted = false
  // 第一次看到新通知的时刻：游玩屏一直没挂上，宽限从这里起算。
  let newNoticeAt: number | null = null
  let lastReadError: unknown = null
  for (;;) {
    let snap: GameplaySnapshot | null = null
    try {
      snap = await readGameplaySnapshot(page)
      lastReadError = null
    } catch (err) {
      // 等待期间页面刷新会让 evaluate 抛 context destroyed：和 expect.poll 一样当作这一次没读到，接着轮询；只在超时时报最后一次的错误。
      lastReadError = err
    }
    if (snap) {
      const base = (baseline ??= new Set(snap.notices))
      for (const text of snap.notices) seen.add(text)
      if (snap.playState === 'playing') break
      if (snap.playState === 'loading') mounted = true
      if (newNoticeAt === null && snap.notices.some((text) => !base.has(text))) newNoticeAt = Date.now()
      if (mounted && snap.playState === null) {
        // 329：游玩屏挂上过又消失（开局失败时屏会退回选歌页），不再等满超时。
        throw gameplayWaitError('游玩屏出现过之后消失了（页面已回到别的屏），开局失败', seen, snap)
      }
      if (!mounted && newNoticeAt !== null && Date.now() - newNoticeAt >= GAMEPLAY_NOTICE_GRACE_MS) {
        // 329：失败可能发生在游玩屏挂上之前（屏上只剩通知）；新通知出现之后宽限期内游玩屏仍没挂上，就是开局失败。
        throw gameplayWaitError('屏上出现了新的错误通知，游玩屏一直没有挂上，开局失败', seen, snap)
      }
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw gameplayWaitError(`data-play-state 一直没有变成 'playing'（等了 ${timeoutMs} ms）`, seen, snap, lastReadError)
    }
    await sleep(GAMEPLAY_POLL_MS)
  }
  // leader 收尾轮（02b，2026-09-23）：`playState==='playing'` 只保证 `clock.play()` 已经同步执行过
  // （见上方注释），不保证渲染主循环已经跑过至少一次真正的 `requestAnimationFrame` 回调——32b
  // 「P1 Break 态」/24b「MU 连击驱动音量」那两次新红（见下方 `waitUntilTrackTime` 头注释）证明「起步
  // 到第一帧真正渲染」之间存在一段真实空档。此前的处理方式是把 24bc/39b 的夹具时间余量整体推大、
  // 压低撞见概率（见各自 spec 文件头注释），这是"压成更罕见"，不是"结构性关掉"。这里改成结构性
  // 关闭：并入 `waitForNextRenderFrame()`——resolve 之后调用方不但知道时钟已起步，还知道渲染主循环
  // 至少已经真正跑完一帧，`Gameplay.svelte` 内部依赖 rAF 驱动的状态（节拍器 `advanceMutedMetronome`/
  // AP 光标 `advanceAutopilotMod` 等）此刻也已经至少推进过一次。这只会让本等待点更严格：新增的
  // 双重 rAF 必然发生在 `data-play-state` 变成 `'playing'`（同步代码执行完之后的微任务）之后不久，
  // 不会让任何原本会 resolve 的调用点变得更晚 resolve 到超出实际需要的地步。
  await waitForNextRenderFrame(page)
}

/** 329：轮询间隔；调用之后屏上出现新的错误通知而游玩屏一直没挂上，等这么久就判定开局已经失败。 */
const GAMEPLAY_POLL_MS = 100
const GAMEPLAY_NOTICE_GRACE_MS = 5000

interface GameplaySnapshot {
  /** `data-play-state`；游玩屏不在页面上时为 null。 */
  readonly playState: string | null
  /** 屏上的错误通知与打开着的 335 刷新提示的文字，单行，按出现顺序。 */
  readonly notices: readonly string[]
  /** `trackTime.ts` 起播捕获抛错时留下的诊断字段。 */
  readonly captureError: string | null
}

/** 一次 evaluate 取回全部需要的状态，轮询的每一次读数彼此一致。 */
async function readGameplaySnapshot(page: Page): Promise<GameplaySnapshot> {
  return page.evaluate(() => {
    const oneLine = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    const notices = [...document.querySelectorAll('[data-testid="notification-item"][data-kind="error"] .message')].map(oneLine)
    // 335 的刷新提示（ConfirmDialog 的 `kind="stale-bundle"`）。其他确认框与开局失败无关，不算。
    const prompt = document.querySelector('[data-testid="confirm-dialog"][data-open="true"][data-kind="stale-bundle"] [data-testid="confirm-dialog-content"]')
    if (prompt) notices.push(oneLine(prompt))
    return {
      playState: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
      notices: notices.filter((text) => text.length > 0),
      captureError: (window as unknown as { __owTrackTimeCaptureLastError?: string }).__owTrackTimeCaptureLastError ?? null,
    }
  })
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function gameplayWaitError(reason: string, seen: ReadonlySet<string>, snap: GameplaySnapshot | null, readError?: unknown): Error {
  const parts = [`waitForGameplayPlaying: ${reason}`]
  if (seen.size > 0) parts.push(`屏上的通知文字：${[...seen].map((text) => `「${text}」`).join('、')}`)
  // 第 4 次终态核实（opus，2026-09-23）：trackTime.ts 的起播捕获抛错发生在产品起播的同步代码里，这一局因此根本没能真正起播，
  // 不是渲染慢或装配卡住。读到就拼进报错，读不到（页面已跑飞，或另有原因）就不掩盖原始错误。
  if (snap?.captureError) parts.push(`trackTime.ts 记录了一次起播捕获抛错，很可能是真正的原因：${snap.captureError}`)
  if (readError) parts.push(`最后一次读取页面状态失败：${readError instanceof Error ? readError.message : String(readError)}`)
  return new Error(parts.join('；'))
}

/**
 * 修复轮 1（核实方证伪 32b「P1 Break 态」与 24b「MU 连击驱动音量」）：把谱面时钟**确定性地**跳到
 * `targetMs`，替代「等真实播放自然经过 `targetMs`」（`waitUntilTrackTime` 的 rAF 轮询）。
 *
 * 根因（本票诊断脚本 `tests/_02b-diag2-frame-gap.spec.ts` 的假说，未能在有限时间内于云端稳定
 * 复现出精确数值，但与两条失败现场的证据完全吻合，见 `.tmp/02b-report.md` 修复轮 1）：
 * `Gameplay.svelte` 的渲染主循环（`trackTimeMs = clock.getCurrentTimeMs()`）与本文件测试侧的
 * `__owCurrentTrackTimeMs()` 轮询都挂在同一个 `requestAnimationFrame` 队列上——WebGL 初始化/
 * GPU 争用（云端 11 路并发 Playwright 共用同一块 GPU）会让"这一批 rAF 回调"整体延后，但
 * `AudioContext.currentTime`（音频硬件时钟）不受主线程阻塞影响、期间持续前进。一旦这批延后的
 * rAF 终于触发，读到的 `trackTime` 可能已经远超测试原本想等到的那个瞬间——32b 的 break 窗口
 * （1.675s 宽）与 24b 后续圆圈的点击窗口都可能被整段跳过，前者表现为「data-playing-state`
 * 从未变成 break」，后者表现为一次误判点击后续所有 `waitUntilTrackTime` 立即返回（当前时间已经
 * 超过后面全部目标），导致连续多次点偏。
 *
 * `Gameplay.svelte` 的 `requestSeek()`与它编排的 `performSeek()`（`gameplaySeek.ts`）走的是
 * 完全不同的路径：`clock.seek()`/`trackTimeMs = result.trackTimeMs` 都是**同步赋值**，不经过
 * `requestAnimationFrame`；`ruleset.seekTo()`（`OsuRuleset.ts:743`）内部用固定 `1000/60ms` 步长
 * 同步 `advance()` 到目标时刻，同样不依赖真实墙钟/rAF 调度。用它导航到目标谱面时间，测试就不再
 * 暴露在"这一批 rAF 被延后多久"这个不可控变量之下——`deriveLocalPlayingState()`
 * （`localPlayingState.ts`）是 `trackTimeMs`/`playState`/`breaks`/`isWatching` 的纯函数，
 * seek 之后立即成立，不需要等下一帧渲染。
 *
 * 对 24b 这类"seek 到某个物件的名义时刻、紧接着派发真实点击"的用法：`performSeek` 只推进时间/
 * 判定状态机到 `targetMs`（物件此刻既未命中也未过期，仍可判），随后的真实 `PointerEvent`
 * 经由与自然播放完全相同的 `ruleset.applyInput()` 产生判定——只是换了一种到达 `targetMs` 的方式，
 * 被测的判定/连击/音量路径本身没有任何变化。
 *
 * 前置条件：`waitForGameplayPlaying()` 已经 resolve（`clock`/`ruleset` 此刻必然已赋值，见该函数
 * 头注释）。`window.__owRequestSeek` 是已有的生产测试钩子（`Gameplay.svelte` 的 `onMount` 里挂上，36b 号票已经
 * 在用），本函数不新增任何 `src/` 改动。
 *
 * ── 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）──
 *
 * `tests/helpers/trackTime.ts` 的起播捕获现在按"主音轨这个 buffer 对象"重新起锚，不是只认
 * "第一次" `start()`——播放中 seek 会让 `AudioClock` 重新 `start()` 一个新 source，但只要它还是
 * 同一条主音轨，捕获会**正确重新起锚**，不再是"读到旧锚点外推出的垃圾数字"。调用本函数之后可以
 * 放心读 `__owCurrentTrackTimeMs()`（同步、立即正确），也可以放心接着调 `waitUntilTrackTime()`——
 * 但注意 `waitUntilTrackTime()` 自己文档里另一条独立的理由（seek 之后 `SamplePlayer` 有一段静音
 * 抑制期，跟本函数无关，见该函数头注释）仍然成立。跨局（回选歌页重开一局）才需要
 * `__owResetTrackTimeCapture()`，同一局内的 seek 不需要、也不应该调用它——见 `trackTime.ts`
 * 该函数头注释。
 */
export async function seekToTrackTime(page: Page, targetMs: number): Promise<void> {
  await page.evaluate((t) => (window as unknown as { __owRequestSeek: (targetMs: number) => void }).__owRequestSeek(t), targetMs)
}

/**
 * 等到浏览器再画完至少一帧——`seekToTrackTime()` 只同步写 `trackTimeMs`/判定状态（见该函数头
 * 注释），画布本身要等 `Gameplay.svelte` 渲染主循环下一次 `requestAnimationFrame` 回调跑到
 * `renderer.render()`/`pixiApp.render()` 才会反映新的谱面时间——`page.screenshot()` 在那之前调用
 * 会截到 seek **之前**最后一次真正画完的那一帧（旧的命中圈位置/判定态），不是 seek 之后的样子。
 * 双重 `requestAnimationFrame` 是等"至少一帧已经真正跑完"的标准写法：第二个回调触发时，浏览器
 * 在同一个 vsync 周期里排在它之前的第一个回调（含渲染主循环自己的持续 rAF 链）必然已经执行过。
 *
 * 只在需要**像素/截图**证据、或需要**帧循环派生状态**的调用点使用。
 *
 * leader 收尾轮（02b，2026-09-23，任务 A）：上一版这里写「纯状态读取不依赖画布是否已经重绘，不需要
 * 这一步」——这句话被 24b「MU 连击驱动音量」/24bc「MU3 打击音+节拍器总线增益」两条用例证伪：
 * `seekToTrackTime()`/`requestSeek()` 确实是**同步写**的（`trackTimeMs`、`scoreState` 本身），
 * seek 之后立即读这些字段不需要等帧；但 `data-playing-state`（`deriveLocalPlayingState` 纯函数）
 * 之外还存在一类**帧循环派生**状态——`Gameplay.svelte:1290-1320` 那段渲染主循环里才会被调用的
 * `applyMutedVolumesForCombo()`（进而写 `__owGameplayClockVolume`/`__owHitSoundDimGainTarget`/
 * `__owMetronomeGainTarget`）、`syncGameplayRate`、故事板采样、`advanceAutopilotMod`、
 * `advanceMutedMetronome`、`inputBlockingGate.update`——这些字段即使**触发它们更新的事件**
 * （最后一次点击）已经同步发生，字段本身要等帧循环再跑一次才会被写新值。区分标准：这个字段是被
 * `Gameplay.svelte` 的帧循环（约 1290-1320 行那段）调用的函数写的，就要在读它之前
 * `waitForNextRenderFrame()`；是被 seek/点击的同步代码路径直接写的（`trackTimeMs`、
 * `scoreState`、`hud-progress`/`hud-combo` 这类 DOM 文本、`data-playing-state`），才不需要。
 */
export async function waitForNextRenderFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )
}

/**
 * 修复轮 2（核实方推翻「地基级不成立」——`waitUntilTrackTime` 此前有 5 份互相重复的本地定义，
 * 没有收口，也没有对 overshoot 落点做任何校验/暴露）：本函数是这 5 份里、仍然**必须依赖真实经过
 * 时间**（打击音/节拍器实际发声，不能靠 `seekToTrackTime` ——那条路径会让 `SamplePlayer` 的
 * seek 静音期（`#suppressed`，见 `gameplaySeek.ts` `performSeek` 步骤 1 注释）盖住我们紧跟着派发的
 * 判定，静音要等 seek 之后**下一次真正渲染**才解除,而我们不能对"下一次 evaluate 往返之间是否已经
 * 跑过一帧"打包票——`__owHitSoundBusConnectCount`/`__owMetronomeBusConnectCount`/真实
 * `AudioBufferSourceNode.start()` 记录这几类断言因此都不能换成 seek）那 2 处调用点唯一收口的实现
 * （`tests/24bc-muted-hitsound-orphan-up.spec.ts` 的节拍器持续响用例、
 * `tests/39b-imported-skin-gameplay.spec.ts` 的 mania layered 采样用例）。其余能用
 * `seekToTrackTime()` 表达的调用点本轮已经全部转过去，不应该再新增这个函数的调用点。
 *
 * 与旧的 5 份重复实现相比的关键差异：**返回值是 resolve 那一刻实际读到的谱面时间**，不是
 * `void`——旧实现对"到底 overshoot 了多少"零信息，调用方只能盲目假设"resolve 了就等于卡在
 * targetMs 附近"，这正是 32b P1 Break / 24b MU 那两条新红的直接成因。调用方（尤其是循环里连续调用
 * 的场景）必须自己读这个返回值、判断 overshoot 是否已经大到目标物件/事件肯定已经过期，决定要不要
 * 跳过这一步而不是继续执行一个建立在错误时间假设上的操作——`24bc-muted-hitsound-orphan-up.spec.ts`
 * 的节拍器用例已经这样做（overshoot 超过半个物件间距就跳过这次点击）。
 *
 * ── 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：撤回上一版这里的说法 ──
 *
 * 上一版说"`seekToTrackTime()` 之后调用本函数会因为起播捕获闩锁只记第一次 `start()` 而抛错/读到
 * 垃圾数字"——这个判断是错的，根因其实是 `tests/helpers/trackTime.ts` 自己的捕获逻辑（按"第一次
 * start()"而不是"主音轨这个 buffer 对象"锁定），已经在该文件收口重做：现在 seek 会让
 * `armMainTrackCapture` 正确重新起锚，`__owCurrentTrackTimeMs()` 立即反映 seek 之后的真实位置，
 * `seekToTrackTime()` 之后调用本函数**不会**再抛错、也不会读到过期数字。
 *
 * 本函数仍然有独立存在的理由（与上面这条捕获 bug 无关）：`SamplePlayer` 的 seek 静音抑制期
 * （`#suppressed`，见 `gameplaySeek.ts` `performSeek` 步骤 1 注释）要等 seek 之后**下一次真正
 * 渲染**才解除——如果紧跟着 seek 派发判定，命中音可能被这段静音吞掉，即使判定本身（连击/分数）
 * 完全正确。这是 `tests/24bc-muted-hitsound-orphan-up.spec.ts`/`tests/
 * 39b-imported-skin-gameplay.spec.ts` 那两处调用点仍然需要真实等待经过时间、不能换成
 * `seekToTrackTime()` 的原因，与"trackTime 捕获读数对不对"是两件事。
 *
 * `window.__owTrackTimeCaptureIsStale()`（`trackTime.ts` 暴露）现在的语义是"压根还没认定过
 * 主音轨"（`mainTrackBuffer === null`）——不再是"seek 过就算过期"，正常游玩中 seek 之后本函数
 * 不会因为这个检查而 reject。跨局场景（打完一局、`reload`/回选歌页重新开一局）仍然要先调用
 * `window.__owResetTrackTimeCapture()`（见 `trackTime.ts` 该函数头注释）——不是因为不调用会被
 * 这里的过期检查拦下，而是不调用的话闩锁会继续认定上一局的 buffer 对象是"主音轨"，新一局真正
 * 的音轨因为不匹配而被当成"别的 buffer"忽略，读数停留在上一局最后一次外推的位置。
 */
export type PreciseActionTarget =
  | { kind: 'click'; timeMs: number; clientX: number; clientY: number }
  | { kind: 'key'; timeMs: number; code: string; key: string }

export interface PreciseClickRecord {
  timeMs: number
  dispatchedAtMs: number
  overshootMs: number
  stale: boolean
}

/**
 * 收口轮 3（02b，2026-09-23）：`gameplay-osu-tracer.spec.ts` 与 `results-screen.spec.ts` 各自
 * 独立造过一份"整段调度在一次 `page.evaluate` 里用 rAF 轮询 `__owCurrentTrackTimeMs()` 等到每个
 * 圆圈的命名时刻再派发真实点击"的写法，断言都落在 Great 级别的精确判定（`results-rank` 全等
 * 'SS'）上——GPU 被并发 Playwright worker 争用时这批 rAF 会被整体推迟，点击落点比命名时刻晚，
 * 完美演奏被判成更差的 rank（异构并发批次 H-b02 实测抓到过 `gameplay-osu-tracer.spec.ts` 这条）。
 * 两处收口成这一个共用实现，不是两份平行修复。
 *
 * 修法：`window.__owRequestSeek()`（同步、不经过 rAF 调度）依次跳到每个目标的命名时刻，派发动作
 * （鼠标点击或键盘按键，见 `PreciseActionTarget` 的 `kind`）后"先证明再算数"：读一次实际谱面时刻，
 * overshoot 超出调用方给定的半窗（通常是 `odToHitWindows(od).great`/`.ok` 或
 * `odToTaikoHitWindows(od).ok`，随各自夹具的 `OverallDifficulty` 与具体判据算，不手写常量）就判定
 * 这次调度无效——只看派发时刻，不看判定结果（判定结果正是被测的东西，拿它做重试条件会把精度缺陷
 * 本身掩盖掉）。读数之前核对 `__owTrackTimeCaptureIsStale()`——压根还没认定过主音轨（例如函数被
 * 调用得太早）同样直接判无效，不拿一个证明不了自己对不对的数字去算数。
 *
 * ── 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：不再需要每次 seek 之前
 *    调 `__owResetTrackTimeCapture()` ──
 *
 * 上一版在每次 seek 之前调用它，是为了绕开 `tests/helpers/trackTime.ts` 旧实现"起播捕获闩锁只认
 * 第一次 start()"的问题；那个问题已经在 `trackTime.ts` 里收口重做（`__owRequestSeek()` 触发的
 * 每一次同一条主音轨的 `start()` 现在都会正确重新起锚），继续在游玩中途调用
 * `__owResetTrackTimeCapture()` 反而不安全——它会把闩锁解除，下一次任意 buffer 的 `start()`
 * （可能是打击音/节拍器）都可能被误当成"新主音轨"（`trackTime.ts` 现在会忽略时长不够的一次性采样、闩锁保持未认定，
 * 见该文件头注释第 1 条，而不是本函数需要绕开的东西）。本函数只在整局重开之后调用
 * 一次 `__owResetTrackTimeCapture()`（见下方重开逻辑），循环体内部不再调用。
 *
 * ── 第 2 次终态核实（opus，2026-09-23）确认：无效时必须整局重开，不能原地回退 seek 重试 ──
 *
 * 产品的 seek 回滚本身实测正确（诊断已证实），但**某些被测状态会把回退 seek 本身当成一次有语义
 * 的事件**：`taiko SG` 的两把键道锁不随 seek 复位（51 R1 / P1-42 删掉了本仓原先的倒放清锁，官方
 * `TaikoModSingleTap` 没有），原地回退 seek 重试会带着上一次尝试留下的锁——
 * 回退 seek 会真的改变被测的门禁状态，不只是"重新等一次机会"，核实方用一个只让物件 2
 * 第一次派发晚 250ms 的构造证明了这会产生假红（`.tmp/v-02bf2/constructs/mR.log`）。整局重开则不
 * 会有这个问题：全新挂载的 `Gameplay.svelte` 从零重建所有门禁状态，与自然重打一局等价。另外
 * `Gameplay.svelte` 的暂停冷却 `PAUSE_COOLDOWN_MS`（1000ms）按谱面时刻比较、`requestRestart()`
 * （同一局内的"重开"按钮）不重置 `lastPauseTrackTimeMs`——同一局内下一次无效若发生在比上一次暂停
 * 时刻早 1000ms 以内的谱面时刻会被冷却直接吞掉、永远等不到暂停菜单，经选歌页重新进入让全新挂载的
 * `Gameplay.svelte` 把 `lastPauseTrackTimeMs` 重置回 `-Infinity`，冷却对"这一局的第一次暂停"恒
 * 不生效。判定无效那一刻在同一个 `page.evaluate` 调用栈里同步派发一次合成 `Escape` `keydown`
 * （`onGlobalKeydown` 只看 `e.key`，不核对 `isTrusted`）立即暂停，不等 Node 侧再补发一次——
 * 中间不经过任何 Node<->浏览器往返，避免短夹具谱面在往返期间自然播完、直接跳到结算页
 * （`pause-menu` 因此永远等不到）。
 *
 * 调用前提：已经在游玩屏（`playfield-stage`/`hud-health` 可见，`waitForGameplayPlaying()` 已
 * resolve），且 `targets` 按谱面时刻升序排列（本函数本身不要求升序——每次都是独立 seek——只是
 * 现有调用点的用法都是升序）。重开后会重新点击 `start-difficulty`——只适用于"谱面已导入、选歌页
 * 上已经能看到同一张难度"的调用点（`gameplay-osu-tracer.spec.ts`/`results-screen.spec.ts`/
 * `local-scores.spec.ts`/`24b-challenge-mods.spec.ts` 的 taiko SG 均满足）。
 *
 * `extraDelayMsBeforeClick` 只给拔线验证用（注入固定延迟，证明会耗尽重试并明确抛错）；正常调用
 * 不传，默认 0。
 */
export async function playCirclesPreciselyUntilTimedIn(
  page: Page,
  targets: PreciseActionTarget[],
  testInfo: TestInfo,
  options: {
    maxOvershootMs: number
    maxRestarts?: number
    extraDelayMsBeforeClick?: number
    /**
     * 重开之后的选歌页上，要用到的 mod 可能已经处于选中（22m 起 `activeMods` 在离开选歌页之后保留，
     * 见 `src/mods/activeMods.ts`）。有 mod 前提的调用点（例如 24b taiko SG）传这个回调，在落地选歌页之后、
     * 点 `start-difficulty` 之前把 mod 「确保选中」：已经选中的不再点（点了就是取消）。
     * 否则重开后的那一次尝试会在「mod 其实没开」的状态下打，测出来的东西就不是原来要测的东西了。
     * 不传（默认）保持之前的行为——tracer/results-screen/local-scores 三个既有调用点都不选 mod，
     * 不受影响。
     */
    beforeRestartClick?: (page: Page) => Promise<void>
  },
): Promise<void> {
  const { maxOvershootMs, maxRestarts = 4, extraDelayMsBeforeClick = 0, beforeRestartClick } = options

  for (let attempt = 0; attempt <= maxRestarts; attempt++) {
    const outcome = await page.evaluate(
      async ({ scheduledTargets, maxOvershoot, extraDelay }) => {
        const w = window as unknown as {
          __owRequestSeek: (t: number) => void
          __owCurrentTrackTimeMs: () => number
          __owTrackTimeCaptureIsStale?: () => boolean
        }
        const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const records: { timeMs: number; dispatchedAtMs: number; overshootMs: number; stale: boolean }[] = []
        for (const t of scheduledTargets) {
          // 不再需要在这里调用 __owResetTrackTimeCapture()——见本函数头注释「不再需要每次 seek
          // 之前调用」段：trackTime.ts 现在会对同一条主音轨的每次 start() 正确重新起锚。
          w.__owRequestSeek(t.timeMs)
          if (extraDelay > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, extraDelay))
          }
          if (t.kind === 'click') {
            const eventInit = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
            // 25b 号票：必须补一次 pointerup——只发 pointerdown 会让 mouseleft 永远留在
            // `InputCapture` 的持有集合里，后面每一次点击都被静默吞掉。
            stageEl.dispatchEvent(new PointerEvent('pointerdown', eventInit))
            stageEl.dispatchEvent(new PointerEvent('pointerup', eventInit))
          } else {
            const keyInit = { key: t.key, code: t.code, bubbles: true, cancelable: true }
            window.dispatchEvent(new KeyboardEvent('keydown', keyInit))
            window.dispatchEvent(new KeyboardEvent('keyup', keyInit))
          }
          const stale = w.__owTrackTimeCaptureIsStale?.() ?? false
          const dispatchedAtMs = w.__owCurrentTrackTimeMs()
          const overshootMs = dispatchedAtMs - t.timeMs
          records.push({ timeMs: t.timeMs, dispatchedAtMs, overshootMs, stale })
          if (stale || !Number.isFinite(dispatchedAtMs) || Math.abs(overshootMs) > maxOvershoot) {
            // 就地暂停，不等 Node 侧再发一次 Escape——见本函数头注释。
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
            return { ok: false as const, records }
          }
        }
        return { ok: true as const, records }
      },
      { scheduledTargets: targets, maxOvershoot: maxOvershootMs, extraDelay: extraDelayMsBeforeClick },
    )

    const records = outcome.records as PreciseClickRecord[]
    testInfo.annotations.push({
      type: outcome.ok ? 'precise-click-attempt-ok' : 'precise-click-attempt-invalid',
      description: `attempt=${attempt}/${maxRestarts} threshold=${maxOvershootMs.toFixed(1)}ms records=${JSON.stringify(records)}`,
    })

    if (outcome.ok) return

    if (attempt === maxRestarts) {
      throw new Error(
        `playCirclesPreciselyUntilTimedIn：用尽 ${maxRestarts} 次重开，仍未能让 ${targets.length} 次派发全部落在半窗 ` +
          `${maxOvershootMs.toFixed(1)}ms 内。最后一次派发记录：${JSON.stringify(records)}`,
      )
    }

    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    if (beforeRestartClick) await beforeRestartClick(page)
    // 第 2 次终态核实（opus，2026-09-23）mP1/mP2：reset 必须在点 start-difficulty **之前**——
    // 点 start-difficulty 会让新一局的 Gameplay.svelte 同步 clock.play() → start() 一次（新一局
    // 的主音轨，loadTrack() 每局重新 decode 出全新的 AudioBuffer 对象）。如果 reset 晚于这次
    // start()，mainTrackBuffer 此刻还指向上一局的旧 buffer，新一局这次自己的 start() 会被判定成
    // "不是主音轨的别的 buffer"而忽略——不是本函数唯一的读点（下面第一次 seek 会重新触发一次
    // start() 并正确捕获），但没有必要留这个可以避免的空窗。先 reset 让下一次 start()（不管是
    // 自然起播还是紧接着的 seek）直接被正确认定为新主音轨。
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await waitForGameplayPlaying(page)
  }
}

export async function waitUntilTrackTime(page: Page, targetMs: number): Promise<number> {
  return page.evaluate(
    (t) =>
      new Promise<number>((resolve, reject) => {
        function poll() {
          const w = window as unknown as {
            __owTrackTimeCaptureIsStale?: () => boolean
            __owCurrentTrackTimeMs: () => number
          }
          if (w.__owTrackTimeCaptureIsStale?.()) {
            // 02b 收口重做：这个检查现在只在"压根还没认定过主音轨"（mainTrackBuffer === null）
            // 时为真——只覆盖两种情形：音轨真正起播之前就调用了本函数；或者刚调过
            // __owResetTrackTimeCapture()、新一局自己的第一次 start() 还没发生。
            //
            // ⚠️ 第 2 次终态核实（opus，2026-09-23）推翻这里原来的说法：**跨局忘记调用
            // __owResetTrackTimeCapture() 不会让这个检查变真**——mainTrackBuffer 会继续指向
            // 上一局的 buffer（非 null），新一局真正的 buffer 因为对象不相等而被忽略，读数静默
            // 停留在上一局最后一次外推的位置（不是 NaN、不过期，只是错），这里的 reject 拦不住它。
            // 唯一能防住漏调用的办法是调用方自己守规矩——见 trackTime.ts __owResetTrackTimeCapture
            // 头注释「只在真正的跨局边界调用」。本仓库自己的共用重开路径
            // （playCirclesPreciselyUntilTimedIn()）已经在点 start-difficulty 之前调用它。
            reject(
              new Error(
                'waitUntilTrackTime: 还没有认定过主音轨（__owTrackTimeCaptureIsStale() 为真）——' +
                  '要么是音轨真正起播之前就调用了本函数，要么是刚调过 __owResetTrackTimeCapture() 但' +
                  '新一局自己的第一次 start() 还没发生。此刻没有可信读数，不继续外推。' +
                  '（注意：跨局忘记调用 __owResetTrackTimeCapture() 不会走到这个分支——那种情况会' +
                  '静默读到上一局的陈旧数字，不会抛错，调用方必须自己守规矩。）',
              ),
            )
            return
          }
          const now = w.__owCurrentTrackTimeMs()
          if (now >= t) {
            resolve(now)
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      }),
    targetMs,
  )
}
