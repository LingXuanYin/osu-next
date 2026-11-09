# 38g：游玩与结算期间锁住点唱机换曲（追加票）

**Status:** done

**阻塞**：**43s**（同改 `App.svelte`）。
**性质**：功能 parity。**起因**：DEBTS **D169**（2026-10-15 leader 裁定 43s 时发现）。

## 现象（读码，未实测）

- 结算页照常显示工具栏：`src/App.svelte:552` 只在游玩和 Intro 时隐藏它。
- 点唱机浮层的上一首 / 下一首只在队列为空时禁用（`src/shell/JukeboxPopover.svelte:60`、`:72`），列表项照常可点（`:95`）。
- 结果是：在结算页可以换曲，回到选歌页时点唱机手里的已经不是刚打的那份谱面。

## 官方

- `osu.Game/Screens/Play/PlayerLoader.cs:61`、`osu.Game/Screens/Ranking/ResultsScreen.cs:45`：`DisallowExternalBeatmapRulesetChanges => true`。这类屏幕在当前时禁用全局 `Beatmap`（`osu.Game/Screens/OsuScreen.cs:91`、`:126-137`）。
- `osu.Game/Overlays/MusicController.cs`：`prev()`（`:244`）与 `next()`（`:348`）在 `beatmap.Disabled` 时直接返回，不换曲。
- `osu.Game/Overlays/NowPlayingOverlay.cs:416-425`：`beatmap.Disabled` 时上一首、下一首、列表按钮禁用；播放 / 暂停只看 `AllowTrackControl`，仍可用。
- 合起来是一条不变量：官方进游玩时音轨就是被玩的那份，直到回到选歌页都不会变。43s 修了「开始」这一侧（先选中再开始），本票补上游玩与结算这一侧。

## 要建什么

1. 规则表，逐条带出处：哪些屏幕禁用全局选中；禁用期间哪些操作无效、哪些仍可用。Player 本身有没有声明，还是靠 PlayerLoader 的租约覆盖，要核实。
2. 锁放在点唱机层，以后 38f 的全局热键自动遵守。`App.svelte` 在游玩与结算期间上锁，浮层按钮照官方禁用。
3. 不改 38e 的暂停语义。

## 验收条件

1. 端到端：在结算页打开点唱机浮层，上一首 / 下一首 / 列表不可用，播放 / 暂停可用；回到选歌页后恢复可用。现状下必须红。
2. 单测：锁住时 `next()` / `prev()` / `play(id)` 不换曲。
3. 变异（在 `mut-copy` 副本里做）：去掉锁，第 1、2 条必须红。
4. 回归：`tests/38c-jukebox-next-plays.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`、`tests/05b-*.spec.ts`、`tests/43s-songselect-return-jukebox.spec.ts`；`npm run check` 退出 0。
5. 关票核销 D169。

## 端口块

**42050–42059**（`node tools/local/e2e.mjs 38g 42050 --gpu tests/<spec>`）。

## 裁定（2026-10-15，leader，审第一阶段报告后）

本节优先于上文与它冲突的写法。第一阶段只读、不改文件，报告是实现方的回复文本，正式报告由 leader 关票时落盘。

1. **认可第一阶段的设计。** 包括：
   - 规则表：`Player` 本身不声明租约，与 PlayerLoader 共用一份。leader 用 `git show` 核过，`Player.cs` 里 0 处声明。结算页也沿用同一份租约。
   - 锁放在点唱机层，用一个布尔，只有 `App` 持有。
   - 取锁：`handleStart` / `handleWatch` 一进入就取，在 `screen = play` 之前再取一次。
   - 还锁：`handleBackToSelect` 在 await 之后、赋值之前还；`handleToolbarHome` 在赋值之前还。
   - 守卫加在 `play(id)` 第一行、`prev()` 第一行（连重播 seek 一起挡）、`#step`、`#selectAndStart`。
   - 不取消在飞的开播，38e 的语义不变。
   - 锁定时 `play(id)` 静默忽略。
2. **列表照官方锁定时收起（方案 B）。**
   - 官方 `NowPlayingOverlay.cs:414-426` 的 `updateEnabledStates`：只要「选中被锁」或「不允许控制音轨」有一个成立，就收起播放列表（`:419-420`），同时禁用上一首、下一首和列表按钮（`:422-424`）。
   - 「列表还在、整排禁用」在官方不会出现，所以不用方案 A。
   - 本站浮层没有列表开关，锁定时不渲染队列区。
   - 端到端断言 `jukebox-queue-item` 数量为 0，解锁后列表回来。浮层高度会变，这是官方结构的结果。
3. **并入本票（DEBTS D178）：照官方锁住用户的播放 / 暂停。**
   - 官方：
     - `PlayerLoader.cs:63` 声明 `AllowGlobalTrackControl => false`；`Player` 不声明，沿用 false；`ResultsScreen.cs:47` 恢复为 true。
     - 不允许时，`MusicController` 对用户发起的播放、暂停、切换直接返回（`:176`、`:200`、`:214`），对屏幕自己发起的不拦。
     - 播放按钮禁用（`NowPlayingOverlay.cs:425`）。
   - 本站：在 `handleStart` / `handleWatch` 等皮肤恢复的窗口里（最长 3 s），工具栏还看得见，浮层的播放 / 暂停照常能用，用户一点恢复播放就会与游玩叠音。
   - 做法：
     - 点唱机层加第二个布尔「允许控制音轨」，默认 true，只有 `App` 持有。
     - 为 false 时，用户发起的 `resume(true)`、`pause(true)`、`togglePlayPause()` 静默忽略；`App` 自己的 `pause()` 照常生效。
     - 时间线：进入 `handleStart` / `handleWatch` 置 false，进入结算页（`handleFinish`）置 true，离开（`handleBackToSelect` / `handleToolbarHome`）置 true。
     - 浮层：「允许控制音轨」为 false 时禁用播放 / 暂停，并把这一条并进第 2 条「收起列表、禁用上一首下一首」的条件。
     - 选歌页 `onMount` 里的 `resume(true)` 发生在离开时置 true 之后。照官方 `OnResuming` 的顺序，不受影响；用 43s 的用例 ② ⑧ 守住。
   - 端到端：
     - 用例 T4 的窗口里，断言播放 / 暂停也是禁用的，且点了不出声。
     - 结算页上播放 / 暂停可用，T1 已覆盖。
   - 单测：允许为 false 时，用户发起的恢复不生效，`App` 发起的暂停照常生效。
   - 变异：去掉这道守卫，以上必须红。
4. **D179 → 38f：音乐热键。** `keybinds.ts:354-356` 登记了 `musicPrev` / `musicNext` / `musicPlay`，全仓没有消费者，本票不做。38f 的处理器要读本票落在点唱机层的两把锁，照官方 `MusicKeyBindingHandler.cs:34-68` 实现。
5. **共用的测试小工具。**
   - 43s spec 里的 `importSets`、`openJukeboxPopover` 等函数，允许挪进 `tests/helpers/` 新文件，并让 `tests/43s-songselect-return-jukebox.spec.ts` 改为导入它们。只挪不改行为，同一份逻辑只留一处，不在新 spec 里重新声明一份。
   - 43s spec 本来就在回归清单里，挪完要照常绿。
6. **第二阶段排在 19c 之后，由 leader 放行。**
   - 放行时 43j、19c 都已提交，工作树里只剩本票的改动。
   - 基线用 `mut-copy` 副本，把本票的文件还原成 HEAD；终稿用工作树。
   - 视觉循环（浮层的锁定态）至少 3 轮，leader 亲眼看 PNG。

## 关票（2026-10-16）

[报告](../lane-reports-2026-10-01/38g-report.md)、[证据](../lane-reports-2026-10-01/38g-evidence/)。D169、D178 核销。

- 验收 1：结算页上上一首、下一首禁用，队列收起，播放 / 暂停可用并操作同一个元素；返回选歌页后恢复。HEAD 上 T1、T2、T4 红，终稿 ×3 共 12/12。
- 验收 2：单测新增 17 条，锁住时 `next()` / `prev()` / `play(id)` 不换曲，用户的播放、暂停在不允许时不生效。
- 验收 3：24 组变异；去掉任一把锁，单测与端到端都红。m17 是等价变异，已说明。
- 验收 4：15 份文件、121 条，基线与终稿逐文件一致；`npm run check` 退出 0。
- 裁定第 2、3、5 条：列表收起（方案 B）、D178、公用函数挪进 `tests/helpers/jukeboxFlow.ts`，都已做。第 4 条 D179 在 38f。
- leader 在新构建上复跑本票 spec 与 6 份相邻 spec，结果见 `38g-evidence/leader/README.md`。
