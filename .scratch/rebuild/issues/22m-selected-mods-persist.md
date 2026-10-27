# 22m：选中的 mod 离开选歌页之后保留（追加票）

**阻塞于**：**46f**（同改 `src/screens/SongSelect.svelte`）。28b-2 也改这个文件，排在本票之后（2026-10-27 leader 定：本票每局都碰得到，先做）。**性质**：功能 parity。**起因**：46e 第二阶段的视觉流程里，实现方看到打完一局回到选歌页后 mod 变成「无 Mod」，leader 读代码核实（2026-10-27，DEBTS **D289**）。

## 现象

- `src/screens/SongSelect.svelte` 的 `activeMods` 是组件里的 `$state<string[]>([])`（约 `:1933`）。
- `src/App.svelte` 进游玩时卸掉选歌页，回来时重新挂载（约 `:640-641`），只传回 `initialSelection`（谱面集与难度），不带 mod。
- 所以打完一局、从暂停层退出、看完回放，回到选歌页时选中的 mod 都清空了，玩家每局都要重选。
- 46e 第二阶段的 1920 视觉流程里，开着 EZ 打完一局回到选歌页，显示「无 Mod」（[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg2-report.md) 第 6 节）。

## 官方（leader 已核，`pinned-b11b274d`）

- 选中的 mod 是全局的一份：`osu.Game/OsuGameBase.cs:201` 的 `SelectedMods`。
- 各屏从 `OsuScreenDependencies` 拿到同一个 bindable（`osu.Game/Screens/OsuScreen.cs:110`、`:137-141`），所以离开选歌页再回来，选中的 mod 不变。
- 换模式时转换成新模式的 mod（`OsuGameBase.cs:743-756`）。

## 要做

1. 选中的 mod 放到选歌页之外，跨屏保留：游玩、结算、暂停层退出、回放回来之后都不变。
2. 先读官方从回放、从排行榜「看回放」回来时 mod 怎么处理（例如回放播放器是否借用、回来时是否复原），照官方做，出处写进报告。
3. 是否跨刷新页面保留（存进设置）：先查官方是否持久化 `SelectedMods`，照官方，出处写进报告。

## 验收

- 端到端从真实入口：选 EZ → 开局 → 暂停层退出 → 回到选歌页，EZ 仍选中；打完一局经结算回到选歌页，同样；看回放回来，照第 2 条的结论断言。
- 拔线（在 `mut-copy` 的副本里改）：回到选歌页时把 mod 清空 → 上面的断言红。
- 回归：选歌页与 mod 面板相关的 spec，由实现方 grep 出来写进报告。
- 检查链退出码 0。
