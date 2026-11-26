# 43d：选歌页详情列内容 → 官方标题楔形 + 详情区（追加票）

**Status:** done

**阻塞**：**43c**（需要先有官方位置与宽度的左列、页脚带与纵向铺满；同一文件 `src/screens/SongSelect.svelte`，必须串行）。
**性质**：观感 parity（内容与外观）。**起因**：DEBTS **D61**。

## 现象

`src/screens/SongSelect.svelte:18` 头注释自认：「详情区（`.ss-details`）是一份朴素的 CS/AR/OD/HP 键值列表，
不是稿子里的 wedge 卡片样式」，并写「这些偏离都需要在下一次有真机截图验证能力的批次里对照稿子重做外观」——
**该偏离自 `3b7d9e0`（2026-09-10，34 号票批次）起就写在源码里，DEBTS 从未登记，也没有任何票承接**（2026-10-05 43b 复核时发现）。

## 官方与稿子

- 官方左列：`osu.Game/Screens/Select/SongSelect.cs:235-247`——竖向 `FillFlowContainer`（间距 4），
  `ShearAligningWrapper(BeatmapTitleWedge)` + `ShearAligningWrapper(BeatmapDetailsArea)`；整列 `Shear = OsuGame.SHEAR`（`:217`）。
- 本仓设计稿：`design/screen-song-select.html` 的 `.ss-wedge` / `.ss-wedge-card` / `.ss-wedge-head`（`:201-` 起），
  稿头 `:1172-1173`「左侧详情 wedge（`BeatmapDetailsArea` 的 Details/Ranking 双标签）」。
  ⚠️ 稿子的**宽度**（固定 420）已被 43c 取代；本票只取稿子的**内容与外观**。

## 要建什么（实现方开工时先读官方 `BeatmapTitleWedge` / `BeatmapDetailsArea` 并列规则表）

1. 标题楔形（标题、艺术家、谱师、来源、长度/BPM/物件数等——**以官方字段为准**，逐项带出处）。
2. 详情区的 Details / Ranking 双标签：Ranking 只能是**本地成绩**（本站无后端、无在线排行）；
   在线相关字段一律不做，并在规则表里逐项标「不适用：无后端」。
3. 斜切（`Shear`）与楔形外观——素材边界照 `CLAUDE.md`（贴图运行期生成、SVG 纯 ASCII、可被 tint 的元素画无彩色）。

## 验收条件

1. 官方规则表逐行带 `file:line`；每个不做的字段写明理由。
2. 视觉循环 ≥3 轮，PNG 入 `<shared-evidence>`，预测先落盘。
3. 既有选歌页 spec 保持绿（同 43c 第 5 条清单）；改动的既有断言列「原值 → 新值 + 理由」。
4. `npm run check` 退出 0。
5. 关票时更新 `SongSelect.svelte:18` 头注释（该偏离已不存在或剩余部分指向新的 DEBTS 行）。

## 范围追加（2026-10-06，leader；DEBTS D66）

6. **官方页脚按钮**：`osu.Game/Screens/Select/SongSelect.cs:349-377` `CreateFooterButtons()` = `FooterButtonMods`（开 `modSelectOverlay`）/ `FooterButtonRandom` / `FooterButtonOptions`。我方 mod 面板在详情列内、random 按钮在 controls 内——本票把详情列改成官方内容（标题楔形 + `BeatmapDetailsArea`）时，mod 面板必须移出详情列 ⇒ 移到页脚 mods 按钮（开面板 / 浮层），random / options 同按官方页脚位（43c 已建页脚带）。逐项列规则表；不做的写理由（无后端的在线项标「不适用」）。
7. **页脚的官方交互**（DEBTS D67）：点击 logo = 开始当前谱面（`osu.Game/Screens/Select/SongSelect.cs:787-791` `logo.Action = … SelectAndRun(Beatmap.Value.BeatmapInfo, OnStart)`；43c 里 logo 为 `pointer-events: none`、`interactive=false`）；页脚返回按钮（`osu.Game/Screens/Footer/ScreenFooter.cs:122-128` `ScreenBackButton`，我方现以工具栏 home 返回）。logo 可点后它与列表右下区域的取舍按官方处理并写明。

## 关票（2026-10-07，leader）

全部验收条件满足，报告 [43d-report.md](../lane-reports-2026-10-01/43d-report.md)。证据 PNG 在 `<remote-share>/evidence/43d/`（云端会话没有 `<shared-evidence>`，这是它的对应位置；六轮看图 223 张 + 放大裁图，附 `SHA256SUMS`；终版 check 与核心回归日志在 `final/`）。
终版代码 `<pruned>`：check 0 error 0 warning、单测 2110 pass；43d spec 19 条全过；拔线 14 个各只红预测的那条。
D61 / D66 / D67 核销；视觉第 2 轮发现的字号随缩放剩余部分登记 D74 → 43g、D75 → 43j；评审转来的 D76 → 43f、D79 → 43j、D80 / D81 → 43i。
