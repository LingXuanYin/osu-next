# 25e：回放与自动游玩时的按键视觉反馈照官方（taiko 鼓面闪光起）（追加票）

**阻塞**：**18e**（鼓面闪光的入口 `flashDrum(action, trackTimeMs)` 由它建，同改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`）；**16c**（`Gameplay.svelte` 串行链）。
**性质**：功能 parity（观感）。**起因**：18e 第一段第二次补做时实现方报出，leader 回源核实（2026-10-19，DEBTS D252）。

## 现象

- 本仓的鼓面闪光只挂在渲染器 `attachInput` 的按键处理里。
- 回放与自动游玩时，`src/replay/patch.ts` 的 `attachPlaybackPatch` 把真实输入静音，回放播放器直接喂 ruleset。渲染器收不到这些动作，看回放时鼓面不闪。
- 其它模式由按键驱动的视觉（例如 mania 的键位高亮）在回放时是否同样不响应，没有核实，开工时逐模式查。

## 官方（leader 已核，`pinned-b11b274d`）

- 回放载入时，`DrawableRuleset.SetReplayScore` 给 `RulesetInputManager` 装上 `ReplayInputHandler`（`osu.Game/Rulesets/UI/DrawableRuleset.cs:307-320`）。此后 `UseParentInput = false`，输入源换成回放帧（`osu.Game/Rulesets/UI/RulesetInputManager.cs:107-126`）。
- 回放帧里的动作经同一个 `KeyBindingContainer` 触发按下与松开（`:87-90`）。鼓面的两个半鼓是 `IKeyBindingHandler<TaikoAction>`（`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonInputDrum.cs:108`、`:195-218`），所以回放时照样闪。自动游玩也是先生成一份回放，再走这条路。

## 要建什么

1. 回放与自动游玩注入的每个动作，经真实输入的同一入口触发渲染器的按键反馈。taiko 先做鼓面；其它模式逐个核实，官方有的照做，官方也没有的写明出处。
2. 只做视觉反馈，不改判定：回放的判定仍走既有路径，不能因为多了一条入口而重复判定或重复发声。

## 验收

1. 端到端：taiko 自动游玩时，钩子读到鼓面被敲的那一象限 alpha 随注入的动作升降；回放期间真实输入仍被静音（既有 spec 不红）。
2. 拔线：注入的动作不进反馈入口，红。
3. 逐模式核实的结论写进报告，有缺口的照做或登记。
4. 视觉循环至少 3 轮，包括自动游玩中的鼓面闪光帧。
5. `npm run check` 退出 0；关票时核销 D252。

## 第一阶段派发（2026-10-30，leader）

- 阻塞的 18e 已于 2026-10-21 关票，16c 已于 2026-10-20 关票，本票开工。
- 只读：官方规则表（逐模式的按键视觉与回放时的行为）、本仓现状（回放注入路径、各模式反馈挂在哪）、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/25e/`。[brief](../lane-reports-2026-10-01/25e-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。四个模式的渲染器与 `Gameplay.svelte` 都有在制分支，先后在审查时排。
