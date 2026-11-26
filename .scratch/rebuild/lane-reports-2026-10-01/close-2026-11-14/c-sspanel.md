# c-sspanel：252 选歌页面板与楔形（复查 B-13 残余、B-N3 … B-N6）

分支 `impl/c-sspanel`（基于集成分支 f1f30101，交付前并入 <pruned>，无冲突）。证据在 `c-sspanel/252/`。

## 核对（票面说法 vs 当前代码 vs 官方）

| 条目 | 当前代码 | 官方 | 结论 |
| --- | --- | --- | --- |
| B-N3 | `SongSelect.svelte` 单独成行分支：首行「艺术家 — 标题」，次行 `{filename} · {variant}{version} · {creator} · {mode} ·` | `PanelBeatmapStandalone.cs:104-176`：标题（Heading2 粗体）、艺术家（Caption1，上内边距 −2）、`[键数] 难度名 + mapped by 谱师`、星级胶囊 + 色块条 | 成立，按官方四行重做 |
| B-N4 | 楔形胶囊 `--ss-diff-text` 只取 `starTextBand` 黑 / 白，没有 `starTextCss` | `StarRatingDisplay.cs:162-165`、`OsuColour.cs:67-76`（≥ 9 星走文字谱） | 成立，加 `starTextCss` 优先 |
| B-N5 | `.ss-title` / `.ss-artist` 单行省略号 | `BeatmapTitleWedge.cs:57-59,125,141`（`MarqueeContainer`，`OverflowSpacing = 50`）；`MarqueeContainer.cs`：停 1000 ms，50 单位 / 秒，不溢出 300 ms OutQuint 归位 | 成立；复用 148 的 `Marquee.svelte` |
| B-N6 | `{#key scopeFilterSignature}` 读实时值 | `SongSelect.cs:908-936`、`NoResultsPlaceholder.cs:128-134`：筛选完成（防抖后）才弹 | 成立，键改为已生效的 `appliedFilters` |
| B-13 | 集内面板标题行 `nowrap` 文本，长难度名把谱师名挤出行外 | `PanelBeatmap.cs:136-162`（难度名与作者横排） | 成立；改标题行为 flex，难度名最多占行宽 − 60 单位 |

## 做了什么

- B-N3：`SongSelect.svelte` 单独成行分支重写；模式文字删掉（图标旁的 `row-mode-label` 现在两种面板都有，读屏）；谱师用 `ResultsStrings.mappedBy`（官方 `ShowDetailsMappedBy`，已有 ja / ko / zh）。新增 `.ss-row-text-standalone` / `.ss-row-artist` / `.ss-row-diffline`。`.ss-row-sub-text`（原次行）在单独成行里仍作为难度行的类名保留，43e 对比度用例与 `songSelectRowContrast` 的取色继续有效。
- B-N4：`--ss-diff-text` 先取 `starTextCss`。过渡屏 `PlayerLoader.svelte:229` 同样写法，不在本票范围（范围外发现）。
- B-N5：`Marquee.svelte` 加 `unit`（缺省 `var(--s1)`）与 `overflowSpacing`（缺省 15）；`marqueeTimeline` 加 `overflowSpacing`；楔形标题 / 艺术家各包一个 `Marquee`（`unit=var(--ss-u)`，间距 50，初始停 1000 ms）。单位像素改为由探针元素的计算宽读出，不再读 `--s1`。
- B-N6：`appliedCriteriaSignature = JSON.stringify(appliedFilters)` 作为 `{#key}`。
- B-13：`.ss-row-in-set .ss-row-title` 改 flex；`.ss-row-version` `flex: 0 0 auto` + `max-width: calc(100% − 60u)` + 省略号；`.ss-row-mapper` 可收缩、省略号。

## 先红 / 改后

先红用例：`tests/252-songselect-panels-recheck.spec.ts` 7 条（N3、N4、N5 两条、N6、B-13）。
- 远端（提交 <pruned>，旧源码）：7 failed，见 `252/red-remote.txt`、`252/red-remote-1.txt`。
- 本机 `--gpu`：同样 7 failed，错误摘要 `252/red-local-errors.txt`（文件名出现在面板上、楔形字色白色、没有跑马灯、N6 改前 0.9 缩放没出现在防抖之后…详见文件）。
- 改后本机 `--gpu`：7 passed（`252/local-e2e-final.txt`）。

单测：`jukeboxOverlayMotion.test.mts` 加 `overflowSpacing` 用例。

## 既有 spec 随之更新（一处，都是原断言描述的正是被修的行为）

- `tests/43c-layout-seams.spec.ts`：单独成行的文字断言由「`艺术家 — 标题` + 含 .osz」改为标题 / 艺术家分行、不含 .osz。

## 视觉三轮（DPR 2，亲眼看 PNG）

1. 1280 单独成行：四行结构对；第二轮后 1.2 行距时星级胶囊贴面板下沿 → 行距改 1.15。
2. 1024 集内面板：谱师名与难度名都露出（至少 40 单位或完整），省略号收尾；楔形长标题 / 艺术家滚动中截到的帧确认是双份、间距 50。
3. N4：≥ 9 星楔形胶囊字色为文字谱的粉紫，与轮播行同色。
截图：`252/*.png`（合成夹具，非真实谱面）。

1024 宽下集内行的难度名在极端长度（HARD 夹具 50 字符）下只剩「Collab …」；谱师名不再整行消失。

## impeccable

`impeccable detect --json src/screens/SongSelect.svelte src/shell/Marquee.svelte`：`[]`，零发现（`252/impeccable-detect.json`）。静态模式只覆盖一部分规则。

## check

`npm run check` 退出 0，单测 9866 / 9866，tools 9 / 9（末 20 行 `252/check-tail20.txt`）。

## 远端回归（RTX 4090 D，提交 <pruned> / cb0adca0，之后并入集成分支）

| 清单 | 结果 |
| --- | --- |
| 252、43c-layout-seams、43g、43c-columns、43d、43e、43n-motion、120、137（A，<pruned>） | 94 passed |
| 244、33b、43o、43m 键盘遍历、43m-c、43v、46a、73、35c（B，<pruned>） | 145 passed，8 failed：43o N13 一条、73 七条（见下，两处都是旧判据描述被修的行为）；改判据后 `43o:1352` + 73 在 cb0adca0 上 8 passed |
| 43f、43y、43i、05b-marquee、148、49g、49n、49p、44b（C，<pruned>） | 111 passed，1 failed：`44b-ui-sounds-songselect.spec.ts:830`（色块条悬停样本数 0）；同一条在合并后的 55453148 上 ×6 全过（`252/remote-44b-x6.txt`），判为偶发，与本票改动无关（本票没动集合面板的色块条与悬停音效） |

B 组两处判据更新：
- `tests/73-songselect-layers-contrast.spec.ts`：原断言「标题行 `.ss-row-title` 的 scrollWidth > clientWidth」与「字形右缘距标题行右缘 ≤ 40 px」靠的是整行 `nowrap` 省略号；B-13 把标题行改成 flex 后，被省略号截断的是被测文字自己（难度名最多占行宽 − 60 单位，所以它的右缘在标题行右缘左边）。改为量被测元素自己的截断与右缘；对比度读数与门槛（4.5:1、模型自检）逐字未动。
- `tests/43o-songselect-set-panels-group-folding.spec.ts` N13：原来靠「单独难度的副行文字（文件名 · 版本 · 谱师 · 模式）被截断」给判别力；N3 后星级在自己的一行，文字截断吃不到它。判别力改成结构：星级行在难度行之下。

本机 `--gpu`（并入 46cfb785 之后，7d5d7532）：252 + 43c-layout-seams 10 passed；43o:1352 + 73 共 8 passed（cb0adca0）。`npm run check` 9883 / 9883，tools 9 / 9。

## 范围外发现

- `src/screens/loader/PlayerLoader.svelte:229`：过渡屏星级胶囊同样只取 `starTextBand`，≥ 9 星仍是白字（官方 `StarRatingDisplay.cs:162-165`）。
- 标题楔形跑马灯滚动时，`[data-testid=selected-title]` 的 `textContent` 含补位份（`aria-hidden`），只对溢出的长标题成立；可访问名称不受影响。
