# 24c：被 SG / AL 拦下的按下，仍应计入「按住」状态（追加票）

**Status:** done

**阻塞于**：24b。
**性质**：追加票，parity 修复。**起因**：24b 收尾票（24bc，2026-09-16）三轮对抗性复核一致确认、修复方判为超出收尾范围的偏差 m4。

## 现状（复核方证据；开工第一步对着当前树复核，行号可能已漂移）

- `src/screens/Gameplay.svelte` 约 429–442 行：`inputBlockingGate.checkAction(...)` 判定拦截后直接 `return`——被拦下的按下**不进入**按住状态（`CursorTrack` 的 `downIntervals`）。
- 同文件约 219–225 行与 426–429 行的注释称「镜像官方」，**对按下一侧不成立**。
- 已有测试钩子：`__owInputBlockingGateBlockedCount`（门真的拦下时自增）、`__owOsuCursorIsDownAt(timeMs)`。

## 官方出处（复核方引用，实现方必须用 `git show <pin>:<path>` 逐行复核）

| 事实 | 出处 |
| --- | --- |
| 拦截只发生在按下事件的分发上，释放不拦 | `pinned-b11b274d:osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs` 约 111–117 行（`InputInterceptor.OnPressed` / 空的 `OnReleased`） |
| 按下在分发给子 Drawable **之前**就加入 `pressedActions` | `pinned-framework-2026.629.0:osu.Framework/Input/Bindings/KeyBindingContainer.cs` 约 327–341 行（`PropagatePressed`） |
| 滑条跟随读 `PressedActions` | `pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs` 约 255–270 行（`updateTracking`） |
| 转盘同样读按住状态 | `pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSpinner.cs` 约 309 行 |

⚠️ 票面此前写过的路径 `osu.Game/Rulesets/Mods/InputBlockingMod.cs` 在钉住的树里不存在，实际在 `osu.Game.Rulesets.Osu/Mods/`。

## 偏离场景（目前是静态推理，尚无端到端复现）

SG 或 AL 下，全部松开后在滑条身体期间按下一个会被门拦下的键：官方仍计入 `PressedActions`、滑条继续跟随；本仓按住区间不打开，滑条 tick 判丢。

## 要建什么

1. 门只拦「参与判定的按下事件」，按住状态照常记录（按下与释放都记）——对齐官方「先加入 pressedActions、再分发」的顺序。
2. 预计涉及 `src/engine/InputCapture.ts`、`src/screens/Gameplay.svelte`、`src/modes/osu/OsuRuleset.ts`、`CursorTrack`（按当前树实际位置）。当前是单一合并的 down/up 布尔模型，做不到按键分别记，需要调整。
3. 改正上述两处「镜像官方」注释。

## 验收条件

1. 🔴 **端到端，从真实入口出发**：SG（以及 AL）下复现上面的偏离场景——断言滑条在该段仍跟随（tick 命中，绝对值断言），且门确实拦下了那次按下（`__owInputBlockingGateBlockedCount` 自增，前提断言）。**修复前必须红**（在服务器副本上用修复前的代码证明），修复后绿；拔线时红。
2. taiko SG 与其他模式不受影响：`tests/24b-challenge-mods.spec.ts`、`tests/24bc-muted-hitsound-orphan-up.spec.ts` 保持绿。
3. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为；门的边界只认源码。
- 不许写「怎么错都是绿」的断言。
