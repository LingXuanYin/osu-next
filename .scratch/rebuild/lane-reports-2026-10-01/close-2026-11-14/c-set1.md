# 收尾批次 c-set1（2026-11-14）

分支 `impl/c-set1`，基于集成分支 `rebuild/lanes-2026-10-01`（开工时 9fd43737，交付前依次并入 <pruned>、d4258ebc、76942f99）。证据在同名子目录 `c-set1/`。

| 票 | 处置 | 先红用例 |
| --- | --- | --- |
| 49y 设置抽屉不随缩放链 | 做了；brief 里「抽屉里的偏移向导」一条与代码不符，那一处跳过（见核对） | `tests/49y-settings-drawer-scale.spec.ts` 两条（等比、不溢出） |

## 49y：设置抽屉整块按 s1 等比

### 核对（brief 对代码与官方）

| brief 的说法 | 核对 | 结论 |
| --- | --- | --- |
| 抽屉宽 570·s1（侧栏 170 + 内容 400） | `src/app.css` 的 `--settings-sidebar-width` / `--settings-content-width` 是 `calc(var(--s1) * 170 / 400)` | 成立 |
| nub、轨道令牌是 px | `src/app.css` 的 `--settings-nub-height: 15px` 等四个 | 成立 |
| 恢复钮宽 28 px、裁剪窗 `min(24px, 22·s1)` | `RevertToDefaultButton.svelte` 原 :237、:274-275 | 成立 |
| 内部字号 / 控件 / 间距是 rem / px：大视口偏小、窄视口溢出 | 先红实测：1280×720 分区标题 24 px（应 22.5）、nub 宽 50（应 46.9）、恢复钮 28（应 26.25）；640×480 内容列 scrollWidth 307 > 250，皮肤导入右缘 412.8、显示态恢复钮右缘 360.5 越过抽屉右缘 356.3 | 成立 |
| 恢复钮裁剪窗截掉弹性过冲约 1 px | OutElasticQuarter 峰值 1.0322（数值求得）⇒ 按钮最远 18.58 单位；旧窗 `min(24px, 22·s1)` 只在 s1 < 0.845 时比 18.58 px 窄（1024×600 下 17.19 px，截 1.4 px）；1280×720 不截 | 小视口成立 |
| 官方面板在外层缩放里 | `OsuGame.cs:1147`（`CreateScalingContainer` 用 `ScalingMode.Everything`）、`:1227`（`Settings = new SettingsOverlay(), leftFloatingOverlayContent.Add`）、`:940-942`；`SettingsPanel.cs:44`、`:49` @ pinned-b11b274d | 成立 |
| Key interfaces 列了「抽屉里的……偏移向导」 | `OffsetWizard.svelte` 不在抽屉里：它是 `App.svelte` 与 `.settings-overlay` 并列挂的独立整屏（`{#if offsetWizardOpen}`），官方没有对应物（`OffsetWizard.svelte:2-3`）。抽屉里的是 09b 的偏移调整控件（`SettingsScreen.svelte` 的 `.offset-control`） | **不符，跳过**：整屏向导不改；抽屉里的偏移调整控件已按 s1 |

### 做法

- 单位直接用 `--s1`（46c 在本文件的骨架已经这样写）；没有官方常量的长度，照 1024×768 下原来的像素数当单位数，rem 按 16 折算。1 px 描边与 2 px 焦点环不缩（brief「1 px 描边与发丝线不缩」；焦点环不是官方几何，缩了窄视口看不清）。
- **全站令牌在抽屉根节点上重新声明**（`SettingsScreen.svelte` 的 `.settings-screen`）：`--font-size-body / caption1 / caption2 / section / subsection`、`--radius-sm / md / lg`、`--settings-nub-height / width / border`、`--settings-track-height` 改写成 `calc(var(--s1) * N)`，根节点同时写 `font-size`。抽屉里读这些令牌的地方（含 `sliderTrack.ts` 写的行内轨道背景）一起缩放；过渡屏右栏、回放面板读的仍是 `app.css` 的 px（49z、50a 的范围，未动）。
- 字面量：`SettingsScreen.svelte` 51 处、`KeybindsPanel.svelte` 26 处改成 `calc(var(--s1) * N)`。
- 原生按钮（关闭、改键标签页、键位槽、取消 / 清除、冲突对话框按钮、皮肤改名 / 删除、文件选择框）：UA 字号 13.333 px 照当单位数；UA 的 `line-height: normal` 由 Chromium 按字体度量取整、不随字号线性缩放（回归第 1 轮读到 1280×720 下键位槽比等比值高 1.3 px），改用全站行高 1.5（`--line-height-normal`）。
- 下拉：抽屉里 10 个 `Dropdown` 传 `unit="var(--s1)"`（组件本来就按 `--dd-u` 出尺寸，菜单挂 body 时折成 px）；`Dropdown.svelte` 只改头注释。偏移控件恢复钮的槽高 `2rem` → `calc(var(--s1) * 32)`。
- 恢复钮（settings 样式只在抽屉里用）：宽 / 起点 / 圆角 / 图标乘 `--s1`；裁剪窗 `calc(var(--s1) * 22)` 不封顶（18.58 < 22，过冲不再被裁，窗也不越出内容列）；位移关键帧写 `translateX(calc(var(--s1) * x))`。
- `tests/32f-settings-revert.spec.ts` 过渡取样的期望平移乘 s1（默认视口 1280×720，s1 = 0.9375）。
- 没做的：窄视口另一套版式（官方没有，brief 排除）；整屏偏移向导（见核对）。

### 新 spec 与判据

`tests/49y-settings-drawer-scale.spec.ts`：

1. 等比：主面板 14 个锚点（分区 / 小节标题字号、条目标签字号、侧栏分区名字号、nub 宽高、滑条高、滑条标签宽、下拉高宽、恢复钮宽、快捷操作按钮高、配置按钮高、搜索框高）、改键子面板 11 个锚点（标题字号、返回钮高、标签页字号与高、规则集下拉高、键位槽字号宽高、动作名字号、行恢复钮宽、全部恢复按钮高），1280×720 / 1920×1080 / 2560×1440 下 = 1024×768 读数 × s1（±1 px）。带 1 px 描边、高度由内容撑开的三个元素（搜索框、标签页、键位槽）量去掉上下边框的高：描边按票面不缩，2560×1440 下整盒会差 1.75 px。
2. 不溢出：八个视口（brief 列的）下文档、`.settings-overlay`、设置屏、侧栏、内容列无横向滚动；内容列里的开关、滑条、`*-value` 数值、下拉触发器、皮肤导入、恢复钮（一个处于显示态）、所有按钮的右缘都不越过抽屉右缘。改键子面板同样核（右缘取子面板自己的右缘：子面板从收起侧栏右侧起、宽 570·s1，比抽屉向右多 70·s1，是 32d 的既有版式）。

### 先红 → 改后 → 拔线

- 先红（`c-set1/49y-red.txt`，改动前的源码）：等比用例 1280×720 下 10 个锚点不等比；不溢出用例 640×480 红（内容列 scrollWidth 307 > 250、皮肤导入与显示态恢复钮越过抽屉右缘）。
- 改后：`c-set1/49y-after-final.txt` 2/2 过。
- 拔线（brief 验收要求）：变异副本里 `.settings-screen` 加 `--s1: 1px`（抽屉单位换回 1 px，抽屉宽仍是 570·s1，因为宽度令牌在 `:root` 上算好），同一 spec 两条都红（`c-set1/49y-mutant-s1-1px.txt`：1280×720 分区标题 24 ≠ 22.5；640×480 内容列 scrollWidth 311 > 250）。

### 回归（本机，`--gpu`）

- 第 1 轮（`c-set1/49y-regression-1.txt`，20 个 spec 258 条）：253 过、5 红。
  - `49y` 等比：子面板键位槽、动作行高 1280×720 差 1.3 px（原生按钮 `line-height: normal` 取整）→ 改用全站行高修掉。
  - `17e-menu-cursor` R1、`42-confirm-dialog` 按住时长：工单列的本机已知环境红。
  - `46a-a11y` :393（选歌页焦点环，不经过设置抽屉）、:975（成绩卡焦点环）：见下。
- 第 2 轮（`c-set1/49y-regression-2.txt`，49y + 46a + 32e，29 条）：26 过、3 红（49y 子面板 2560×1440 三个带 1 px 描边的锚点差 1.75 px → 改成量去掉边框的高；46a :393、:975）。
- 末轮：49y 2/2 过（`c-set1/49y-after-final.txt`）。
- 末轮补跑（行高改动之后的最终构建；`c-set1/49y-regression-final.txt`）：32c、32d、32f、46c、46i、39c-skin-manage 共 75 条，74 过、1 红：32c B「抽屉进场动画时长 600 ms」读到空的动画列表（`expect.poll` 第一次取样时 600 ms 的进场已经走完）。这条在第 1 轮回归里过；本票没碰进场过渡（`App.svelte` 的 `settingsDrawerIn` 与 `.settings-overlay` 未改）。同一构建单跑 ×3 全过（`c-set1/49y-32c-B-x3.txt`）⇒ 判为负载下的取样时序间歇。
- 46a 两条的定性（基线 = `tools/local/mut-copy.mjs` 建的副本，五个改过的源文件换回 9fd43737）：
  - :975（成绩卡焦点环）：基线副本上同样红过一次（`c-set1/49y-baseline-46a.txt`，`page.screenshot` 30 s 超时），另一次整份 46a 在基线上 24/24 过（`c-set1/49y-baseline-46a-full.txt`）⇒ 两边都是间歇。
  - :393（选歌页焦点环）：本分支单跑 ×3 是 2 过 1 红（`c-set1/49y-46a-393-branch-x3.txt`），基线 2/2 过。红的那次 trace：48 次 Tab 共 5.6 s，之后对 `sort-direction` 的 `evaluate` 挂了 20 多 s 直到超时，而失败现场的页面快照里「升序」按钮在（`error-context.md`）⇒ 是页面主线程卡住，不是元素没了。这条用例全程在选歌页、不打开设置抽屉；本票改的三个组件只在抽屉里挂载，`app.css` 与 `Dropdown.svelte` 只改了注释，选歌页的 DOM 与样式与基线逐字节相同。判为间歇（与本票无关），样本小，请远端全量时留意这条。

32c（B 见上）、32d、32f、46c、46i、09b、20b、32b、32e、33a、33c、38f、39c-skin-manage、44a、44e、46d2b、05b-overlay-gating 全过。

### 交付前并入 d4258ebc 之后

- 集成分支并入 c-ss1、c-taiko 两段（合并提交 2b892da7），无冲突；并进来的源码都不在本票的文件里（`git diff --stat 664b5363 HEAD -- src/app.css src/settings src/shell/Dropdown.svelte` 为空）。
- `npm run check` 退出 0，9091/9091（末 20 行 `c-set1/check-tail20.txt`）。
- 重建后跑本段 spec（49y、32f、32c、32d、32e、46c、46i，75 条；`c-set1/49y-post-merge-0458e8b5.txt`）：74 过、1 红，红的还是 32c B，位置与上一轮一样是 [2/75]（全新构建后第一个浏览器的第二条用例）。
- 32c B 的定性：失败 trace 里，同一条用例在打开抽屉之前点主菜单「开始」按钮就用了 1259 ms，点工具栏「设置」1255 ms，第一次轮询光定位 `.settings-overlay` 就 632 ms。整页在冷启动时被拖慢，第一次读 `getAnimations()` 时 600 ms 的进场已经走完，列表为空。本票没有给抽屉挂载加任何脚本工作：`Dropdown` 的宽度探针只在展开菜单时读（`Dropdown.svelte:192`、`:141`），探针元素传不传 `unit` 都在。用例本身要在 600 ms 窗口里取样，负载一重就会漏，这是用例的写法问题，不是本票的回归（见范围外 2）。合并后的同一构建上单跑 32c 整份：25/25 过（`c-set1/49y-post-merge-32c-rerun.txt`）。

### 交付前再并入 76942f99（c-watch 段）之后

- 无冲突；集成分支这一侧没动本票的文件。语义上有交集的是 50b：回放面板 `WatchControls.svelte:322`、`:349` 挂了 `RevertToDefaultButton`，用的是 `variant="player"`，本票只改 settings 样式；面板自己在根节点上用 `--hud-u` 重新声明 `--settings-nub-*`（`WatchControls.svelte:369-375`），与本票在 `.settings-screen` 上的做法同构，互不影响。
- `npm run check` 退出 0，9091/9091（末 20 行 `c-set1/check-tail20.txt`，已换成这一次的）。
- 重建后跑本段 spec 加上读同一组件、同一组令牌的 50a、50b、16e（94 条；`c-set1/49y-post-merge-1781dd57.txt`）：94/94 过，32c B 这次也过。

### impeccable

`detect --json` 对 `SettingsScreen.svelte`、`KeybindsPanel.svelte`、`RevertToDefaultButton.svelte`、`Dropdown.svelte`、`app.css`：全部 `[]`（`c-set1/49y-impeccable-*.json`；改行高之后对三个 settings 文件重跑仍是 `[]`）。静态模式只覆盖部分规则。

### 视觉三轮（`tools/local/shot.mjs`，D3D11 硬件渲染；截图脚本去掉 headless 的 `--hide-scrollbars`，内容列滚动条像真浏览器一样占 15 px；脚本存为 `c-set1/49y-shots/drawer-shot.mjs.txt`）

每轮 5 个视口（1024×768、1920×1080、640×480、390×844、360×640）× 5 个画面（顶部、皮肤、音频、mania、改键子面板），脚本同时量横向溢出，三轮的 `r*-report.json` 都是 10 个画面 `out: []`。挑出的 PNG 在 `c-set1/49y-shots/`。

- 第 1 轮：1920×1080 与 1024×768 是同一张版面放大 1.406 倍（标题、开关、下拉、按钮比例一致）；390×844、360×640 整块缩小，没有越界。看到的问题：截图脚本改了主音量，触发音量浮层盖住抽屉，窄视口下几乎看不到内容（浮层本身不缩放，见范围外 1）——改脚本，不动音量。
- 第 2 轮：换成开关与偏移触发恢复钮、加一张展开的语言下拉。1920×1080 菜单字号、内边距与触发器同比；390×844 菜单同样缩小、落在触发器下方；恢复钮在开关右侧完整显示。没有新问题。
- 第 3 轮（改行高、并入集成分支之后重建）：改键子面板标签页、键位槽在 1920×1080 下与 1024×768 同比；640×480 音频分区的数值、恢复钮、偏移按钮都在抽屉内；1024×768 mania 一节滚动速度数值折到下一行，与改动前 1024×768 的版式相同。

窄视口（390、360 宽）下抽屉里的字很小（s1 = 0.38 / 0.35，正文约 6 px），这是官方整块缩放的直接结果（brief「不另做窄屏版式」），可读性只有所有者看了能定。

### 受影响的 spec 面（给远端全量）

直接：`49y-settings-drawer-scale`、`32f-settings-revert`（改了期望）、`32c-settings-drawer`、`32d-settings-entries`、`32e-keybind-override-persist`、`46c-scaling-chain`、`46i-dropdown`（设置抽屉里的 Form 下拉单位从 1 px 变成 s1）。
间接（打开抽屉、点抽屉里的控件或量抽屉文字）：`09b-audio-offset`、`17e-menu-cursor`、`20b-mania-scroll-settings`、`32b-settings-reach-game`、`33a/33c-i18n`、`38f-global-actions`、`39c-skin-manage`、`44a/44e-ui-sounds`、`46a-a11y`（改键面板对比度）、`46d2b-shadow`、`05b-main-menu-overlay-gating`，以及其余打开设置抽屉的 spec（`git grep -l "toolbar-settings\|settings-screen" -- tests`）。

### 范围外发现

1. 音量浮层不随外层缩放：`src/shell/VolumeOverlay.svelte:271`（`width: 300px`）、`:279-280`、`:287`（`--vm-size: 125px`）、`:199`（逐条 `{meter.size}px`）都是固定 px。官方 `VolumeOverlay` 与设置面板挂在同一个 `leftFloatingOverlayContent`（`OsuGame.cs:1195`），在外层 `ScalingContainer(Everything)` 里，应同样 × s1。现象：390×844 下三个音量圈约占屏宽 2/3，盖住设置抽屉（第 1 轮截图 `r1-390x844-1-top.png`）。
2. `tests/32c-settings-drawer.spec.ts:149`（B 时序）要在抽屉 600 ms 的进场里用 `expect.poll` 读到 `getAnimations()`；页面主线程一忙（冷启动、别的槽位在构建），第一次取样就晚于进场结束，读到空列表。本段两次整批回归都红在这条（都在 [2/75]），单跑都过。可以改成在点击之前用 `page.evaluate` 包一层 `Element.prototype.animate`（Svelte 5 的 css 过渡走它），记下抽屉那次调用传入的 `duration`，就不依赖取样时机了。
