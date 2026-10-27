// 27-1：回放失败的门。照官方 `osu.Game/Screens/Play/ReplayPlayer.cs` 的 `CheckModsAllowFailure()`
// （pinned-b11b274d，`:55-70`）：
//   - autoplay 直接交给普通判据（`:58-59`）；
//   - 其余回放只有「处理到的时刻 ≥ 最后一帧的时刻」才允许失败（`:66-67`），否则不允许（`:69`）；
//   - 最后一帧的时刻取自 `Score.Replay.Frames.LastOrDefault()?.Time`（`:152`）。没有帧时为 null，
//     C# 里 `double >= double?` 在 null 上恒为 false（`:66`），所以没有帧的非 autoplay 回放永不失败。
//
// **「处理时刻」不是音频时钟**（27 票面裁定第 1 条）：官方读的是主时钟，大跨度前跳时追帧途中处理的
// 判定会被当成「帧已用完」，失败会提前到帧用完之前。这里由调用方传入「让 HP 归零的那次判定被处理时的
// 谱面时刻」，失败时刻因此与「怎么到达这里的」无关（故事 270 才成立）。

/** 回放最后一帧的谱面时刻（ms）；没有帧时为 `null`。帧按 `timeMs` 升序（`src/replay/types.ts:36`，
 *  `codec.ts` 解码时校验），取末元素即官方的 `LastOrDefault()`。 */
export function replayLastFrameTimeMs(frames: readonly { readonly timeMs: number }[]): number | null {
  if (frames.length === 0) return null
  return frames[frames.length - 1]!.timeMs
}

/** 这次判定被处理的时刻，回放是否允许失败。`processedAtMs` 是那次判定被处理时的谱面时刻，不是音频时钟。
 *  返回 `true` 只表示门没有拦住；是否真的失败仍由普通判据（HP ≤ 0）决定。 */
export function replayMayFailAt(input: {
  readonly autoplay: boolean
  readonly lastFrameTimeMs: number | null
  readonly processedAtMs: number
}): boolean {
  // autoplay：允许，交给普通判据（ReplayPlayer.cs:58-59）。
  if (input.autoplay) return true
  // 没有帧：永不允许（C# 里 `CurrentTime >= null` 为 false，:66）。
  if (input.lastFrameTimeMs === null) return false
  // 帧用完之后才允许（:66-67）；恰好等于最后一帧的时刻也算用完。
  return input.processedAtMs >= input.lastFrameTimeMs
}

/**
 * 27-2：挂在 `HealthProcessor` 上的回放否决（`loadBeatmap` 的 `failVeto` 选项）。非 autoplay 回放用它；
 * autoplay 不挂（普通判据，见 `replayMayFailAt`）。`frames` 是这份回放的帧，最后一帧的时刻在挂钩时读一次。
 */
export function replayFailVeto(frames: readonly { readonly timeMs: number }[]): (processedAtMs: number) => boolean {
  const lastFrameTimeMs = replayLastFrameTimeMs(frames)
  return (processedAtMs) => replayMayFailAt({ autoplay: false, lastFrameTimeMs, processedAtMs })
}
