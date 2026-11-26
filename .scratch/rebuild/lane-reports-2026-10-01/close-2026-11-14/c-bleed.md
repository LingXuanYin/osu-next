# c-bleed：136 选歌页轮播出血（B-07 后半）

分支 `impl/c-bleed`。证据在同名目录 `c-bleed/136/`。官方引用都是 `../ppy-osu-ref/osu` @ `pinned-b11b274d`。

## 结论

- 做了。面板现在滑到筛选栏下面、页脚后面，被筛选栏的楔形底和页脚盖住；选中项居中、滚到顶 / 底的屏幕落点与 136 之前相同（本来就照官方，现在滚动位置逐值等于官方 `Scroll.Current`）。
- 筛选栏补了官方的 `WedgeBackground` 楔形底，推翻 43f「楔形不在筛选块内」的取舍（按 136 裁定）。
- 滚动帧间隔不比改前差（远端 60 Hz，各 5 次）：p50 / p95 相同（16.7 / 16.8 ms），最长帧改前 167–200 ms、改后 17–33 ms；挂载面板 10 → 13 块（多出的是出血区里的面板）。改前、改后两批不是严格同时开跑（改前 02:15 起、改后 02:17:45 起，有重叠），见「验收读数」。
- 存量几何探针（43c / 43g / 43m / 43n / 43o 与 43v、49n 的 helper）改为：居中线、可视区按轮播盒（占位盒 `beatmap-sets-box`）读，内容坐标、虚拟化按滚动元素读。另修了两条被出血带出来的测试缺陷（43m TR20b 比较基准、43n 位置阻尼的探针选择），原因见「受影响的存量 spec」。
- 并入集成分支 `2f6613a4` 之后（合并提交 `84717c68`，无冲突）：`npm run check` 退出 0（9535/9535，尾 20 行 `136/check-tail.txt`）；本机 `--gpu` `tests/120-songselect-ux.spec.ts` 20/20（`136/local-120.txt`）；远端本段 9 份 spec 131/131（`136/regress/final-1-summary.txt`）。
- 远端回归 20 份 spec（并入前 `c79539a4`）：236 通过、2 失败（上面那两条测试缺陷），修后两条 ×5 10/10。

## 核对（brief 的说法对官方源码与本仓代码）

| brief 说法 | 核对 | 结论 |
| --- | --- | --- |
| `SongSelect.cs:276-277` BleedTop = 131 + 5、BleedBottom = 50 + 5 | 原文如此；`Carousel.cs:318` `Scroll.Masking = false`，`:961-963` 可视区 = `[Current − BleedTop, Current + DrawHeight + BleedBottom]`、vhh = (DrawHeight + 两段出血)/2 | 成立 |
| `FilterControl.cs:108-201` 筛选块铺在水平镜像的 `WedgeBackground` 上 | 实际在 `:97-107`（`:108` 起是内容流）：`Container { CornerRadius = 10, Masking }` 里一块 `WedgeBackground { Anchor = TopRight, Scale = (−1, 1) }`；整块 `:92-93` `Shear`、`Margin { Top = −10, Right = −40 }`；`WedgeBackground.cs:14` 是 `InputBlockingContainer`，`:37-50` 七成实色 `Background5 × 0.9`、三成渐到 0.6 | 成立（行号差几行） |
| `carouselGeometry` 用底边对齐把出血折进框里 | 成立：`centre = 滚动口高 + BleedBottom − vhh`、`tail = vhh` | 成立 |
| 测试 helper `listGeometry` / `centreLine` 读 `beatmap-sets` 的 rect | 成立（43m helper、43o、43g `snap`、43n `snapshot`、43c 的 TAIL） | 成立 |

## 改法

- `src/screens/songSelectLayout.ts` `carouselGeometry`：滚动元素 = 官方整个可视区，底 = 屏幕底。居中线 = `滚动口高 − vhh`，尾部留白 = `vhh + BleedBottom`（未夹取时）。首部、两道夹取照旧。推导写在函数注释里：官方可滚范围 = 总高 + BleedTop + BleedBottom，本仓 `首部 + 总高 + 尾部 − 滚动口高` 逐值相等。
- `src/screens/SongSelect.svelte`：
  - `.ss-list` 改为在右列里绝对定位：`top: 0`（选歌页顶）、`bottom: −页脚高`（屏幕底），左右同右列内容盒。原位置放占位盒 `.ss-list-box`（`data-testid="beatmap-sets-box"`），吃满右列剩余高度、不接指针。
  - 无结果占位搬进占位盒（官方 `SongSelect.cs:284` 在轮播盒里居中），不随出血跑到整页正中。
  - 绝对滚动（右键 / `absoluteScrollSongList`）照官方以轮播盒为滚动容器：视口 = 占位盒高、指针 y 从占位盒顶量、内容 = 占位盒高 + 可滚范围（`Carousel.cs:316-319`：出血只扩可视区，不扩 `DrawHeight`）。
  - `scroll-padding-top/bottom` = 两段出血：浏览器「滚进视野」（键盘焦点）以轮播盒为准，不把面板停在筛选栏或页脚下。
  - 筛选栏 `.ss-controls` 加 `position: relative; z-index: 1`（盖在绝对定位的列表上），里面加楔形底 `.ss-filter-wedge`：上沿到筛选栏顶上方 15 单位（官方 `Margin.Top = −10` + 内容 `Padding.Top = 15`）、下沿 +2、右缘越过屏幕边 40 单位，斜切与圆角同左列楔形（`matrix(1,0,−0.2,1,0,0)`、原点右上、圆角 10 单位），颜色沿用左列楔形的取法（七成实色、三成渐到 60%，水平镜像），色值本仓令牌。接指针（官方 `InputBlockingContainer`）。

## 先红

- 单测（`src/screens/songSelectLayout.test.mts`）：两条新用例 + 一条改写，接线前 3 红（`136/red/unit-red.txt`）：
  - 「照官方」：居中线 = vhh、尾部 = vhh + 55u；
  - 「最大滚动量 = 官方 `Scroll` 的可滚范围；滚到顶 / 底时首末项屏幕 y 与官方相同」（五档视口）；
  - 「两道夹取」按含下出血的滚动口重写。
- e2e：`tests/120-songselect-ux.spec.ts` 的 `test.fixme('B-07 出血…')` 改成正式用例 `:539`，在临时分支 `impl/c-bleed-red`（`709c55b4`，只有测试）上远端跑红：「面板的裁剪区伸到筛选栏底之上」失败（`136/red/e2e-red-remote.txt`）。用例除出血几何外还查：楔形底存在、顶到选歌页顶之上、接指针；筛选栏底边内侧与页脚正中的取样点下面有面板、最上层是筛选栏 / 页脚；轮播盒与页脚之间那 5 单位里面板露在最上层。

## 验收读数

- 元件级 DPR 2 截图（远端，`120` spec `:582`，列表滚到中段，右列整条到屏幕底）：`136/dpr2/{before,after}-{1280x720,1920x1080,1024x768}.png`。改前面板在筛选栏下方 5 单位、页脚上方 5 单位处被硬切；改后面板一直排到筛选栏的楔形底下沿（被它挡住），底部在轮播盒与页脚之间露出一截再被页脚盖住，与官方一致。
- 视觉轮次（亲眼看 PNG）：
  - 第 1 轮本机 DPR 2，三档视口 × 滚到顶 / 中 / 底（`136/shots-r1/`）：楔形底盖住滑过的面板，滚到底时末项落在居中线上方、滚到顶时首项在居中线下方 136 单位，logo 不压末项；
  - 第 2 轮远端 DPR 2 改前 / 改后对照（上一条）。
  - 各轮都没看出缺陷。
- 滚动帧间隔（远端 RTX 4090 D、60 Hz，`120` spec `:607`：每帧 scrollTop += 6、180 帧，×5）：

  | | p50 | p95 | 最长帧 | > 25 ms 的帧 | 挂载面板 |
  | --- | --- | --- | --- | --- | --- |
  | 改前（`709c55b4` 产品 = 集成分支） | 16.7 | 16.8 | 166.6–200 | 2–7 | 10 |
  | 改后（`c79539a4`） | 16.7 | 16.7–16.8 | 16.8–33.4 | 0–4 | 13 |

  原始数据 `136/frames/scroll-frames-{before,after}.json`。改前最长帧更长，我没有查原因（改后没有变差，不在本票之内）；两批在远端不同槽位、开跑时刻差 2.5 分钟，不是严格同一负载。

## impeccable

`detect --json src/screens/SongSelect.svelte`：改前（`45b4bde7` 的同一文件）与改后都是 `[]`（`136/impeccable-{before,after}.json`）。静态模式只覆盖一部分规则。

## 受影响的存量 spec

远端 `c-bleed-green-1`（`c79539a4`，20 份）：236 通过、2 失败（`136/regress/`）：

- `43m-songselect-keyboard-traversal.spec.ts:1257` TR20b：「失焦之后列表不该动」比的是**预测值** `at1`（238.426），实测停点取过整是 239，差 0.574 > 0.5。这是测试缺陷：预测是小数、远端 scrollTop 存整数，两者本来就差到 0.5，再叠 0.5 公差就擦线；出血改了几何输入，小数部分换了个值就露出来。同文件其余「没动」判据都比实测值（`held`、`afterBlur`）。改为比实测停点。
- `43n-songselect-panel-motion.spec.ts:535` 位置阻尼：探针取「第 8 个挂载的面板」，136 之前它恰好是选中项。出血后上方多挂载两三块，第 8 块落到选中项上方，点相邻面板时它不动（官方间距只在原选中项与新选中项之间挪 9u），读不到衰减。改为直接取选中项。
- 修后复跑（`<pruned>`，两条 ×5）：10/10（`136/regress/fix-1-summary.txt`）。

改过的 spec / helper：`120`、`43c-songselect-columns`、`43c-layout-seams`、`43g`、`43m-songselect-keyboard-traversal`、`43n-songselect-panel-motion`、`43o-songselect-set-panels-group-folding`、`43v-panel-context-menu`、`49n-group-header-menu-and-spread-eye`、`helpers/songSelect43m.ts`、`helpers/songSelect43v.ts`。
回归清单（远端全绿或已修）：上面这些，加 `43m-c-global-selection`、`43n-triangles`、`46a-a11y`、`49q-songselect-left-dim`、`43e-songselect-active-contrast`、`49m-restore-filtered-played`、`05b-r11-d28-arms`、`28b-2-music-duck`、`43y-songselect-resume-keeps-filters`、`33b-i18n`、`43o-d162-raw-loader-forget`。
全仓里还读 `beatmap-sets` 矩形的：`helpers/songSelect43o.ts` 的 `revealed`（取列表中心滚轮，中心仍在轮播盒内，没改）、`34c-drag-drop-import`、`16b-s4-shared-parts`（只认存在）。

## 与官方不同的取舍

- 楔形底的左缘对齐右列左缘：官方内容左内边距 2（`FilterControl.cs:113`），本仓控件贴列左缘，楔形底跟控件对齐。
