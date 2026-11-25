# 340：选歌页细节一批（详情不闪、谱师前缀、星级滚动、斜切按钮回弹、难度分组配色）

**Status:** done

**类别**：观感 · **区域**：选歌页
**来源**：2026-11-25，细节盘点（对照官方源码 `pinned-b11b274d`，证据截图和逐帧采样留在 leader 暂存目录 `polish-audit/`）。所有者同日原话：「还是有各种细节不够精致，osu官方客户端在很多细节上做的很精致，我们尽可能还原（但是考虑成本，消耗太大就算了）」。

**排在 301 之后**：五项都改 `src/screens/SongSelect.svelte`，301 也在改这个文件。

## Agent Brief（2026-11-25 leader）

行号以 `b475ff159` 为准，开工先核。每项先对着官方源码核一遍，说法和代码不符的跳过并写进报告。

1. **换难度时详情不闪。** 现在全局选中的 `$effect`（`SongSelect.svelte:2085-2112`）里 `:2088` 把 `selectedDetails` 置空，长度、BPM 先变「—」，物件统计变「正在读取详情…」，来源变「读取中…」，28–50 ms 后填回，连续翻难度会一闪一闪。官方：算完前保留旧文字（`osu.Game/Screens/Select/BeatmapTitleWedge.cs:250-285`），物件统计 `FadeOut(300, OutQuint)`、算完 `FadeIn(200, OutQuint)`（`BeatmapTitleWedge.DifficultyDisplay.cs:264`、`:282`）。首次进入、还没有任何详情时的占位保留。
2. **套内难度面板加「谱师」前缀。** `:5539` 只渲染了 `row.diff.creator`；独立面板 `:5560` 已用 `t(ResultsStrings.mappedBy)`，照它。官方 `osu.Game/Screens/Select/PanelBeatmap.cs:211`。
3. **星级胶囊滚动过渡。** 官方 `osu.Game/Beatmaps/Drawables/StarRatingDisplay.cs:147-153`：`animated` 时数值按 `100 + 80×|Δ|` ms、OutQuint 滚到新值；`:158-165` 文字、底色、字色都读滚动中的值。打开的地方：详情楔形（`BeatmapTitleWedge.DifficultyDisplay.cs:106`）、难度面板（`PanelBeatmap.cs:174`）。本仓三处：`:5095`、`:5542`、`:5563`（样式 `:7846`）。写一个三处共用的小数值补间。过渡屏的胶囊官方不滚，不改。
4. **斜切按钮按下回弹。** 官方 `osu.Game/Graphics/UserInterface/ShearedButton.cs:161-170`：按下 `ScaleTo(0.9, 2000, OutQuint)`，松开 `ScaleTo(1, 1000, OutElastic)`。本仓三处只有悬停：`.ss-mod-deselect`（`:8815-8840`）、`.ss-ranking-toggle`（`:5166-5176`）、`src/screens/ModPresetPopover.svelte:149,153` 的 `.mp-button`。照同文件 `.ss-options-action:active`（`:8273`）加 `--ss-elastic`（`:361`）的写法。
5. **按难度分组时，组标题用这一档的星级色。** 官方 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:152-156`。本仓 `:5351-5375` 所有分组共用 `.ss-group-header`，样式 `:7213-7240`。只改按难度分组，其他分组不动。

**Acceptance criteria:**
- [ ] 1：rAF 逐帧采样，键盘连续换难度 7 次，长度、BPM、来源一帧都不出现占位文字（先红）。
- [ ] 2：套内难度面板显示「谱师」前缀，四语言不溢出（截图）。
- [ ] 3：开关 DT 时逐帧采样能看到中间值，时长符合 `100 + 80×|Δ|` ms（先红）。
- [ ] 4、5：元件级 DPR 2 截图，按下中间帧和分组标题各一张，亲眼看过。
- [ ] 回归：选歌页相关 spec。

## Comments

- 2026-11-25 leader 关票：并入集成分支 `28f407e33`。五项：1 详情占位不闪；2 套内难度谱师前缀（`PanelBeatmap.cs:211`）；3 星级胶囊滚动照 `StarRatingDisplay.cs:147-153`，切 DT 只发布最终目标（官方 `BeatmapDifficultyCache.cs:76-87` 只赋值一次），产品时钟改读 `performance.now()`（对照实验旧时钟 3/3 红）；4 斜切按钮按下 0.9/2000 ms OutQuint、松开 1000 ms OutElastic（`ShearedButton.cs:161-170`）；5 难度分组改照官方按整数星（`BeatmapCarouselFilterGrouping.cs:369-382`，四语言标题），组标题配色照 `PanelGroupStarDifficulty.cs:150-158`（9 星以上灰、底色 Darken(1f)、左侧色带收起 5/展开 20 单位、折角色 ≥7 Content1）。6 核对不改（`BeatmapTitleWedge.DifficultyDisplay.cs:241-282`）。B-05 拟合起点改按第一个离开起点的样本、阈值 0.12 → 0.05（400 ms 负例读 0.073 能红）。sonnet 审查两次（全段、增量）小改后通过。合并后 `npm run check` 0 失败，远端交叉 6 个 spec（340、120、301、43h、122、127）76 过（`leader-340-merged`）。三角纹理没有对应元素未画；收起组标题右侧渐亮另开 346。
