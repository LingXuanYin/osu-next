# 172：回放 / autoplay 输入没有在帧之间插值光标位置（官方线性插值）

**Status:** done

**类别**：bug（数值 parity：回放判定） · **区域**：回放输入 / osu! 判定
**来源**：167（c-auto3，2026-11-17）。autoplay 改成官方 60 Hz 帧之后，重度重叠的随机谱面有 19/300 比 8 ms 帧时更差：滑条尾附近没有帧，尾判定漏了。实现方判断这是官方帧列表本身导致的，leader 核对官方后发现还有一个差异没考虑到：

官方 `OsuFramedReplayInputHandler.CollectReplayInputs`（`osu.Game.Rulesets.Osu/Replays/OsuFramedReplayInputHandler.cs`）每次更新用 `Interpolation.ValueAt(CurrentTime, StartFrame.Position, EndFrame.Position, StartFrame.Time, EndFrame.Time)` 在前后两帧之间线性插值光标位置；`IsImportant` 是有按键的帧。本仓的回放 / autoplay 输入路径（`src/modes/osu/cursorTrack.ts`、`OsuRuleset.ts` 的回放喂入，用 git grep 找）没有找到等价的插值：两帧之间光标停在上一帧的位置。

## Agent Brief

**Category:** bug
**Summary:** 照官方在回放与 autoplay 的输入里，于前后两帧之间线性插值光标位置（含 `FramedReplayInputHandler` 对「重要帧」的处理：有按键变化的帧必须被精确经过）。这同时影响用户回放的重算判定，是数值 parity。
**Acceptance criteria:**
- [ ] 先红：两帧之间（例如间隔 16.7 ms、位移 100 px）的跟随判定读数按插值位置算的单测，对照官方 `Interpolation.ValueAt` 手算。
- [ ] 重跑 166 / 167 的随机谱面对拍（脚本见 `close-2026-11-14/c-auto2.md`、`c-auto3.md`）：67 之后变差的 19 张记录插值后的结果，写进报告。
- [ ] 12 组计分夹具判定与总分逐位不变（若变了，逐条对照官方说明原因）。
- [ ] `npm run check` 退出 0；回放相关 spec（27-*、22g、106、47s、47t、25e）在远端全绿。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `0f7e4e65`。c-interp 做完，并入 0f7e4e65（合并后 check 9729/9729）。光标照官方在相邻两帧间线性插值（OsuFramedReplayInputHandler.cs:24）；原因是 ReplayPlayer.advanceTo 先推时间再施加帧，判定读到的光标总停在上一帧。重要帧逻辑官方仅 FrameAccuratePlayback 打开时生效，游戏内无处打开，不改。167 变差的 19 张：11 张回到 166，5 张因 60 Hz 帧列表只跟最近物件不变（官方生成器同样行为），3 张因插值位置略出跟随区而变差（10 号探针 98.6 px > 98.34，光标背离 tick，推断官方同判，未跑官方验证）。范围外：同帧判定入账顺序 → 176。报告 close-2026-11-14/c-interp.md。
