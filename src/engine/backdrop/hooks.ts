// 36c 2a：测试钩子的注册函数。沿用仓库惯例（`window.__owXxx = () => …`，卸载时 `delete`），
// 差别只在于把「挂 / 摘」收成一个会还原的函数，`host` 默认是 `globalThis`（浏览器里就是 `window`，node 单测里是 `globalThis`）。
//
// 摘钩子时只在它**仍然是自己挂上去的那个函数**时才删——重开一局时新的 Gameplay 先挂、旧的后摘，
// 无条件 `delete` 会把新挂的也摘掉（`Gameplay.svelte` 里其余钩子同样有这个先后问题，这里一并避免）。

import type { BackdropState } from './Backdrop.ts'

export interface HookHost {
  [key: string]: unknown
}

export function registerHook(name: string, fn: unknown, host: HookHost = globalThis as unknown as HookHost): () => void {
  host[name] = fn
  return () => {
    if (host[name] === fn) delete host[name]
  }
}

/** 写入型钩子的载荷：只改 dim / 模糊的目标，`null` 清掉覆盖、回到产品自己的取值。 */
export interface BackdropVisualOverride {
  dim?: number
  blurSigma?: number
}

export interface BackdropHookTarget {
  getState(): BackdropState
  /** 设置覆盖（D155：低 dim 在产品里没有入口，测试只能靠它）；`null` 取消。 */
  setVisual(override: BackdropVisualOverride | null): void
}

export const BACKDROP_STATE_HOOK = '__owBackdropState'
export const BACKDROP_SET_VISUAL_HOOK = '__owSetBackdropVisual'

export function registerBackdropHooks(target: BackdropHookTarget, host?: HookHost): () => void {
  const offState = registerHook(BACKDROP_STATE_HOOK, () => target.getState(), host)
  const offSet = registerHook(BACKDROP_SET_VISUAL_HOOK, (override: BackdropVisualOverride | null) => target.setVisual(override), host)
  return () => {
    offState()
    offSet()
  }
}
