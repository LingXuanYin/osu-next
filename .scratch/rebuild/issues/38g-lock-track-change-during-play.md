# 38g：游玩与结算期间锁住点唱机换曲（追加票）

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
