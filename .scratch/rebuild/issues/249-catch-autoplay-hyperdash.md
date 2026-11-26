# 249：catch Autoplay 遇到超级冲刺就接不住，画面停住

**Status:** done

**类别**：bug（高） · **区域**：catch 自动游玩生成器
**来源**：2026-11-19 模块级复查 D-N1，见 `.scratch/rebuild/audit-2026-11-19/D.md`，证据在 `<repo>/.tmp/recheck-2026-11-19/D/`。

## 现象

`src/replay/autoplay/catch.ts` 生成的是相对动作帧，即按下或松开 moveLeft / moveRight。它按匀速冲刺推算接盘位置，不处理超级冲刺。遇到超级冲刺时，`CatchRuleset` 会精确收位，生成器心里的位置却和实际不一致，后面每个物件都跟着偏。

官方 `osu.Game.Rulesets.Catch/Replays/CatchAutoGenerator.cs`（`:61-68` 及整个文件）的帧带接盘的绝对位置：
- 不可能的跳跃直接 `addFrame(h.StartTime, h.EffectiveX)`；
- 超级冲刺先 `addFrame(StartTime − timeAvailable, lastPosition)`，再 `addFrame(StartTime, EffectiveX)`。

官方 `ReplayPlayer.cs:55-59` 规定，Autoplay 只在谱面人类不可能通过时才失败。

## Agent Brief

**Category:** bug
**Summary:** 照官方 `CatchAutoGenerator` 移植 catch Autoplay 的生成逻辑，包括帧格式。若本仓 catch 回放帧格式与官方 `CatchReplayFrame`（带 Position）不同，按官方补齐位置字段，并让 `CatchRuleset` 的回放输入按位置驱动接盘，对齐官方 `CatchFramedReplayInputHandler`。要写明与现有回放文件和导入的 `.osr` 的兼容性：官方 `.osr` 的 catch 帧本来就带 x。

先红：
- 单测：用演示谱面与一份含超级冲刺的合成谱面，生成器加 ruleset 推进到底，全接、不失败；
- spec：浏览器里演示 catch 的 Autoplay 跑过 21.5 s 不停、不出现失败浮层。
**Acceptance criteria:**
- [ ] 两个先红改前红、改后绿。
- [ ] catch 相关单测与 spec（catch 系、22g 自动模式、25e、replay 系）远端全绿；`npm run check` 退出 0。
- [ ] 报告写明帧格式与 `.osr` 兼容性的处理。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `fe5f28d1`。c-catchauto 做完，并入 fe5f28d1（check 9864/9864）。catch Autoplay 改为照官方生成带绝对位置的帧，演示谱面全接、不再 20.5 s 失败；旧回放路径不变。leader 认可两处取舍：按时间序遍历物件（官方按嵌套序、重叠时跳过）；catch 位置帧不算逐帧步进重要事件（对齐官方 IsImportant）。报告 close-2026-11-14/c-catchauto.md。
