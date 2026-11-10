// 18b 块 B6（票面「范围追加 D329」；设计 notes-05 §2 块 B6）：什么时候把音符容器搬进代理层（盖在判定文字之上），什么时候搬回。纯函数。
//
// 官方出处（`pinned-b11b274d`，路径相对 osu.Game.Rulesets.Taiko/）：
//   - UI/TaikoPlayfield.cs:168 topLevelHitContainer（ProxyContainer）挂在判定文字容器（:157）之后，所以代理出去的内容盖在判定文字之上。
//   - Objects/Drawables/DrawableHit.cs:163-166 Idle → UnproxyContent()；:173-175 Hit → ProxyContent()。
//     fetched-fc819e0 的同一方法在 :176-184 对「命中动画关」提前 break，所以关开关时命中不代理（:187 才 ProxyContent）。
//   - Objects/Drawables/DrawableSwell.cs:26 ring_appear_offset = 100；:187-190 Time.Current >= StartTime − 100 → ProxyContent()，否则 UnproxyContent()。
//   - 鼓卷不代理：taiko 目录里只有 DrawableHit.cs:175 与 DrawableSwell.cs:188 两处 ProxyContent() 调用（git grep 证实）。
//   - 代理内容的透明度仍沿原物件的父链相乘（osu-framework `Drawable.cs:1640`、`:1651`、`Drawable.ProxyDrawable.cs:84-111`），
//     所以失败时物件层的淡出对代理出去的内容同样生效（D329 的正文）。这一点由渲染器的 alpha 相乘实现，本文件不管。

/** 摇铃环在起始前多少毫秒开始代理（DrawableSwell.cs:26 ring_appear_offset）。 */
export const SWELL_RING_APPEAR_OFFSET_MS = 100

/** 鼓卷永不代理（taiko 里没有对它调用 ProxyContent）。 */
export const DRUM_ROLL_PROXIED = false

export interface HitProxyState {
  /** 音符是否已判定（ArmedState 不为 Idle）。 */
  readonly judged: boolean
  /** 判定结果是否为命中（Great、Ok 等；漏判为 false）。 */
  readonly isHit: boolean
  /** 设置 `taikoHitAnimations`（fetched-fc819e0 DrawableHit.cs:176）。 */
  readonly hitAnimations: boolean
}

/**
 * 命中音符是否在代理层：已判定、命中、且命中动画开着。回到 Idle（判定被撤销）或漏判时搬回物件层。
 */
export function hitShouldBeProxied(state: HitProxyState): boolean {
  return state.judged && state.isHit && state.hitAnimations
}

/** 摇铃的环是否在代理层：到达 S − 100 ms 起（DrawableSwell.cs:187-190）。 */
export function swellShouldBeProxied(trackTimeMs: number, startMs: number): boolean {
  return trackTimeMs >= startMs - SWELL_RING_APPEAR_OFFSET_MS
}
