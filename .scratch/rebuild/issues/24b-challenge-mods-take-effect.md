# 24b：四个可勾选却无效的 mod 真正生效——Muted / Autopilot / Alternate / Single Tap（追加票）

**Status:** done

**阻塞于**：24、25b、22b（同在接线波，串行在它之后）、26b+28b（`Gameplay.svelte` / 输入 / 音频此刻归修复轮）。
**性质**：追加票，接线波（第 4.5 批）。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U4 / U5 / U6 / U7。

⚠️ **22 号票明文禁止"面板里可勾选却完全无效的 mod"**——这四个现在正是这样。

## 现状（审计方证据；开工第一步对着提交后的树逐条复核）

| mod | 模块 | 现状 |
| --- | --- | --- |
| **MU** Muted（四模式） | `src/mods/mutedVolume.ts` | 无人 import；音乐音量从不随连击变化，打击音不被压低，没有节拍器（全仓 `metronome` 零命中） |
| **AP** Autopilot（osu） | `src/mods/autopilotCursor.ts` | 无人 import；光标不会自己动，玩家仍能移动光标。模块头说"等 25 号票生成器"——生成器早已存在（`generateAutoplayFrames`） |
| **AL** Alternate / **SG** Single Tap（osu） | `src/mods/inputBlockingGate.ts` | `createAlternateGate` / `createSingleTapGate` 零调用点；同键连按 / 交替按从不被拦。模块头说"没有按键身份"——25b 之后 `InputCapture` 已经上报 `leftButton` / `rightButton` |
| **SG** Single Tap（taiko） | `src/mods/taikoSingleTapGate.ts` | 无人 import；交替 don/kat 从不被拦 |

## 官方出处（审计方给出，实现方复核）

| 事实 | 出处 |
| --- | --- |
| MU：`ApplyToTrack` 加音量调整；节拍器 `MetronomeBeat` + 对 `drawableRuleset.Audio` 的调整；连击变化时 `TransformBindableTo(…, 500, OutQuint)` | `osu.Game/Rulesets/Mods/ModMuted.cs:61-63`、`:66-79`、`:82-93` |
| AP：按帧逼近移动光标；`inputManager.AllowUserCursorMovement = false`，点击仍由玩家负责 | `osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs:43`、`:61-65` |
| AL / SG（osu）：非游玩区间、`Update` 重置、`checkCorrectAction`、`InputInterceptor` 拦截 | `osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:43,65,76,102-113`；`OsuModAlternate.cs:21`；`OsuModSingleTap.cs:21` |
| SG（taiko） | `osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:53,76,84,112-123` |

## 要建什么

1. 四个 mod 各自按官方形状接进游玩：MU 作用在音乐轨与游玩音效上（**不许影响判定时钟**），含节拍器；AP 由 autoplay 帧驱动光标、屏蔽玩家移动光标；AL / SG 作为输入门挡在判定之前，非游玩区间放行，seek（26b）后门状态重置。
2. **回放必须忠实**：录回放时被门拦下的按键不能出现在回放里（或按官方的回放语义处理——去查），开 AP 录的回放重看时光标轨迹一致。
3. 节拍器的声音**自绘合成**（不许用 `ppy.osu.Game.Resources` 的任何音效名）。

## 验收条件

1. 单测：MU 在连击 0 / 中间值 / 达到 `MuteComboCount` 时音量为官方公式的绝对值，过渡 500 ms OutQuint；关闭"影响打击音"时效果总线不变。
2. 单测：AL 下同键连按第二下被拦、交替放行；SG 下交替被拦、同键放行；非游玩区间（break、谱面前后）放行——按官方 `nonGameplayPeriods` 的边界断言。taiko SG 同理（大音符的例外按官方）。
3. 单测：AP 下光标位置等于 autoplay 帧在该时刻的官方插值结果；玩家的 pointermove 不改变光标。
4. 🔴 **端到端，从真实入口出发**（每个 mod 至少一条）：选歌页勾上 → 开始 → 真实键盘 / 鼠标输入 → 断言可观测的效果（AL 下同键连打的判定数、AP 下光标自己到达圆圈、MU 下音乐增益随连击变化的读数）。**接线拔掉时必须红。**
5. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为；门的边界与 MU 公式只认源码。
- 不许写"怎么错都是绿"的断言。
- 素材版权：节拍器音效自绘。

## 追加（2026-09-14 leader 收尾）：被 AL/SG 拦下的按下，**不**再吞掉对应的松开

修复轮曾加过一个「欠账计数」：AL/SG 每拦下一次 `'down'` 就记一笔，下一次 `'up'` 到达时吞掉它，
理由是「回放不该看到没有 down 的 up」。**复核轮证伪，leader 已删除这段逻辑**：

1. **与官方相反**：`InputBlockingMod.cs:113-116` 的 `InputInterceptor.OnReleased` 是空方法体——官方只拦按下、不拦释放。
2. **会造成键卡住**：`InputCapture.ts:289` 的 `'up'` 只在所有点击动作都松开时发一次、且**不带 `actionId`**，
   重叠按键时被吞掉的会是**合法 down 的那次 up**；`OsuRuleset.ts:844` → `CursorTrack.recordUp` 的
   `downIntervals` 区间永不闭合，整局剩下的滑条都被当成一直按住。
3. **零断言**：复核方在服务器副本上把这段改成 `if (false)`（grep 证明 sed 生效）后，5 条端到端全绿。

删除后云端重跑 `tests/24b-challenge-mods.spec.ts`：**5 passed（38.1 s，`OW_E2E_GPU=1`，槽位 leader24b）**。

**仍然欠的**（暂停时的真实状态）：
- 「孤儿 up」本身没有专门的断言守着。要改这条行为，先回参照树找出官方对应处置，不要凭「回放忠实」推断。
- MU 的打击音压低与节拍器只有单测，真实入口下一次都没被观测过（复核方 `leftUnwired` 第 1 条）。
- `mutedVolume.ts` 头注释末尾仍写「接线细节见报告」（审计 U4–U7 点名的措辞），且它说 clamp 在
  `AudioManager.setVolumes`，实际这条路径的 clamp 在 `AudioClock.rampVolumeToCurve`。措辞问题，不影响行为。

## 追加（2026-09-16 leader）：24b 收尾票（24bc）结论

收尾票走完「实现 → 核实 → 3 轮修复 / 复核」（sonnet 实现与修复、opus 核实），上一节列的欠账处理如下：

- **MU 的打击音压低与节拍器**：从真实入口观测到位——端到端读打击音总线与节拍器总线的目标增益、节拍器实际发声次数，以及两条总线真正接上音源的次数（`SamplePlayer` 的 `#connectHitSoundDimBus` / `#connectMetronomeBus` 是唯一入口）。复核方做的「调用点拔掉」「绕开总线直连 effectGain」两类云端变异都被新断言杀掉。
- **负增益夹紧（真缺陷，已修）**：MU 连击超过阈值时 `mainVolumeAdjust` 为负；Web Audio 负增益会反相出声。音乐轨曲线此前送进增益节点时同样没有夹紧（复核方用变更前的代码确认）。现在音乐轨、打击音总线、节拍器总线三处都夹到 [0, 1]，单测断言喂给 AudioParam 的实际值，副本变异证红。
- **孤儿 up**：被拦下按下之后的释放不再被吞（2026-09-14 已删吞 up 逻辑），新增端到端直接断言门确实拦下（`__owInputBlockingGateBlockedCount`）且光标按住状态随释放正确关闭。
- `src/mods/mutedVolume.ts` 头注释：删掉「接线细节见报告」，clamp 位置改为实际位置；官方出处行号按复核方意见改正。
- **未关、转追加票 24c**：复核方三轮一致确认的 parity 偏差——官方被 SG / AL 拦下的按下仍计入 `PressedActions`（滑条跟随、转盘都读它），本仓拦下即 `return`。修复需要按键级的按住状态模型，超出收尾范围，见 [24c](24c-blocked-presses-still-held.md)。

证据：末轮复核 `npm run check` 退出 0、单测 1579 全过；leader 提交前在云端（`OW_E2E_GPU=1`）复跑 `tests/24b-challenge-mods.spec.ts` 与 `tests/24bc-muted-hitsound-orphan-up.spec.ts`，结果见提交信息。报告 `.tmp/24bc-report.md`（本机，不进库）。
