# 46a：无障碍与令牌完整性（追加票，46 的子票）

**Status:** done

**阻塞**：无。**性质**：无障碍、主题令牌一致性。**起因**：46 号票的代码级审计（[audit-report.md](../lane-reports-2026-10-01/46-impeccable/audit-report.md)，2026-10-19，10/20）。本节每一条都是 leader 抽核过的：未定义的令牌 7 个、缺可读名称的 `<select>` 5 个、`index.html` 的 `lang` 属实。

**范围外的相邻项**（已分配到别的票，本票不碰）：确认框（`ConfirmDialog.svelte`）与它的焦点样式 → [42](42-safety-prompts.md)（D231）；`App.svelte` / `SettingsScreen.svelte` 的背景 `inert` 与焦点陷阱 → [32c](32c-settings-side-drawer.md)（D236）；`Gameplay.svelte`、`PlayerLoader.svelte`、`LoadingSpinner.svelte`、`PauseMenu.svelte` 在制或属于别的票的串行链，本票不碰。

## 要做的

1. **五个 `<select>` 加可读名称**：`src/screens/SongSelect.svelte` 的 `sort-select`、`group-select`；`src/settings/KeybindsPanel.svelte` 的 `keybinds-ruleset-select`、`keybinds-mania-variant-select`、`keybinds-global-category-select`。用 `aria-label`（「排序方式」「分组方式」「规则集」「mania 键数」「全局快捷键分类」），不加可见文字，不改版式。建议命令 `/impeccable harden`。
2. **令牌完整性**：被消费但未定义的令牌——`--surface-0`（`App.svelte:783` 等）、`--surface-hover`（`SongSelect.svelte` 6 处）、`--danger-surface` / `--danger-text`（`KeybindsPanel.svelte:323-324`）。要么在 `src/app.css` 与 `design/_tokens.css` 同时补定义（`--surface-0` 比 `--surface-1` 深一档，`--surface-hover` 取悬停档），要么把消费点改成既有令牌；两者择一，写清理由。
   - **加一条单测**：`src/**/*.svelte` 与 `src/**/*.ts` 里 `var(--x)` 与 `var(--x, …)` 的每个 `x` 都必须在 `src/app.css` 定义；组件内部自己声明的局部变量（`--ss-*`、`--lb-*`、`--u`、`--beat-*`、`--mm-*`、`--hud-*` 等）走显式白名单，白名单要能解释每一条。
   - `App.svelte`、`SettingsScreen.svelte`、`MainMenu.svelte` 里的消费点本票**不改**（在制/别的道会把同名令牌改错口径）；令牌定义后它们自动生效。
3. **强调色作正文不达 AA**：`KeybindsPanel.svelte` 的捕获态（`--accent` 压 `--surface-3`，3.56:1）与 `--accent-strong` 作文字（2.45:1）。补一个「深底上的文字用亮档」的令牌（例如 `--accent-text`），或改用 `--accent-subtle`；全仓 grep `color: var(--accent` 与 `color: var(--accent-strong` 逐个判断是文字还是描边。新令牌两份令牌文件同步。建议 `/impeccable harden`。
4. **全站焦点环**：`src/app.css` 加一条全局 `:focus-visible { outline: 2px solid …; outline-offset: 2px }`，颜色与粗细由你定，判据是**非文字对比度 ≥ 3:1**（WCAG 1.4.11）。已有自定义环的两个组件（`LeaderboardPanel` 的成绩卡、`SongSelect` 的 `.ss-controls`）不能出现双环；`SongSelect` 的斜切裁切不能把环裁掉。建议 `/impeccable polish`。
5. **读屏可读性**：
   - 选歌页集内难度行的模式图标（`SongSelect.svelte` 的 `.ss-diff-icon`、`RulesetIcon.svelte` 的 `aria-hidden`）补模式名——副行文字已有 `.ss-visually-hidden` 这个类可复用；
   - mod 芯片（`SongSelect.svelte`）补 `aria-pressed`；
   - 结算页两张图（判定分布直方图、命中位置热力图）容器补 `role="img"` + 一句概括性 `aria-label`，数值用页面上已有的文字副本算；
   - 通知托盘（`NotificationTray.svelte`）的 live region 常驻挂载、内容后到，错误项加 `role="alert"`；
   - `KeybindsPanel.svelte` 的冲突对话框补 `role`、Esc、初始焦点与关闭后归还。
   建议 `/impeccable harden`。
6. **两项小修**：
   - `index.html:2` 的 `lang="en"` → `lang="zh-CN"`（界面文字是中文）；英文专有名词需要时局部 `lang="en"`；
7. **颜色令牌化**：`Results.svelte` 热力图的两色（`#66ccaa` / `#ff6666`，只靠红绿区分，对红绿色盲不可辨）进令牌；`Intro.svelte` 的硬编码色同类处理。播放区黑底与 HUD 白字属于「无主题可换」的固定值，留在原处并加注释说明。

## 验收

1. **单测**：令牌扫描测试（新）；现有的 `designTokensSync` 仍绿，两份令牌文件仍然逐字同步。
2. **端到端**（新 `tests/46a-a11y.spec.ts`）：五个 `<select>` 有可读名称（`getByRole('combobox', { name })` 能取到）；mod 芯片切换后 `aria-pressed` 跟着变；结算页两张图有 `role="img"` 与非空 `aria-label`；通知托盘在无通知时就存在 live region；`document.documentElement.lang === 'zh-CN'`。每条至少一根拔线，必须红。
3. **对比度**：捕获态文字与 `--accent-strong` 作文字的地方，用**渲染后的像素**量（不能只读 computed style，见 D218），≥ 4.5:1。
4. **视觉循环最少三轮**：预测先落盘 → 截图 → 亲眼看 PNG → 再改。至少覆盖：主菜单、选歌页（键盘焦点环走一遍）、设置与改键面板（含捕获态）、结算页（热力图两色）、暂停与过渡屏（全局焦点环在这一屏的样子）。1366×768 与 1920×1080 各一次。
5. **Impeccable 检测器**（交付规则第 3 条）：对改过的 `.svelte` 与 CSS 跑 `detect --json`；另外对渲染态跑一次 `detect --cdp`（46 号票的 B 段有现成方法），报告里写明它这次报了什么、哪些是误报。
6. 回归：`tests/05b-*`、`tests/43*`、结算与设置相关 spec 逐文件记通过数；`npm run check` 退出 0。

## 排期

浏览器通道是串行的（当前：46-B 的体检窗口 → 18d → 22h-4 → 16c S3 → leader 全量门禁 → 16c S4b / 02g 第三阶段 / 05d 第二段）。**第一段不开浏览器**，现在就能开；第二段等 leader 放行。

## 范围追加（2026-10-19，leader 分拣 46 号票 B 段时）

B 段渲染态扫描（[报告](../lane-reports-2026-10-01/46-impeccable/B-seg2-report.md)）又查出四处对比度不够，文件都在本票范围里：

1. **改键面板选中的标签页 3.8:1**（`#f3f2f7` 压 `#9a5ae2`，`KeybindsPanel.svelte:310-313` 的 `background: var(--accent)`）。并进第 3 条一起改，判据 4.5:1。
2. **Mods 浮层搜索框的占位文字 3.9:1**（`#757575` 压 `#17171c`）。`SongSelect.svelte:3249-3256` 的 `.ss-mod-search` 没有设 `color`，`::placeholder` 只改了字号（`:5885-5887`），颜色落到浏览器默认灰。补一个占位文字色令牌，4.5:1；选歌页筛选框的占位文字（4.2:1，检测器记为 advisory）用同一个令牌。
3. **结算页 Miss 行标签 4.1:1**（`#dd0e87` 压 `#0e0e11`，`Results.svelte:426-429`，色值在 `src/app.css:483`）。官方 Miss 用 `OsuColour.Red`（`OsuColour.cs:122-125`）。判定色全站共用，改值前 grep 全部消费点；小字判据 4.5:1。
4. **结算页 F 级字母 1.5:1**（`#2e3038` 压 `#0e0e11`，`Results.svelte:339-345`，色值在 `src/app.css:451`）。官方 F 级是 `#3f3f3f`（`OsuColour.cs:105-107`），在深底上同样不到 3:1，F 级本来就是压暗的灰。**裁定**：照官方取向，不追 3:1；我方色不能比官方更暗，改用官方值（`osu.Game/*.cs` 里的 hex 可抄）。

四处都用渲染后的像素复量，写进报告（判据同第 3 条，不读 computed style）。

## 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/46-impeccable/46a/seg1-report.md)）。**结论：接受，进第二段。**

- **核过的**：工作树里本票改的文件都在 brief 的名单内，名单外只多了 `src/screens/songSelectRowContrast.test.mts`——它原来断言 `--surface-hover` 必须未定义，补定义后必然红，改成从 `app.css` 读令牌再取 alpha，判定的性质没变，采纳。leader 在工作树里重跑 `designTokenUsage`、`designTokensSync`、`songSelectRowContrast` 三个单测：17/17。抽看了 `app.css` 的令牌与全局 `:focus-visible`、选歌页的 `aria-label` / `aria-pressed` / 模式名、白名单的自我校验（声明文件里找不到就红，当前树里没人引用的只给诊断），都与报告一致。
- **报告里的对比度全是手算**，第二段要用渲染像素复量（验收第 3 条），手算值只当预测。
- **成绩卡的焦点环**：报告按选择器特异性推断 `LeaderboardPanel` 不会出现双环，没看过图。第二段用 `tests/helpers/songSelect43m.ts` 的 `seedScore` 造一张成绩卡，键盘聚焦后截图亲自看；出现双环再在 `app.css` 里排除（`LeaderboardPanel.svelte` 仍有 22h-4 未入库的改动，不碰）。
- **通知托盘在游玩期间卸载**：与官方一致，不算缺口。官方游玩时通知浮层的激活模式是 `Disabled`，`processingPosts = false` 并清掉正在显示的 toast，开闸后 250 ms 才补发（`NotificationOverlay.cs:132-143`）；本仓 `notifications.ts:77-101` 复刻了同一个处理门与 250 ms 延迟，`App.svelte:726-730` 的注释写明卸载等价于 `FlushAllToasts()`。第二段加一条端到端坐实顺序：游玩中发一条通知，回到菜单后 live region 先在、卡片后到（至少隔一帧）。
- **其余照报告**：`--rank-f` 用官方 `#3f3f3f`（1.83:1，验收口径是不比官方更暗）；`--judgement-miss` 提亮到 52% 会让共用它的进度条、通知错误卡边框、HUD 两处一起略亮，第二段截图里看一眼；热力图换成蓝 / 橙（色盲模拟的色差从 23 / 32 到 87 / 101）；三个字号别名落到刻度上，与原回退值差 0.4–0.8 px；波形画布的新底色要真音频才看得到，第二段做不到就写成 PARTIAL。
- **第二段的位置**：浏览器通道在 46 号票 A 段的截图评审之后（A 要拍改动前的基线）。

## 第二段审查与关票（2026-10-21，leader）

证据在 [`46-impeccable/46a/seg2-evidence/`](../lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/)，目录与改名规则见其中的 `README.md`。

- **交付情况**：
  - 第二段 agent（sonnet xhigh，worktree `agent-<id>`）2026-10-21 07:37Z–13:48Z 做完。
  - 派它的 leader 会话 13:55Z 中途中断，16:15Z 中途停下。agent 的结束报告没有取回，也不去读那份会话记录。
  - 本审查只依据工作树里的改动和它留在 `.tmp/` 的产物（已入库）。凡是作结论用的读数，leader 都在最终代码上重跑过，或者直接核过原始文件。
- **改了什么**（按「要做的」）：
  1. 五个 `<select>` 补 `aria-label`。
  2. 7 个令牌在两份令牌文件里补定义；新单测 `src/designTokenUsage.test.mts` 扫 `var(--x)`，组件的局部变量走白名单，每条写理由。
  3. 新令牌 `--accent-text` 给捕获态文字用；选中的标签页改用 `--accent-strong` 作底（7.06:1）。
  4. 全局 `:focus-visible`：2px，颜色 `--focus-ring` = `--accent-text`。选歌页的三种面板和 Options 浮层的按钮改成内嵌环。成绩卡的环改画在 `::after`：卡片里绝对定位的子层画在父元素的 outline 之上，原来的环只在左侧排名列露得出来（`checks2/ring-samples-card.txt`）。
  5. 读屏：集内难度行补模式名；mod 芯片加 `aria-pressed`；结算页两张图加 `role="img"` 和摘要；通知托盘的 live region 常驻挂载，错误卡改 `role="alert"`；改键冲突对话框加 `role="alertdialog"`、初始焦点、Tab 循环、Esc 取消，关闭后焦点归还。
  6. `lang="zh-CN"`。
  7. 热力图换成蓝 / 橙两个令牌；开场的黑底和白字注明是固定值。
  - 范围追加的四处：选中标签页、两个搜索框的占位文字（新令牌 `--text-placeholder`）、Miss（`--judgement-miss` 明度 46% → 52%）、F 级用官方的 `#3f3f3f`。
- **采纳的偏离**：
  - 热力图不沿用官方的红绿（`AccuracyHeatmap.cs:201/208`），改蓝 / 橙。这就是本票第 7 条的要求：可访问性优先。
- **leader 直接验证**（最终代码，D3D11 + RTX 4060）：
  - `npm run check` 退出 0，单测 3781/3781（`leader/check.log.txt`）。
  - 端到端 78/78：46a 23/23、43p 28/28。另加三份 spec：16c-skip-intro 18/18、19f 2/2、19h 7/7。这三份不在 agent 的回归面里，但碰到改键面板或通知托盘（`leader/json/leader-e2e.json`）。
  - **渲染态检测器**（验收第 5 条，agent 没跑）。沿用 46 号票 B 段的 detect.js 注入法（本机引擎没有 `--cdp`），11 屏 × 2 视口，B 段的 73 条降到 63 条（`leader/detect-compare.txt`）：
    - B 段查出、属于本票的四处对比度没了；两个搜索框的占位文字没了。
    - F 级还在，但已是官方值（1.8:1），照第一段裁定不追 3:1。
    - 剩下的条目都不归本票：
      - 暂停「退出」3.8:1 → 16f（D239）；
      - logo 与「开始游玩」的紫色外发光、渐变 → 05f（D237）；
      - 展开集合的强调色叠底 → 43q（D238）；
      - 难度行的横向渐变、Inter 字族、logo 里 8.8 px 的「osu!」，B 段判为误报；
    - 没有本票引入的新条目。点唱机按钮的外发光在两处出现、另两处消失，那是节拍光晕，出不出现取决于截图的时刻。
- **agent 的证据**（leader 核过原始 JSON）：
  - 新 spec 在改动前的代码上 22/23 红（`json/head3.json`）。唯一绿的是错误条：旧的回退字面量本来就有 8.32:1，这一条改的是令牌化。
  - 拔线 13 组，每组 23 条都先写预测（`mut/summary-regen.txt`）。299 条里 298 条与预测一致。唯一不符的是 iZ1 的 C19：预测红、实测绿。agent 据此加了「光标在行上与不在行上对比度不变」的断言（iZ1b），之后按预测变红。
  - 回归 35 份 spec，401 过 1 红（`checks2/reg-counts-chain1.txt`）。红的那条是 43p 读成绩卡焦点环的读法：环挪到伪元素之后，读法要跟着改。改后 28/28（`json/reg2-43p.json`）。
- **视觉循环**：
  - agent 这个会话里 Read 读不出 PNG：四次色块校准都只拿到占位（`calib*/`）。所以它只用像素探针和像素断言，把观感标成 PARTIAL。
  - leader 先用它的第 4 张校准图自测，4/4 读对，然后亲眼看了 11 张图：
    - `46a-shots/20261021-114356`：主菜单展开；选歌页展开集合；升降序按钮的环跟着斜切；选中难度行的内嵌环四边完整、没被滚动口裁掉；改键捕获态（浅紫字压深底）；冲突对话框（环在「保留原绑定」）；暂停菜单（环在「继续」）；失败结算页（F 级暗灰、MISS 洋红可读）。
    - `20261021-121429`：成绩卡的环整圈可见，含右侧评级色列与斜边，卡片外没有第二圈。
  - 热力图的脱靶色只用计算值断言覆盖了（`--heatmap-miss`），没有两色同屏的截图。命中点按物件半径归一后落在内圈 0.8 以内（`resultsHeatmap.ts:66-78`，与官方 `AccuracyHeatmap.AddPoint` 同构），有效命中只在边界取整时才会落到圈外，完美局和失败局的图里都看不到这个颜色。
- **leader 的修复轮**（haiku max）：
  - `app.css` 与 `design/_tokens.css` 的焦点环注释里，关于成绩卡的两句已经过时，按第二段的实际做法改写，两份仍逐字相同。
  - 源码和 spec 注释里指向 `.tmp/46a/`、`.tmp/46a-shots/` 的 16 处，改指证据目录，所指的 10 个文件都在。
- **关票**：
  - 46b、46e 的阻塞解除。
