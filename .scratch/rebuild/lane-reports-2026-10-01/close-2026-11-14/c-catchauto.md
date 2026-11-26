# c-catchauto（收尾批次，2026-11-19）：249

分支 `impl/c-catchauto`，基于集成分支 <pruned>，交付前并入 f1f30101。证据在同名子目录 `c-catchauto/249/`。

## 249 catch Autoplay 遇到超级冲刺接不住

**核对**：brief 成立。官方 `CatchAutoGenerator.cs`（pinned-b11b274d）逐帧带接盘的绝对位置（`:61-68`：不可能的跳跃直接 `addFrame(StartTime, EffectiveX)`，超级冲刺先 `addFrame(StartTime - timeAvailable, lastPosition)` 再 `addFrame(StartTime, EffectiveX)`）；`CatchFramedReplayInputHandler.cs:24` 在相邻两帧之间线性插值接盘位置，`CatcherArea.cs:88-91` 有回放位置就不积分按键。本仓旧生成器 `src/replay/autoplay/catch.ts` 只发相对动作（`moveLeft` / `moveRight` / `dash`），按匀速冲刺推算位置；超级冲刺时 `CatchRuleset` 把接盘精确收在目标位置，推算位置与实际脱节。单测复现：合成谱面（43.5 s，119 个物件，3 个超级冲刺）`hasFailed === true`（`249/red-unit.txt`）；远端浏览器里 22 s 读到 `hasFailed === true`（`249/red-remote.txt`）。

**本仓回放帧格式与官方的差别**：`src/replay/types.ts` 的帧是 `applyInput` 的实参，不是官方的 `CatchReplayFrame`（Position / Dashing / Actions）。但 `CatchRuleset.applyInput` 已经认 `{ action: 'position', x, timeMs }`（22g，Relax 的鼠标位置，同一条 `moveInputLog` / `seekTo` 重放路径），所以不新增帧类型，只给位置事件补一个可选字段：

- `glideTo?: { x, timeMs }`：下一个位置帧。带它时接盘位置从 (x, timeMs) 线性滑向 (glideTo.x, glideTo.timeMs)，到点停住，直到下一个位置事件接手（= 官方 `Interpolation.ValueAt` 在 StartFrame / EndFrame 之间，`osu-framework/Utils/Interpolation.cs:334-350`）。不带它（Relax、旧回放）行为不变。
- 不用 `setReplayLookahead` 那条路（osu! 光标走的）：滑动信息跟着事件本身进 `moveInputLog`，`resyncCatcherPosition` 与 `seekTo` 的 60 Hz 尾巴不需要知道回放的下一帧，seek 一致性不依赖调用方。

**做法**：
- `src/replay/autoplay/catch.ts` 重写：`generateAutoFrames` 逐行照官方 `GenerateFrames` / `moveToNext`（已在范围内、不可能的跳跃、超级冲刺、先冲刺再走、纯走五个分支，`BASE_WALK_SPEED` / `BASE_DASH_SPEED` 同官方）；帧再展开成「position 事件（带 glideTo）」加「动作集合变化的 dash / moveLeft / moveRight 按下松开」（官方帧 `Actions`：Dashing → Dash，位置比前一帧大 / 小 → 前一帧加 MoveRight / MoveLeft，`CatchReplayFrame.cs:24-40`），动作只供按键计数器 / 按键叠层显示，不驱动位移。
- `CatchRuleset`：`glide` 状态；`moveCatcher`（直播推进）与 `resyncCatcherPosition.moveSegment`（seek 重放）有 glide 就取线性位置，不积分按键；超级冲刺越界收位抽成 `snapToHyperDashTarget`，两条路径照旧在位置更新之后执行（官方 `Catcher.Update` 在 `CatcherArea.Update` 之后）；`seekTo` 的尾巴应用 position 事件时一并恢复 glide。
- `stepFrameEvents.ts`：catch 的位置帧是移动，不算逐帧步进的重要事件（官方 `CatchFramedReplayInputHandler.IsImportant` = `Actions.Any()`）。改前每个 catch 帧都算重要事件，Relax 录下的鼠标位置帧也是；这是行为变化，Relax 回放的逐帧步进会少停在每个鼠标位置上。

**帧格式与 `.osr` 兼容性**：
- 本仓回放是内部 JSON 格式（`src/replay/types.ts` 头注释：不导入不导出 `.osr`；`git grep -i osr -- src` 没有 `.osr` 的读写处），所以没有 `.osr` catch 帧的读写代码要改。
- 已存的回放：真人局 catch 回放只有 `moveLeft` / `moveRight` / `dash` 事件，Relax 回放有无 `glideTo` 的 `position` 事件；两者的重放路径逐字不变（`glide` 为 null 就是原来的积分 / 设一次位置）。`REPLAY_FORMAT_VERSION` 不动，`glideTo` 是可选字段，旧读取方不认识它只会把位置帧当成「设一次位置」。
- 将来若做 `.osr` 导入：官方 catch 帧本来就带 x（`LegacyReplayFrame.Position.X`）和 Dash（`ReplayButtonState.Left1`），导入时每帧映射成一个 position 事件（x，glideTo = 下一帧）加 dash 按下 / 松开，就是本票 autoplay 用的同一形状；导出反过来采样 `catcherX`。

**与官方帧序列的差别**：
1. 官方按 `Beatmap.HitObjects` 顺序、每个物件后接嵌套物件逐个 `moveToNext`；这里遍历按时间升序的 `objectStates`（已含嵌套物件）。物件重叠（嵌套物件晚于下一个顶层物件）时官方遇 `timeAvailable < 0` 直接跳过，这里按时间序不会出现，不会更差。
2. 官方 `Frames.Add` 不排序；个别组合（相邻物件相差不到 1 ms 且需冲刺）会让「StartTime - timeAvailable + 1」晚于后一帧，这里把帧时刻夹到不早于上一帧，`ReplayPlayer` 要求升序。
3. 官方动作靠键位事件的逐帧 `ReplayState`，这里 `dash` / `moveLeft` / `moveRight` 只在集合变化时发按下 / 松开（按键计数器只数新按下，官方同款）。

**先红**（`249/`）：
- 单测 `src/replay/autoplay/catch.test.mts` 两条新用例：合成谱面全接且不失败；合成谱面（x=20 @ t，x=490 @ t+150，x=300 @ t+700，重复 5 组，超级冲刺后精确收位到 490，旧生成器推算位置错开）。旧 `catch.ts` 下 2 过 2 败（`red-unit.txt`），新实现 4 / 4。
- spec `tests/249-catch-autoplay-hyperdash.spec.ts`：合成谱面开 AT，谱面时间走过 22 s 时 `hasFailed` 为假、miss 数 0、没有失败指示，整局走完结算页准确率 100.00%。远端（临时分支 `impl/c-catchauto-red`，0b34f3d8，只含用例）红在 `22 s 时不应失败 Expected false Received true`（`red-remote.txt`）；本机改后绿。

**新增单测** `src/modes/catch/CatchRuleset.glide.test.mts`：线性滑动与到点停住、不带 glideTo 的位置事件原样、滑动中按键不积分、夹取与朝向、合成谱面上 `seekTo(M)` 与从零推进到 M 的接盘位置 / 成绩 / 超级冲刺状态逐项一致（8 个 M，含 16 429 ms 的超级冲刺与终点）。把 `resyncCatcherPosition` 里的 `this.glide = event.glide` 注释掉，这条红（已验证后还原）。`CatchRuleset.input.test.mts` U1 改成只对按键帧核对通知，位置帧不发通知。`stepFrameEvents.test.mts` 加一条。

## 验证

- `npm run check` 退出 0，单测 9864 / 9864（`249/check-tail20.txt`），合并 f1f30101 之后。
- 本机 e2e：`node tools/local/e2e.mjs c-catchauto 42690 --gpu tests/249-catch-autoplay-hyperdash.spec.ts`，1 passed。
- 远端回归（提交 dcb074b1，RTX 4090 D）：第一批 249、22g、25e、27-2、27-3 watch-controls、27-3d、24c、24e、47s 共 46 passed；第二批 48l、27-3 seek-budget、22e、39c、19b、19h、25d、48u、44d 共 72 passed；0 败（remote-reg-1.txt、remote-reg-2.txt）。
- 本票不改任何 `.svelte` / CSS，无 impeccable、截图项。

## 受影响面

`generateCatchAutoplayFrames` 的使用方：游玩屏 AT / Cinema（catch 谱面）、`src/replay/**` 的往返 / 重放单测、`CatchRuleset.input.test.mts`、`liveRecordPlaybackFidelity.test.mts`；`CatchRuleset` 的 `moveCatcher` / `resyncCatcherPosition`（直播推进、seek、Relax）。e2e：22g、25e、27-2、27-3、27-3d、24c、24e、47s、48l、27-3 seek-budget、22e、39c、19b、19h、25d、48u、44d。
