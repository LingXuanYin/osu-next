# c-notice348：主菜单常驻非官方说明（348）

分支 `impl/c-notice348`，末次提交 `a5039ebe9`，基于集成分支 `58a060da3`（347 的头），集成分支最新 `e541a7225` 已是本分支的祖先，无需再并。提交链（从旧到新）：`7c5510124` 先红 → `487d6efef` 实现 → `fb09ee078` 修测试 → `f9fd22458` 键盘修复 → `9d6c76080` 位置第二版 → `80dc98816` 位置第三版（底边正中） → `a5039ebe9` 底边距 7u。证据在同名子目录 `c-notice348/`（round0 至 round3、final、keyboard-red，共 6 组）。

## 结论

- 主菜单底边正中、提示卡正下方常驻一行：`su!webo 是 osu! 的非官方网页复刻，与 ppy 无关。` + 链接 `去玩官方 osu! →`（`https://osu.ppy.sh`，`target=_blank`，`rel="noopener noreferrer"`）。四语文案照票面定稿；项目名走 347 的 `APP_NAME` 插值（`{name}`）。
- 平时不透明度 0.5，悬停或键盘聚焦到不透明 1；链接有全站默认的 `:focus-visible` 环，Tab 可达。
- 键盘：焦点在链接上按 Enter 打开官方页，主菜单不展开（原先 Initial 态的展开会先 `preventDefault` 掉它）。修法只放行 `<a>` 的 Enter，在 `MainMenu.svelte` 的 `handleStageKeydown` 里，不动共享的 `shell/screenKeyScope.ts`。

## 检查

- `npm run check`（`a5039ebe9`）rc=0：单测 9907 条，9906 过、0 失败、1 条既有网络门控跳过；test:tools 9/9。
- 静态 `impeccable detect --json`：`MenuUnofficialNotice.svelte`、`MainMenu.svelte` 各 0 条。渲染态扫描（URL 模式要起浏览器）没跑，见「未验证」。
- 远端（标签 `c-notice348-*`，逐文件计数）：
  - 先红 `7c5510124`（`red-1`）：8 条全红。四语 4 条和悬停：说明元素不存在。键盘：等不到链接。两视口视觉：断言前的基线截图已落盘（初始、展开），悬停步骤等元素超时。
  - 键盘红 `fb09ee078`（`kbd-red-1`，产品代码仍是无修复的 `487d6efef`）：Enter 后 10 s 没有 popup。失败快照里焦点已回到 logo 按钮，即主菜单吃掉了链接的 Enter。红的原因对。
  - `v1` `487d6efef`：7 过 1 红。红的那条是测试写法问题（英文链接名，而这条用例没指定语言，默认界面是中文），已改为按角色在说明里找链接（`fb09ee078`），不是产品问题。
  - `v2` `9d6c76080`：8/8 过。`v3` `80dc98816`：8/8 过。
  - 终版 `a5039ebe9`：348 的 8 条 + 受影响的 19 个 spec 文件，共 187 条，187 过、0 失败、0 跳过（逐文件见下）。

## 处置（票 348）

- 做了。先红用例：`tests/348-main-menu-unofficial-notice.spec.ts`（8 条：四语、键盘、悬停、两视口视觉与几何）。红在 `7c5510124`，键盘分支的红在 `fb09ee078`。

## 核对票面说法

- 「字号与现有最小的辅助文字同档」：12u 与 `--font-size-caption2`（12px，`src/app.css:1402`）同档。仓内更小的是 10u（`LeaderboardPanel.svelte:718` 的排名数字、`Results.svelte:1137` 的游玩日期，后者官方 10 号 SemiBold），这两处不是说明这类辅助文字。1280×720 下 12u 约 10.7 px，偏小，见「待定」。
- 「先截图看现有元素都在哪，再选位」：红基线截图（`round0-red-baseline/`）显示左下、右下两角空着，居中只有提示卡。右下角是 FPS 计数器（`settings/FpsMeter.svelte:71-73`，固定 bottom/right 5），官方也把 FPSCounter 放在右下角（`OsuGame.cs:1163-1167`）；左下角空，但英文整句约 520 px（按宽度推算），会压到提示卡下面（round1-v1 的 zh 版已贴着提示卡角）；收窄宽度后 CJK 字中间折行（round2-v2）。于是改成底边正中一行，贴提示卡正下方（round3-v3、final）。官方提示卡同样在 `BottomCentre`（`MainMenu.cs:191-200`）。
- 「进出场跟着菜单淡入淡出」：结构上挂在 `.mm-content` 下（进场随它淡入），退场用 `--mm-bottom-scale/alpha`（与提示卡同一组变量）。没有逐帧采样，属于未验证。
- 「不挡按钮树、logo、音乐控制、工具栏和现有角标」：e2e 量了初始态与展开态下说明与提示卡、logo、按钮、工具栏的矩形，不相交；说明整句在视口内。音乐控制浮层在右上（`JukeboxPopover.svelte:638-646`），不在底部，未被遮挡。
- 「项目名照 347」：用 `APP_NAME`（`src/settings/buildInfo.ts`）插值，渲染结果与票面字面一致。

## 偏离

- 位置：票面给了「底部居中或底部一角」，实际选底边正中（理由见上）。
- 键盘：Enter 放行只针对 `<a>`，写在 `MainMenu.svelte` 本地，没有改共享的 `screenKeyScope.ts`。
- 测试：键盘用例不依赖界面语言（链接按角色在说明里找）。

## 未验证

- 读屏：没有用读屏实测。标记是 `<p>` 内含整句，`<a>` 的可访问名是链接文字。
- 进出场逐帧淡出：没有采样。
- Kiai 态：喷泉原点在底角 250u 处（`menuKiai.ts:310`），1280 视口下约在 222 px 与 1058 px，不在说明的横向范围（463–817 px）内；kiai 下的画面没有截，粒子飞散时是否压到说明没有核对。
- 渲染态扫描：impeccable 的 URL 模式没跑。本机浏览器没有用（截图全部来自远端）。
- 对比度：平时 0.5 不透明度的对比度没有量。

## 视觉（四轮）

- round0-red-baseline（红，无说明）：初始、展开基线。
- round1-v1：左下角一行。zh 版贴着提示卡左下角，几像素之差；英文版（约 520 px，按宽度推算，没截英文图）会压到提示卡下面。
- round2-v2：左下角收窄、折行。CJK 字中间折行（「无 / 关。」），不可接受。
- round3-v3：底边正中一行。1280 上底边距偏紧，字贴底边。
- final（`a5039ebe9`，底边距 7u）：1280×720 与 1920×1080 的初始、展开、悬停六张整屏图逐张看过，通过。说明在提示卡下方居中，按钮行与 logo 不碰，悬停时亮起、链接有下划线。

## 待定（谁来定）

- 字号 12u（1280×720 下约 10.7 px）与平时 0.5 不透明度，可读性偏低。这是口味与可读性的取舍：票面给了 12u 与 0.5。我的建议是先照票面；如要更清楚，字号 13u，再投一轮截图核对。

## 旁支

1. e2e 的默认 locale 是 `zh-CN`（`playwright.config.ts:26`）。写死英文断言的用例要显式 `locale`。`fb09ee078` 的修法就是这一条。
2. 本仓原先的 `src/**/*.svelte` 里没有 `<a>`（改动前 `git grep "<a[ >]"` 为空），说明的链接是第一个。47o 的 `dragstart` 全局拦截（`MenuCursor.svelte:63`）覆盖它，47o 本次全过。以后再加链接，键盘规则同样要顾到。

## 受影响面（终版 `a5039ebe9` 逐文件）

| spec | 条数 | 过 |
| --- | --- | --- |
| 05b-main-menu-overlay-gating | 35 | 35 |
| 05b-main-menu-routing | 7 | 7 |
| 05b-menu-tips | 3 | 3 |
| 05d-main-menu-expand-delay | 2 | 2 |
| 05e-shared-logo-handoff | 13 | 13 |
| 117-main-menu-ux | 10 | 10 |
| 135-menu-background-resume | 1 | 1 |
| 17e-menu-cursor | 12 | 12 |
| 190-stage-inert | 6 | 6 |
| 310-menu-tip-card | 15 | 15 |
| 33d-i18n | 10 | 10 |
| 347-display-name | 8 | 8 |
| 348-main-menu-unofficial-notice | 8 | 8 |
| 41-first-run | 22 | 22 |
| 46a-a11y | 19 | 19 |
| 46d2b-tip-wrap | 3 | 3 |
| 47o-no-select-no-native-drag | 5 | 5 |
| 49w-logo-focus-handoff | 3 | 3 |
| 49x-menu-resume-toplevel | 5 | 5 |
| 合计 | 187 | 187 |

全仓回归由 leader 跑。

## 证据

- `c-notice348/round0-red-baseline/`（8 个文件，红的基线，无说明，没有悬停图）、`round1-v1/`、`round2-v2/`、`round3-v3/`、`final/`（每组 10 个文件）：1280×720 与 1920×1080 的初始、展开两态各一张整屏 PNG 与几何 JSON，悬停态各一张整屏 PNG。
- `c-notice348/keyboard-red/error-context.md`：键盘红的失败快照。
