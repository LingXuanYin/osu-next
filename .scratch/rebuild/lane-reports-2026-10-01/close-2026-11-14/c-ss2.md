# c-ss2 收尾批次段报告

分支 `impl/c-ss2`（基于集成分支 `53260b82`，交付前已合入集成分支 `aa3cf019`，合并提交 `ada77945`；前后合了三次，`SongSelect.svelte`、`officialEasing.ts`、选歌页 i18n 都没有被集成分支改动，合并只带进别的段的文件）。四张票的提交：

| 票 | 提交 |
| --- | --- |
| 49g | `b2ae9576`、补 `9a0d7835` |
| 49h | `cab7eb83` |
| 49l | `4c2b8095` |
| 49k | `d0fbea2c` |

证据目录：`c-ss2/<票号>/`（每票的红 / 绿 / impeccable），`c-ss2/49k-49l/red-e2e.txt`，`c-ss2/regression/`（回归整份输出），`c-ss2/check-last20.txt`（`npm run check` 末 20 行），`c-ss2/impeccable-final.txt`，`c-ss2/shots/r1..r4/`（截图）。

门禁：合并 `aa3cf019` 之后 `npm run check` 退出 0（9200 / 9200，`check-last20.txt`）；四份新 spec 在最终合并提交 `ada77945` 上远端 26 / 26（`regression/remote/c-ss2-new4-merged.txt`），本机 `--gpu` 26 / 26 是在上一次合并 `3b3107d4`（含 `39653798`）上跑的（`regression/final-own-merged.txt`）——最后一次合并之后本机浏览器锁前面排了 9 个槽位，没等；三次合并都没改这四份 spec 和它们测的源码（`git diff 13789303 HEAD` 对 `SongSelect.svelte`、`officialEasing.ts`、选歌页 i18n、六份 spec 为空）；43p、43i 在 `ada77945` 上远端 40 / 40（`regression/remote/c-ss2-43p-merged.txt`）。

本段前一个实现方因 API 断线没收尾（四张票的代码已提交、第 1、2 轮截图已拍，第 3 轮与回归没跑完），换人之后补做的在末尾「收尾补做」一节。

## 49g 排行榜排序下拉的选中值被挤到约 2 px；搜索框占位符被截

**核实**：票面说法成立。`SongSelect.svelte` 排序包装层原先 `min-width: 96u`，而斜切下拉不含值的固定部分（两侧内边距 + 标签块 + 值格右内边距 + 箭头）已约 100u；改前 1024×768 实测值文字可见宽 en 2.4 / zh 3.0 / ja 0.0 / ko 3.0 px（`49g/red-1-before-fix.txt`）。占位符：zh 605.2 > 468.0、ko 471.3 > 468.0 可用宽；en / ja 本身放得下，但带 `star>5` 键值语法说明，与官方只是一句通用提示（`ShearedSearchTextBox.cs:119`）不符，一并收成通用提示。

**做法**：下限改成 `min-width: max-content`（下拉里每个选项叠在同一格，取最宽项），基准仍是官方 0.4（`BeatmapDetailsArea.Header.cs:90`），范围标签继续让位。占位符四语收成 `Search beatmaps` / `搜索谱面` / `譜面を検索` / `비트맵 검색`（措辞自写，官方文案在 osu-resources 里不抄）。
**补一刀**：第 1 轮截图（1024×768）里发现按内容定宽之后 `.ss-details-header` 比左列还宽（头部右缘 en 529.9、ja 560.5 px，列可见右缘 512 px），Selected Mods 被列边裁掉；头部是 grid 子项，加 `min-width: 0` 让范围标签吃掉不足的宽度（`9a0d7835`）。改前 en / ja 红（`49g/red-2-header-before-fix.txt`）。
**红**：`49g/red-1-before-fix.txt`（8 红）、`49g/red-2-header-before-fix.txt`（en / ja 2 红）。**后**：`49g/green.txt`（10 / 10）。
**同步改的存量 spec**：`43p` 标签头一行，1024×768 下排序宽度由「= max(96u, 基准)」改成「不小于基准」，其余视口仍等于基准。
**impeccable**：`[]`（`49g/impeccable.txt`）。

## 49h 页脚 Mods 摘要条省略号；浮层下属性显示越界

**核实**：摘要条省略号成立（`text-overflow: ellipsis`，官方没有，放不下时叠「N MODS」计数层，`FooterButtonMods.cs:264-275`、`:277-341`）。属性显示越界：33 段 B 报的 CS / AR / OD / HP「x≈1013–1156」量的是折叠态下被 `overflow: hidden` 裁掉的子项（右半宽 0，子项仍按布局排在盒子右缘之外），不是用户看得见的东西；外层盒子在 1024×768 / 1280×720 / 1920×1080 右缘都 ≤ 视口宽 − 20u（改前就通过，读数在 `49h/red.txt`），用例留作回归。

**做法**：摘要条拆成「65% 裁剪盒 + 里面的缩写文字 + 计数层」，文字自然宽度 > 盒内宽时（`ResizeObserver` 重算）显示计数层：铺满盒子、底取 `Background3` 0.8 不透明、14 粗体、300 ms OutExpo；文案取四语 `songSelect.mods.count`（`{count} mods` / `{count} 个 mod` / `Mod {count} 個` / `Mod {count}개`）整串转大写；悬停计数层出 `Background5` 圆角提示、列出全部已选 mod（240 ms OutQuint，官方 `ModOverflowTooltip`，`:343-388`）。`footer-mods-summary-mods` 仍是只含缩写文字的节点（既有 spec 读它）。原先挂在文字上的 `title` 因父级 `pointer-events: none` 从来没弹出过，随结构去掉。
**红**：`49h/red.txt`（计数层 5 条红，浮层页脚边界 3 条本来就绿）。
**impeccable**：`[]`。

## 49k 白色展开箭头方块压在套副标题上

**核实**：成立。原先折角是 `.ss-set` 里 20×20u 的白底方块、背景图铺满整块面板（包括折角下面），方块落在艺术家行左侧；官方 `Panel.cs:108-136,350-354`、`PanelBeatmapSet.cs:93-112,181-193` 是整块白色背景层 + 宽 0→18 的折角图标容器 + 内容区左缘 = 图标容器宽度。

**做法**：面板标记拆成三块并排：`.ss-set-fold-bg`（绝对定位白层）、`.ss-set-chevron`（flex 子项，宽 0↔18u、高 22u，8u chevron 右移 1u，`Background5`）、`.ss-set-content`（占剩余宽度，圆角 10 并裁剪，背景图与文字都在里面）。动效：展开白层 200 ms OutQuint、图标宽 600 ms OutElasticQuarter、图标 400 ms OutQuint；收起三者 400 ms OutQuint。`officialEasing.ts` 新增 `outElasticQuarter`（`DefaultEasingFunction.cs:132-133`），`linearEasingCss` 取样成 `linear()` 经 `--ss-elastic-quarter` 交给样式。分组标题的折角不动。
**红**：`49k/unit-red.txt`（缓动单测）、`49k-49l/red-e2e.txt`（`set-fold-bg` 不存在，几何用例红）。**后**：`49k/unit-green.txt`。
**同步改的存量 spec**：43q D238 改读 `set-fold-bg`，取像素的点从面板左缘 + 4 px 挪到内容区左缘 + 4 px。
**impeccable**：`[]`。

## 49l 页脚按钮发光层固定用按钮自己的强调色

**核实**：成立。`ScreenFooterButton.cs:255` 的 `glowBox` 取按钮自己的 `buttonAccentColour`，与 `OverlayColourProvider` 无关；随浮层色相变的只有页脚背景（`ScreenFooter.cs:331-338`）与按钮底 / 文字（`ScreenFooterButton.cs:237-239`）。本仓原先 `.is-overlay-hue` 把发光色换成 `hsl(140 70% 62%)`。浮层关闭后节点留 DOM 约 500 ms 与官方出场淡出同样存在，不改。
**做法**：去掉 `.is-overlay-hue` 里的发光色覆盖、`@property --ss-footer-glow-colour` 注册与那一项过渡；页脚背景、按钮底、悬停底照常 150 ms OutQuint 换色相。43u LINK-HUE 原先断言「发光色换成浮层色相」，改成断言发光色没有过渡、值不变。
**红**：`49k-49l/red-e2e.txt`（打开后 400 ms 发光层由紫变绿）。

## 截图（四轮；每轮的 PNG 都是用读图模型看过的，下面写明我自己逐张读过哪些）

文件在 `c-ss2/shots/r1..r4/`（r2、r3 是整轮，r1、r4 只留了关键几张）。脚本是 `shot49g.tmp.mjs`、`shotss.tmp.mjs`（临时脚本，不入库），导入的是 ppy 自造的 diffcalc-test 夹具加合成背景图。

| 轮 | 内容 | 看出什么 / 改了什么 |
| --- | --- | --- |
| r1 | 49g 四语 1024×768 + 1280×720（前一个实现方；我重看了 en 1024 的排行榜页）；49h / 49k / 49l 的第一轮（`c-ss2-s2-shots/…095359`，前一个实现方，我没有重看） | 49g：按内容定宽之后 Selected Mods 被左列边裁掉（en 头部右缘 529.9、ja 560.5 px，列可见右缘 512 px；en 图里 Selected Mods 贴着 512 px 被截）→ 补 `9a0d7835`（`.ss-details-header { min-width: 0 }`）。 |
| r2 | 49h / 49k / 49l 第二轮（`…112343`）。我读过：49k 1280 全图、展开 60 / 300 ms 帧、收起 100 ms 帧、1024 长标题列表；49h en 5 个 mod 的页脚全图（计数层 + 悬停提示）；49l 浮层开 / 关的页脚 | 没有要改的地方。 |
| r3 | `13789303` 的构建（与最终的 SongSelect.svelte 同一份），一次拍完：49g（四语 × 1024，加 1280 zh）、49h（en / zh 1024、en 1920×1080，含计数层、悬停提示、浮层打开态）、49k（1280 / 1024，展开 0 / 60 / 150 / 300 / 600 ms、收起 0 / 100 / 250 / 400 ms、长标题）、49l（浮层开 / 关的页脚）。我读过：49g en / zh / ja / ko 1024（含 ko 排序展开、ja 头部与搜索框）；49h zh 悬停提示、en 1920 悬停提示与浮层打开态；49k 1280 全图、1024 长标题、1024 展开 150 ms、1280 展开 600 ms、1280 收起 250 ms；49l 浮层开 / 关的页脚 | 四语 1024 头部右缘都是 512.0（= 列边），Selected Mods 右缘 507.3 在列内，排序值整字可见，ja 占位符「譜面を検索」完整；计数层「5 MODS / 5 个 MOD」叠在 65% 框上，悬停提示列出 NF DT HD FL SO；浮层打开后 Mods 按钮底部的发光仍是紫色、与关闭时一样，页脚背景换了色相；49k 白条与面板同高、长标题省略号停在白条右边。没有要改的。 |
| r4 | 49g 补一轮：四语 1024、en 1920×1080、zh 1280（49g 的 r2 当初没拿到浏览器锁没拍成）。我读过 en 1920 与 zh 1280 的排行榜页 | 1920×1080 下范围标签「Local」完整显示，范围、排序、Selected Mods 不重叠；zh 1280 同。没有要改的。 |

观察（不改）：1024×768 下范围标签（「Local」/ 本地）被压到 5–50 px，ja 几乎看不见，这是 brief 写明的「行里放不下时由不可交互的范围标签让位」。49h 的计数层在窄框里只有 0.8 不透明度（官方同值），底下被裁掉的缩写文字两端会露出半个字母（图里 `N` 与 `L`），与官方 `ModCountText` 的做法一致，没有改。

## 回归

- 本机 `--gpu`（独显 D3D11，rAF 约 32 fps）：49g、49h、49k、49l、43q、43u 共 78 条，77 过 1 红（`regression/local-e2e-main.txt`）。唯一的红是 43q「反例：…拖动…」：在集成分支 `5880645f` 的 src 上（mut 副本）本机同样红（`--repeat-each=6`：baseline 5 红 1 过，head 4 红 2 过），远端 baseline 与 head 都是 6 / 6 过（`regression/43q-drag-local-vs-remote.txt`），不是本段引起，是本机特有的计时问题。合并 `39653798` 之后（`3b3107d4`）四份新 spec 本机 26 / 26（`regression/final-own-merged.txt`），最终合并 `ada77945` 上远端 26 / 26。
- 远端（RTX 4090 D，提交 `13789303`，29 个存量与新 spec：49g 49h 49k 49l 43q 43u 43j 46i 43n 43o 43p 43f 43d 34d 33b 33c 49a 43l 46a 22m 22e 44b 43y 43r 43v 43m 43c 43e 43g）：466 过 2 红（`regression/remote/c-ss2-reg-1*.log`）。两条红都不是本段引起：`44b-ui-sounds-songselect:830`（色块条悬停 / 点击样本）远端复跑 `--repeat-each=4` baseline 与 head 都是 4 / 4 过，本机 head 与 baseline 也都过，是批跑里的偶发；`43m-songselect-keyboard-traversal:1051`（TR19a 右键绝对滚动，松开后浏览器发的 contextmenu）只在远端红，baseline `5880645f` 与 head `cc09856d` 复跑都是 4 / 4 红，本机 head 与 baseline 都 4 / 4 过；合入 `39653798` 之后（含集成分支的 47p `263d65ac`「Linux 顺序不再多吞一次」）远端复跑 4 / 4 过，已被集成分支修掉（`regression/44b-43m-recheck.txt`）。远端那份里 43q 拖动、43j、46a 都过。
- 前一个实现方留下的本机回归：`regression/green-a.txt`（141 条，43q 拖动 1 红，同上）、`green-b.txt`（202 条，43j DISABLED / NOINPUT 与 46a 成绩卡焦点环 3 红，都是 30 s 超时；这三条在远端那份里都过）。

## 受影响的 spec 面

直接读改过的 testid / 类名 / 文案 / 几何的：49g、49h、49k、49l（新）；43q（`set-fold-bg`）、43u（LINK-HUE 发光色）、43p（标签头一行宽度）已随改；读 `footer-mods-summary-mods` 文字的 18e、22e、22g、22h4、22m、43i、43l、43r、49a、44b；读选歌页版式的 43c、43d、43e、43f、43g、43j、43m、43n、43o、43v、34d、33b、33c、46a、46i、43y。

## 范围外发现

1. `tests/43q-songselect-background.spec.ts:260-265`（拖动反例）本机 `--gpu` 在集成分支基线上就是 5 / 6 红、远端 6 / 6 过：判据是「按下后 40 ms 再移动 30 px，200 ms 的计时到点前 `revealDragged` 已置位」（`SongSelect.svelte:1378-1381`，官方 `MouseButtonEventManager.ClickDragDistance = 10`，framework `MouseButtonEventManager.cs:58`）；本机 rAF 约 32 fps，原因没查（超出本段），怀疑 `pointermove` 被帧对齐。
2. zh 的「Selected Mods」没翻译（`src/i18n/locales/zh/songSelect.ts:114`，键 `songSelect.wedge.selected_mods` 的值就是英文）；ja / ko 都翻了。若是有意保留请忽略。

## 收尾补做（换人之后）

- 核对前一个实现方留下的状态：四张票的代码与四份新 spec 都在，红 / 绿 / impeccable 证据在；缺的是第 3 轮截图、没拿到锁的回归（`final-own.json` 不存在）、合并后的重跑。
- 补拍第 3 轮与 49g 的第 4 轮截图并逐张看过；49h 补 1920×1080；本机重跑 43q / 43u 与四份新 spec；合并集成分支（`<pruned>`、`39653798`、`aa3cf019` 各一次）后重跑 check（三次都 0）与四份新 spec（前两次本机、最后一次远端），43p / 43i 在最终合并提交上走远端；存量回归改走远端；对照排查 43q 拖动红是本机既有问题。
