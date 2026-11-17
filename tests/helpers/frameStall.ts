import type { Page } from '@playwright/test'

// 183：「要有帧落在一段短瞬态里」类断言的压力开关。
//
// 动效 spec 用页内 rAF 逐帧采样，再对照官方曲线。有的断言要求「某一帧恰好落在一段很短的瞬态里」（淡出中途的帧、起播那一帧的值……）：
// 本机与远端大多数时候帧够密，但远端偶发长帧（几十到两百毫秒）时，起播那一帧后面紧跟一个长帧，整段瞬态里一帧也采不到，用例红，产品并没有错（178 / 120 B-02 原判据 `Received: 0`）。
// 这类判据要改读动画自己的声明（`getAnimations()`）或按帧自己的时钟对模型，不依赖帧落点；但「是不是这类判据」靠读代码很难看全，所以给一个开关把窗口造出来：
//
//   OW_FRAME_STALL_MS=250 [OW_FRAME_STALL_AFTER=0] node tools/local/e2e.mjs <槽位> <端口> --gpu tests/120-songselect-ux.spec.ts
//
// 设了它，调用 `armFrameStall` 之后的第一个触发事件（缺省 pointerdown / keydown；悬停类动作传 `on: ['pointermove']`）起算，第 `afterFrames`（缺省 2）帧的 rAF 回调里占住主线程
// `OW_FRAME_STALL_MS` 毫秒，只占一次：采样器看到事件之后的头两帧，再隔一个长帧才看到下一帧。`afterMs`（毫秒）改成按时间：事件之后第一个晚于它的帧里占住。`afterFrames: 0` 是在事件分发的冒泡阶段（晚于产品自己的处理与随后的微任务）直接占住，
// 事件之后的第一帧本身就是长帧。没设就什么都不做。不改产品、不改阈值；通过的判据在开关打开时也要通过。

/** `OW_FRAME_STALL_MS`：长帧的毫秒数；没设（或不是正数）为 0 = 关。 */
export function frameStallMs(): number {
  const ms = Number(process.env.OW_FRAME_STALL_MS ?? 0)
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

/** 在要观察的动作之前调用：下一个触发事件之后第 `afterFrames` 帧占住主线程一次。没设 `OW_FRAME_STALL_MS` 时不做事。 */
export async function armFrameStall(page: Page, options: { afterFrames?: number; afterMs?: number; untilMs?: number; on?: readonly string[] } = {}): Promise<void> {
  const ms = frameStallMs()
  if (ms === 0) return
  const { afterFrames = Number(process.env.OW_FRAME_STALL_AFTER ?? 2), afterMs = 0, untilMs = 0, on = ['pointerdown', 'keydown'] } = options
  await page.evaluate(
    ([stallMs, after, types, atMs, untilMs]) => {
      const w = window as unknown as { __owStall?: { fired: number } }
      const state = (w.__owStall ??= { fired: 0 })
      const spin = (): void => {
        const end = performance.now() + stallMs
        while (performance.now() < end) {
          /* 占住主线程 */
        }
        state.fired++
      }
      if (after === 0) {
        const onEvent = (): void => {
          for (const type of types.map((t) => (t === 'pointerdown' ? 'click' : t))) window.removeEventListener(type, onEvent, false)
          spin()
        }
        // 动作发生在 click（pointerdown 之后 Playwright 紧接着 pointerup / click）：afterFrames 0 的「事件分发之后」按 click 算，才在 DOM 更新之后占住。
        for (const type of types.map((t) => (t === 'pointerdown' ? 'click' : t))) window.addEventListener(type, onEvent, false)
        return
      }
      const onInput = (): void => {
        for (const type of types) window.removeEventListener(type, onInput, true)
        let frames = 0
        const t0 = performance.now()
        const step = (): void => {
          // `afterMs` > 0：事件之后第一个晚于该毫秒数的帧里占住（按时间不按帧数）；否则按帧数。
          if (atMs > 0 ? performance.now() - t0 < atMs : ++frames < after) return void requestAnimationFrame(step)
          spin()
          // `untilMs` > 0：之后每一帧都占，直到事件之后这么多毫秒（一段持续的慢帧期，不是单个长帧）。
          if (untilMs > 0 && performance.now() - t0 < untilMs) requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }
      for (const type of types) window.addEventListener(type, onInput, true)
    },
    [ms, afterFrames, [...on], afterMs, untilMs] as const,
  )
}
