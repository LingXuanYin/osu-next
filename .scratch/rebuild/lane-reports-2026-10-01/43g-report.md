# 43g 关票报告（2026-10-14）：选歌页列表改成官方轮播的滚动几何；轮播行随 u 缩放（D74）；首行不再压在通知卡下（D77）

> 票面：[`issues/43g-songselect-carousel-scroll.md`](../issues/43g-songselect-carousel-scroll.md)（DEBTS **D70**、**D74**、**D77** 的产品侧、**D105**）。
> 实现：opus 子 agent（xhigh），2026-10-14 01:06 派出，起点 `<pruned>`。一轮交付，没有发回。审查、裁定、复核、报告：leader。证据在 [`43g-evidence/`](43g-evidence/)。

## 结论

- **滚动几何照官方**：
  - 首尾各留半屏（`visibleHalfHeight`，下称 vhh）；
  - 选中行滚到居中线；
  - 每行按离居中线的距离画出弧形横向偏移。
  - 映射方式：本仓列表底 = 官方轮播底（43c 已验），按底边对齐换算。于是滚到顶时的首行、居中时的选中行、滚到底时的末行，屏幕 y 都与官方相同，只差本仓列表的 1 px 边框。
- **全仓只有一份 vhh**：`songSelectLayout.ts` 的 `carouselVisibleHalfHeightPx`。首部留白、居中线、尾部留白、横向偏移都从 `carouselGeometry` 推出。43c 的尾部留白与它的夹取并进了同一套几何。
- **居中的触发照官方**：
  - 显示项变化（筛选、排序、分组、导入、隐藏）：立即居中，但用户滚过之后不居中；
  - 动画按官方指数逼近，衰减率 0.01/ms。
- **D77 产品侧**：1280×720 下导入皮肤和 `.osz` 后，选中行在 y 364–390，两张通知卡在 y 60–183，不相交，不关通知也能直接点到。`waitForStartClickable` 改回只等可见，39c 三份 spec 22/22 通过。
- **虚拟化保留**：只挂载可见行加 overscan。静止 1 s 内列表子树 0 次 DOM 变更、0 次 scrollTop 写入；只有动画进行中才有 rAF。

## 官方规则（`pinned-b11b274d`；正本在 `src/screens/songSelectLayout.ts` 文件头注释，下表只列关键出处）

leader 逐行打开了下表引用的每一处，全部对得上。

| 规则 | 出处 | 本仓 |
| --- | --- | --- |
| vhh | `osu.Game/Graphics/Carousel/Carousel.cs:963`；出血 `osu.Game/Screens/Select/SongSelect.cs:188,269-270,276-277`（BleedTop 136、BleedBottom 55，轮播盒 + 两段出血 = 选歌页高） | (H − 40·s1)/2，全仓一处 |
| 首部留白 | `Carousel.cs:858`（及 `:389`）首项 y = vhh | 首行顶 = 居中线 + 136u |
| 尾部留白 | `Carousel.cs:897` `SetLayoutHeight(yPos + vhh)` | min(vhh, 滚动口 − 行高)，沿用 43c 的夹取 |
| 居中 | `Carousel.cs:1014-1020` `ScrollTo(target − vhh + BleedTop)`；target = 选中项中心（`:890-893`、`:1026`） | 居中线 = 滚动口高 + 55u − vhh |
| 回落目标 | `osu.Game/Screens/Select/BeatmapCarousel.cs:684-704`：选中项被筛掉时，先回落到展开的谱面集，再回落到分组，取那一项的顶 | 同一谱面集的第一行 → 分组标题 |
| 动画 / 立即 | `Carousel.cs:167-174`（待办的「立即」不被「动画」覆盖）；framework `ScrollContainer.cs:110,474-484,555`（衰减 0.01/ms、立即直接到位、指数逼近） | 同 |
| 触发 | `Carousel.cs:418` 筛选完成后立即居中，仅当不是用户在滚（`UserTrackingScrollContainer.cs:38-66`）；`:970` 选中变化（`:124,138`）、点击（`Activate` `:147-158`）、尺寸变化（`:1166-1172`）后动画居中，不看用户是否在滚；`SongSelect.cs:225-234` 鼠标进左列（`LeftSideInteractionContainer.cs:40-58`）；`Carousel.cs:673,687,708` 翻页 / 首尾遍历 | 前四种都接上；最后一种本仓没有键盘遍历，转 43m |
| 横向偏移 | `Carousel.cs:999`、`:1028-1034`、`:1044-1050`：offsetX = (3 − √max(0, 9 − d²))·vhh，d = \|面板中心 − 居中线\| / vhh | 同（`margin-left`） |
| 覆写：`GetPanelXOffset` | `BeatmapCarousel.cs:764-770`：非选中项再加 `selectionFocusOffset`，它只在 `VisuallyFocusSelected` 期间向 300 逼近；`SongSelect.cs:693` 挂起时设为真，`:717` 回来时设为假 | 恒为 0，不实现（裁定 5） |
| 行高与字号 | `PanelBeatmapStandalone.cs:32`（45 × 1.6 = 72）、`:128,132,174`；`OsuFont.cs:41,51,56`（Heading2 18、Caption1 14、Caption2 12）；`PanelGroup.cs:29,92` | 72u；18u / 14u / 12u（裁定 6、7） |

## leader 裁定（全文与依据在票面「裁定（2026-10-14，leader）」）

1. **按底边对齐映射**官方几何：本仓工具栏固定 40 px，列表底与官方轮播底对齐、顶不对齐。
4. **滚动口外的行，偏移取边缘外半行处的值**：看不见的 overscan 行，避免被判成不可见。
5. **`VisuallyFocusSelected` 不实现**：本仓没有选歌页「挂起」态。
6. **分组标题也用 72u**（官方 54）：单一行高；43o 引入不等高面板时一并改。
7. **行高取 `PanelBeatmapStandalone` 的 72**：本仓一行一个难度；谱面集面板的结构差异登记 D108 → 43o。
8. **左列触发区取矩形**（官方随楔形斜切）：像素层面。
9. **静止时一行压在 logo 下，接受，不登记**：官方面板同样从 logo 下经过，点标题即居中离开 logo。

## 改了什么

- **`src/screens/songSelectLayout.ts`**：
  - 文件头加官方规则表。
  - 新增 `carouselGeometry`、`carouselScrollTarget`、`carouselPanelXOffset`、`layoutPx`：几何量都量化到 1/64 px，与 Chromium 的 LayoutUnit 一致，行数再多也不累积误差。
  - `carouselTailPx` 改名为 `carouselVisibleHalfHeightPx`，删掉 `listTailPx`。逐项相加算 vhh 的版本挪进单测，作为对照答案，产品代码里只剩闭式那一份。
- **`src/screens/songSelectLayout.test.mts`**：7 条单测，覆盖几何、量化、每行可居中扫描、两道夹取、偏移公式。
- **`src/screens/SongSelect.svelte`**，只动了列表：
  - 首部留白做成滚动口的 `padding-top`；
  - 可见范围按「去掉首部留白之后」的滚动量计算；
  - 滚动口精确高取自 `bind:borderBoxSize` 减上下边框（`clientHeight` 是取整的）；
  - 四种居中触发、指数逼近动画、用户滚动检测；
  - 偏移用 `margin-left`；
  - D74 的字号与间距；
  - `overflow-anchor: none`，避免浏览器的滚动锚定悄悄改 scrollTop、被误判成用户在滚；
  - `selectRowAndReveal` 不再自己写 scrollTop。
  - 点行仍是选中，筛选、排序、分组都没动。`songSelectVirtualList.ts` 没改。
- **`tests/43g-songselect-carousel-scroll.spec.ts`**（新，8 条）：期望值全部在 spec 里独立按官方重算，不 import 产品的几何。公差都写成算式：LayoutUnit 1/64、scrollTop 取整按本次运行读回的值判定、字号序列化精度 0.001。
- **`tests/helpers/skin39c-catch.ts`**：`waitForStartClickable` 只等可见，删掉 `dismissImportToasts`。
- **`tests/39c-catch-gameplay.spec.ts`、`tests/helpers/skin39c-manage.ts`**：调用处行尾的过时注释（「首行会被导入通知盖住」），由 haiku 子 agent 改，只动这两行注释。

### 改动的既有断言

| 位置 | 原值 → 新值 | 理由 |
| --- | --- | --- |
| `tests/43c-songselect-columns.spec.ts` TAIL(b) | 末行内容坐标底 = `items × 64` → `首部留白 + items × 72u`，首部 = 滚动口高 + 55u − vhh + 136u | 新增首部留白，行高改为 72u。期望值仍在 spec 里独立推出 |
| `tests/43c-layout-seams.spec.ts:39`（D105） | `toHaveCount(extras ? 13 : 12)` → 轮询比对：挂载行数 = 用同一次运行实测的 H、scrollTop、行高、首部留白，按 `computeVisibleRange` 的算式推出；leading spacer = start × 行高 | D105 要求不再写常数。首部留白与选中居中也改变了挂载行数 |
| `tests/helpers/skin39c-catch.ts` `waitForStartClickable` | 等可见 + 用 × 关掉全部通知 → 只等可见 | D77 的产品侧落地后，选中行不再与通知卡相交 |

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 官方出处 | leader 在参照树里逐行打开规则表和代码注释引用的每一处，全部对得上 | 直接（读源码） |
| 新 spec（实现方） | 终稿字节 ×2 共 16/16；触发用例重写后单独 ×4 共 4/4 | 直接 |
| 新 spec（leader） | ×1 8/8（[`leader/spec-x1.txt`](43g-evidence/leader/spec-x1.txt)） | 直接 |
| 拔线（实现方，全部只在副本里做；变异定义见 [`runs/mutate.py.txt`](43g-evidence/runs/mutate.py.txt)） | 12 组全红，8 条用例每条至少被一组打红，各组红在哪几条见下表。触发用例重写后，M2、M6、M7、M8 对新版重跑，仍然全红 | 直接 |
| 拔线（leader，量灵敏度）LM1：居中线改用「顶对齐」映射 | 5 红 3 绿（[`leader/LM1.txt`](43g-evidence/leader/LM1.txt)）。1920 实测选中行中心 550.37，期望 567.14；1280 实测 380.21，期望 377.77；两档的几何用例都红。**1024 的几何用例也红了，和我的预测不同**：我按居中断言的公差 0.53 px 预测它绿（两种映射在那里只差 0.073 px），实际红在「滚到顶时首行顶」，那条的公差是 3/64 px（滚动位置为 0，没有取整误差），实测 532，期望 531.927。触发也红；D77、虚拟化、1024 静止落点三条绿，与预测一致 | 直接 |
| 拔线（leader，查覆盖）LM2：删掉 `selectRow` 里「点已选中的行也重新居中」 | **8 条全绿**（[`leader/LM2.txt`](43g-evidence/leader/LM2.txt)）：这条触发没有测试覆盖。43m 本来就要把「再点已选中的行」改成照官方开局，交给 43m 一并补判别测试（写进了 43m 票面） | 直接 |
| 回归：实现方自录基线（动手前的 mut-copy 上 `--build-from`）vs 终稿工作树，各 59 个 spec，每个 spec 单独一次 `e2e.mjs` | 基线与终稿逐个相同，例外一处：`43c-layout-seams` 终稿红 1 条：原因与修法见上节，修后 ×6 共 18/18。终稿构建（03:12:55）之后产品源码没再改过（文件 mtime 01:55 / 02:08），之后只改了测试 | 直接 |
| 回归补跑（leader） | 实现方清单之外、又碰选歌页列表的 spec：`38c-jukebox-next-plays`、`song-select-difficulty-worker` 都绿。 | 直接 |
| 39c 不关通知 | 三份 spec 22/22。对照实验：在没有首部留白的 M1 副本上用新 helper 跑，`39c-skin-manage.spec.ts:113` 红，点击被进度通知卡拦截。说明 helper 能改回去，靠的是 43g 的几何 | 直接 |
| D74 行高 | 实测 95.984375（1920）、127.96875（2560）、63.984375（1280）、68.25（1024），都是 72u 量化到 1/64 px。虚拟列表用的是同一个值：1280 下 leading spacer = 767.8125 = 12 × 63.984375（leader 的 spec ×1 日志里也是这个数） | 直接 |
| 耗时（37 份导入后开局的 spec，基线与终稿各跑 1 次） | 合计 1974.2 s → 1915.5 s，少 58.7 s，leader 从原始汇总重算过。变快最多的三份：`39b-imported-skin-gameplay` −25.2、`local-scores` −12.9、`19b-catch-dash-afterimage` −12.8。「少等了一次 12 s 自动消失」是推断，没有直接证实；每边只跑 1 次，±1.3 s 以内的差都在噪声里 | 合计：直接；归因：间接 |
| 静止时没有每帧分配 | 静止 1 s：0 次 DOM 变更、0 次 scrollTop 写入；代码里 rAF 只在动画进行中存在；M9（动画帧永不停）在 1 s 内写了 32 次，被这条测试抓住。没做堆快照 | 间接 |
| 视觉循环 | 3 轮，每轮先落预测；实现方用 Read 打开了全部 60 张 PNG。第 1 轮后改了一处：动画计时从当前帧起算。第 2 轮补拍分组、动画中途、两难度 D77。第 3 轮是终稿字节，数值与第 1 轮逐位相同。leader 亲看 9 张，入 [`png/`](43g-evidence/png/)，见下 | 直接 |
| `npm run check` | 实现方：退出 0，单测 2124/2124；leader：退出 0，单测 2124/2124（[`leader/check-tail.txt`](43g-evidence/leader/check-tail.txt)） | 直接 |

实现方的 12 组拔线，最终 spec 上各组红在哪几条：

| 变异 | 改了什么 | 红的用例 |
| --- | --- | --- |
| M1 | 去掉首部留白 | 三档几何、D77（选中行落在 y = 178，正好压在通知卡下）、虚拟化、1024 静止落点 |
| M2 | 不居中 | 三档几何、触发、1024 静止落点 |
| M3 / M4 / M5 / M10 | 半径 3 → 2 / 行高固定 64 / 标题字号固定 1rem / 去掉滚动口外偏移的夹取 | 三档几何 |
| M6 / M7 / M8 / M12 | 动画改成立即 / 去掉左列触发 / 立即居中不看用户在滚 / 衰减率 0.013 | 触发 |
| M9 | 动画帧永不停 | 虚拟化 |

### leader 看过的图（入 [`43g-evidence/png/`](43g-evidence/png/)）

- `r3-v2560x1440-n12-first-selected`：第 01 行居中，上方是官方的首部空白；D74 之前这一档的行明显偏小。
- `r3-v1280x720-n12-scrolled-bottom`：末行底停在滚动口底上方 vhh 处，下面是尾部空白；各行偏移我按公式抽算了三行（3.2 / 10.4 / 21.7 px），与图上的缩进一致。
- `r3-v1280x720-d77-toasts`：两张通知卡在右上，选中行在屏幕中线附近，不与卡片相交。
- `r3-v1024x768-n8-first-selected`：43f 那张截图的同一态。第 05 行被 logo 盖住，见裁定 9；第 05 行标题被省略号截断。
- `r3-v1024x768-n12-mid-selected`：1024 下的弧形与截断。副行本来就长，选中行自己也被截断，这是列表窄，不是偏移造成的。
- `r3-v1920x1080-group-headers`：两条分组标题与行同高、同字号，走同一条弧线。
- `r2-v2560x1440-mid-animation`：动画中途一帧。弧形最平的点在此刻位于居中线上的第 04 行，第 05 行已高亮但还缩进着：偏移按每帧的实际位置算。

## 残留与新登记

- **D106 → 43m（新开）**：选歌页键盘遍历与轮播的滚动输入。spec 故事 214 从来没有票承接；官方的翻页 / 首尾遍历触发（`Carousel.cs:673,687,708`）、整屏接收滚轮与右键绝对滚动、左侧挡滚轮、「再点已选中的难度 = 开局」都归这张票。LM2 查出的覆盖缺口一并交给它。
- **D107 → 43n（新开）**：官方面板的选中态位移（`Panel.cs:33,320-336`，选中面板向左突出 75 单位，400 ms OutQuint）、面板间距（`BeatmapCarousel.cs:53,66-93`）、位置过渡（`Carousel.cs:996-997`）、`OffsetScrollPosition`（`:899-902`）。
- **D108 → 43o（新开）**：谱面集面板与分组折叠（spec 故事 208、213）。官方默认排序下是谱面集面板；34 号票的「What to build」写了「谱面集卡片与难度行」，验收清单没有这一条，至今没交付、没登记。
- 三张新票排在选歌页串行链末尾：43l → 43o → 43m → 43n。先做 43o，因为另外两张票的集合 / 分组语义和面板间距都建立在它的列表结构上。
- **没验证的**：
  - 动画只在本机约 32 fps 的 rAF 下实测过，60 fps 下没验证；
  - 「静止无逐帧分配」只有间接证据。
- **ResizeObserver 晚一帧**：滚动口尺寸变化后，几何要到下一个渲染步才更新。这一帧内的用户滚动会被尺寸变化触发的居中覆盖，人手操作碰不到这个时间窗。

### 过程

- **一轮交付，没有发回**：
  - 规则表连同两处覆写都核得上；
  - 推给别的票的项一律没有私自指派，列成「没有承接方，可考虑登记」交给 leader。这正是 brief 新加的那条要求，43f 两次推错票之后加的。
- **审查新发现的不是代码问题，是排期缺口**：spec 故事 208、213、214 没有票承接，34 号票关票时漏掉了谱面集卡片。已开 43m、43n、43o。
