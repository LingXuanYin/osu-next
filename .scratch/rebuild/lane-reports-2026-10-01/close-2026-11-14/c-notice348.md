# c-notice348：主菜单常驻非官方说明（348）

分支 `impl/c-notice348`，代码末次提交 `601ddf6e5`（并入集成分支后的合并提交），基于集成分支 `58a060da3`（347 的头）。提交链（从旧到新）：`7c5510124` 先红 → `487d6efef` 实现 → `fb09ee078` 修测试 → `f9fd22458` 键盘修复 → `9d6c76080` 位置第二版 → `80dc98816` 位置第三版（底边正中）→ `a5039ebe9` 底边距 7u → `887965285` 报告与证据（第一版）→ `809f1c1a1` 先红（二）：退场逐帧 → `6b535b15b` 修退场拖尾（分层）→ `7e27f572b` 报告与证据（二）→ `e0b5440c1` 键盘焦点态断言、截图时的卡片阶段记录 → `601ddf6e5` 并入集成分支 `448ecddb6`（交付前合并，无冲突）→ 最后一个提交是本报告的最终版。集成分支在 `58a060da3` 之后只多了 347 的三个提交（审查小改、合并、关票），涉及 `src/boot/BootPrecompile.svelte`、`tests/347-display-name.spec.ts` 与票面文件，和本票的文件不相交。

证据在同名子目录 `c-notice348/`：`round0-red-baseline/`、`round1-v1/`、`round2-v2/`、`round3-v3/`、`final/`（`a5039ebe9` 的结构）、`round4-fix/`（`6b535b15b` 的结构）、`keyboard-red/`、`exit-fade-red/`、`focus-mutant-red/`、`hover-tip-phase/`，另有 `check-final.txt`、`remote-runs.txt`。

## 结论

- 主菜单底边正中、提示卡正下方常驻一行：`su!webo 是 osu! 的非官方网页复刻，与 ppy 无关。` + 链接 `去玩官方 osu! →`（`https://osu.ppy.sh`，`target=_blank`，`rel="noopener noreferrer"`）。四语文案照票面定稿；项目名走 347 的 `APP_NAME` 插值（`{name}`）。
- 平时不透明度 0.5，悬停或聚焦到链接时到不透明 1（悬停与键盘两个用例都有断言；键盘那条做过变异对照，去掉焦点态规则会红）；链接有全站默认的 `:focus-visible` 环，Tab 可达。
- 退场：说明随底部元素组一起淡出，与提示卡逐帧同步。e2e 逐帧采样，先红后绿（见「检查」）。
- 键盘：焦点在链接上按 Enter 打开官方页，主菜单不展开（原先 Initial 态的展开会先 `preventDefault` 掉它）。修法只放行 `<a>` 的 Enter，在 `MainMenu.svelte` 的 `handleStageKeydown` 里，不动共享的 `shell/screenKeyScope.ts`。

## 检查

- `npm run check`（`601ddf6e5`，合并后的最终代码，本机，共享 check 锁下）退出码 0：单测 9907 条，9906 过、0 失败、1 条既有网络门控跳过；test:tools 9/9。汇总行见 `check-final.txt`。
- 静态 `impeccable detect --json`：`MainMenu.svelte`、`MenuUnofficialNotice.svelte` 各 0 条。扫描在 `6b535b15b` 做的；此后这两个文件和 `src/screens/menu`、`src/i18n`、`src/app.css` 没有改动，`git diff` 核对为空。渲染态扫描（`--cdp`）没跑，见「未验证」。
- 远端（标签 `c-notice348-*`，逐文件计数见 `remote-runs.txt`）：
  - 先红 `7c5510124`（`red-1`）：8 条全红。四语 4 条和悬停：说明元素不存在。键盘：等不到链接。两视口视觉：断言前的基线截图已落盘（初始、展开），悬停步骤等元素超时。
  - 键盘红 `fb09ee078`（`kbd-red-1`，产品代码仍是无修复的 `487d6efef`）：Enter 后 10 s 没有 popup。失败快照里焦点已回到 logo 按钮，即主菜单吃掉了链接的 Enter。红的原因对。
  - `v1` `487d6efef`：7 过 1 红。红的那条是测试写法问题（英文链接名，而这条用例没指定语言，默认界面是中文），已改为按角色在说明里找链接（`fb09ee078`），不是产品问题。
  - `v2` `9d6c76080`：8/8 过。`v3` `80dc98816`：8/8 过。`final` `a5039ebe9`：8 条加受影响的 19 个 spec 共 187 条全过（已被下面的结果取代）。
  - 退场红 `809f1c1a1`（`red2-1`）：348 spec 18 条，17 过，1 红（退场逐帧用例），每帧误差最大 0.30（阈值 0.02）。失败快照与断言见 `exit-fade-red/`。误差的形状与外层过渡的拖尾一致，这是推断，没有单独复现。
  - 退场绿 `6b535b15b`（`fix-1`，合并之前）：受影响的 19 个 spec 共 197 条，197 过、0 失败、0 跳过；其中 348 spec 18/18。
  - 变异对照 `a169a3389`（`mut-1`，临时提交，不在分支上，只去掉 `:focus-within` 那条规则）：键盘用例 1 红，失败在新增的焦点态断言（期望 1，实际 0.5）。见 `focus-mutant-red/`。
  - 终版 `601ddf6e5`（`fin-1`，合并后）：同一 19 个 spec 共 197 条，192 过、0 失败、5 跳过。跳过的 5 条是 347 的取证用例（`tests/347-display-name.spec.ts` 写明只在设了 `OW_347_SHOTS` 时跑，随集成分支带入）。348 spec 18/18。

## 处置（票 348）

- 做了。先红用例：`tests/348-main-menu-unofficial-notice.spec.ts`，18 条：
  - 四语：`主菜单上有一行说明与指向官方的链接（zh-CN / en-US / ja-JP / ko-KR）`；
  - 几何：`说明一行、在视口内、不压提示卡与 logo`（四语 × 1280×720、1920×1080，共 8 条）；
  - 键盘：`键盘：Tab 到链接，焦点环可见；Enter 打开官方页（新标签），主菜单不展开`（内含焦点态断言：未聚焦时说明里层 0.5，聚焦链接后到 1）；
  - 悬停：`悬停：平时半透明，悬停到不透明`；
  - 退场：`退场：说明跟着菜单淡出，与提示卡逐帧同步（不拖尾）`。读的是 `.mm-tip`（承接 `--mm-bottom-alpha` 的外层，没有过渡），不是卡片本体；
  - 英文截图：`视觉：英文整句一行（1280×720，初始态与悬停态）`；
  - 视觉：`视觉：1280×720 整屏截图与几何（初始、展开、悬停）`、`视觉：1920×1080 整屏截图与几何（初始、展开、悬停）`。
- 红在 `7c5510124`（基础 8 条）、`fb09ee078`（键盘分支）、`809f1c1a1`（退场逐帧）、`a169a3389`（变异对照：去掉 `:focus-within` 后，键盘用例的焦点态断言红，见 `focus-mutant-red/`；这个提交不在任何分支上）。

## 核对票面说法

- 「字号与现有最小的辅助文字同档」：12u 与 `--font-size-caption2`（12px，`src/app.css:1402`）同档。仓内更小的是 10u（`LeaderboardPanel.svelte:718` 的排名数字、`Results.svelte:1137` 的游玩日期，后者官方 10 号 SemiBold），这两处不是说明这类辅助文字。1280×720 下 12u 约 10.7 px，偏小，见「待定」。
- 「先截图看现有元素都在哪，再选位」：红基线截图（`round0-red-baseline/`）显示左下、右下两角空着，居中只有提示卡。右下角是 FPS 计数器（`settings/FpsMeter.svelte:71-73`，固定 bottom/right 5），官方也把 FPSCounter 放在右下角（`OsuGame.cs:1163-1167`）；左下角空，但英文整句约 520 px（按宽度推算），会压到提示卡下面（round1-v1 的 zh 版已贴着提示卡角）；收窄宽度后 CJK 字中间折行（round2-v2）。于是改成底边正中一行，贴提示卡正下方（round3-v3、final）。官方提示卡同样在 `BottomCentre`（`MainMenu.cs:191-200`）。
- 「进出场跟着菜单淡入淡出」：退场已验证。逐帧采样：说明的有效不透明度等于 0.5 × 提示卡的不透明度，误差 ≤ 0.02（`退场：…` 用例，先红后绿）。进场随 `.mm-content` 淡入，结构上如此，没有逐帧采样。
- 「不挡按钮树、logo、音乐控制、工具栏和现有角标」：e2e 量了初始态与展开态下说明与提示卡、logo、按钮、工具栏的矩形，不相交；说明整句在视口内。音乐控制浮层在右上（`JukeboxPopover.svelte:638-646`），不在底部，未被遮挡。
- 「项目名照 347」：用 `APP_NAME`（`src/settings/buildInfo.ts`）插值，渲染结果与票面字面一致。

## 偏离

- 位置：票面给了「底部居中或底部一角」，实际选底边正中（理由见上）。
- 键盘：Enter 放行只针对 `<a>`，写在 `MainMenu.svelte` 本地，没有改共享的 `screenKeyScope.ts`。
- 测试：键盘用例不依赖界面语言（链接按角色在说明里找）。
- 结构：说明分两层（外层跟退场的底部 alpha，里层管 0.5 与悬停过渡）。这是为了退场不拖尾，不改版面（两版几何逐项相同，见「视觉」）。

## 未验证

- 读屏：没有用读屏实测。标记是 `<p>` 内含整句，`<a>` 的可访问名是链接文字。
- 进场逐帧淡入：没有采样（退场已采样）。
- Kiai 态：喷泉原点在底角 250u 处（`menuKiai.ts:310`），1280 视口下约在 222 px 与 1058 px，不在说明的横向范围（463–817 px）内；kiai 下的画面没有截，粒子飞散时是否压到说明没有核对。
- 渲染态扫描：impeccable 的 URL 模式（`--cdp`）没跑。本机浏览器没有用（截图全部来自远端）。
- 对比度：平时 0.5 不透明度的对比度没有量。

## 视觉

- `round0-red-baseline`（红，无说明）：初始、展开基线。
- `round1-v1`：左下角一行。zh 版贴着提示卡左下角，几像素之差；英文版（约 520 px，按宽度推算，没截英文图）会压到提示卡下面。
- `round2-v2`：左下角收窄、折行。CJK 字中间折行（「无 / 关。」），不可接受。
- `round3-v3`：底边正中一行。1280 上底边距偏紧，字贴底边。
- `final`（`a5039ebe9`，底边距 7u）：1280×720 与 1920×1080 的初始、展开、悬停六张整屏图逐张看过，通过。说明在提示卡下方居中，按钮行与 logo 不碰，悬停时亮起、链接有下划线。
- `round4-fix`（`6b535b15b`，两层结构）：1280×720 的初始与悬停图、1920×1080 的悬停图、英文 1280 的初始与悬停图，逐张看过，通过：静止时说明是暗的（半透明生效），悬停时全亮。两视口的说明框 x、y、宽、高与 `final` 的几何 JSON 逐项相同，两层改造没有动版面。1920 的展开图没有重看，几何同样逐项相同。终版（`fin-1`，合并后）的几何与 `round4-fix` 也相同（1280 的初始与展开的说明框数值相同，1920 的两份 JSON 字节相同）。

## 待定（谁来定）

- 字号 12u（1280×720 下约 10.7 px）与平时 0.5 不透明度，可读性偏低。这是口味与可读性的取舍：票面给了 12u 与 0.5。我的建议是先照票面；如要更清楚，字号 13u，再投一轮截图核对。

## 旁支

1. e2e 的默认 locale 是 `zh-CN`（`playwright.config.ts:26`）。写死英文断言的用例要显式 `locale`。`fb09ee078` 的修法就是这一条。
2. 本仓原先的 `src/**/*.svelte` 里没有 `<a>`（改动前 `git grep "<a[ >]"` 为空），说明的链接是第一个。47o 的 `dragstart` 全局拦截（`MenuCursor.svelte:63`）覆盖它，47o 本次全过。以后再加链接，键盘规则同样要顾到。
3. `round4-fix` 的 1920 悬停图里没有提示卡。机制：包络（`tips.ts`：600 ms 不可见，800 ms 淡入，停留 1000 + 80 × 字数 ms，2000 ms 淡出，`fill: forwards` 停在不可见）走完之后卡片就是不可见的；挂载时随机取一条提示，停留随字数变，所以同一步骤里有的 run 卡还在（`round4-fix` 的 1280 悬停图就是），有的 run 已走完。`hover-tip-phase/` 是终版（`fin-1`）那次运行在同一步骤量到的：两个视口都是 `finished`、opacity 0。`round4-fix` 的 1920 图是 `fix-1` 那次运行的，没有量，按同一机制推断。说明本身在这些图里都在，几何逐项相同，不是说明的问题。

## 受影响面（`601ddf6e5` 逐文件，终版 `fin-1`）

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
| 347-display-name | 8 | 3（5 跳过，取证用例，见「检查」） |
| 348-main-menu-unofficial-notice | 18 | 18 |
| 41-first-run | 22 | 22 |
| 46a-a11y | 19 | 19 |
| 46d2b-tip-wrap | 3 | 3 |
| 47o-no-select-no-native-drag | 5 | 5 |
| 49w-logo-focus-handoff | 3 | 3 |
| 49x-menu-resume-toplevel | 5 | 5 |
| 合计 | 197 | 192（5 跳过） |

全仓回归由 leader 跑。

## 证据

- `c-notice348/round0-red-baseline/`（8 个文件，红的基线，无说明，没有悬停图）、`round1-v1/`、`round2-v2/`、`round3-v3/`、`final/`（每组 10 个文件）：1280×720 与 1920×1080 的初始、展开两态各一张整屏 PNG 与几何 JSON，悬停态各一张整屏 PNG。
- `c-notice348/round4-fix/`（12 个文件）：`6b535b15b` 结构下的 1280×720 与 1920×1080 的初始、展开两态 PNG 与几何 JSON，悬停 PNG，以及英文 1280 的初始、悬停 PNG。
- `c-notice348/keyboard-red/error-context.md`：键盘红的失败快照。
- `c-notice348/focus-mutant-red/`：变异对照（去掉 `:focus-within`）的失败快照 `error-context.md` 与说明 `red-run.txt`。
- `c-notice348/hover-tip-phase/`：终版悬停截图那一刻提示卡的出场阶段（两个视口的 JSON 与说明 `README.txt`）。
- `c-notice348/exit-fade-red/`：退场红的失败快照 `error-context.md` 与说明 `red-run.txt`。
- `c-notice348/check-final.txt`：`npm run check` 汇总行（`6b535b15b`）。
- `c-notice348/remote-runs.txt`：远端红、绿运行的逐文件计数。
