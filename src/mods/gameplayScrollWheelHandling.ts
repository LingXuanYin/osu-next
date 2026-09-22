// 32b 号票：滚轮锁音量——官方 `osu.Game/Screens/Play/GameplayScrollWheelHandling.cs`
// （`pinned-b11b274d`，逐行核对，`OnScroll()` 正文）：
//
//   protected override bool OnScroll(ScrollEvent e)
//   {
//       if (gameplayClock.IsPaused.Value)
//           return base.OnScroll(e);
//       if (mouseWheelDisabled.Value && !e.AltPressed)
//           return true;
//       return base.OnScroll(e);
//   }
//
// ⚠️ 类头注释原文写"only allow during break time or when holding alt"，但**实际代码只判
// `gameplayClock.IsPaused` 与 `e.AltPressed` 两个条件，没有单独判 break time**——本仓照"代码是
// 真值来源，注释可能过期"的既有原则（CLAUDE.md"不许凭合理推断写官方行为"的反面：这里恰好是
// "官方文档注释与官方代码本身不一致时，以代码为准"），只镜像代码的两个判据，不额外加一个
// 代码里不存在的 break-time 分支。（若 `IGameplayClock.IsPaused` 在 break 期间也恰好为真，
// 那是"break 期间 clock 暂停"这件事本身的副作用，不是本函数需要单独识别的第三个条件。）
//
// 本仓 `SETTINGS_SCHEMA.gameplayScrollLocksVolume`（语义取反：`true`=锁定，镜像官方
// `MouseDisableWheel`）与官方 `mouseWheelDisabled` 是同一个布尔，见 `schema.ts` 头注释。

/** 纯判据：这次滚轮事件是否应该被当作"调音量"处理。`isPaused` 优先——暂停中恒放行，
 *  不管 `locksVolume`/`altPressed`（官方第 1 条判据，早于第 2 条锁定检查返回）。 */
export function shouldAllowGameplayScroll(locksVolume: boolean, isPaused: boolean, altPressed: boolean): boolean {
  if (isPaused) return true
  if (locksVolume && !altPressed) return false
  return true
}
