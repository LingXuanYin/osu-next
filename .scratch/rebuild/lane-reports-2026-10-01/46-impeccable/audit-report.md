# Impeccable 技术审计：<repo> Web UI（代码级，只读）

范围：所有 git 跟踪的 UI 文件（29 个 `.svelte`，其中 27 个是 `src/` 下的实现，2 个是 `.scratch/` 归档快照）、`src/app.css`、`design/_tokens.css`、`design/_hud.css`、`index.html`。**未开浏览器、未跑 e2e、未改任何仓库文件。**

---

## 表 A：Audit Health Score

| # | 维度 | 分 | 关键发现 |
|---|------|----|----------|
| 1 | Accessibility | **1** | 破坏性确认框的「按住确认」只监听 `pointerdown`，键盘无法确认；两组筛选控件无程序化标签 |
| 2 | Performance | **2** | `attachBeatSync` 在大子树根节点上逐帧写 CSS 自定义属性；LogoVisualiser 每帧重算 1000 个 SVG rect |
| 3 | Theming | **2** | 令牌同步测试通过，但 4 个被消费的令牌名从未定义、52 处字面字号绕过字阶、多处硬编码色 |
| 4 | Responsive | **2** | 选歌页有完整 u 缩放链；结算/设置/暂停/过渡屏完全不在缩放链上 |
| 5 | Implementation Integrity | **3** | 系统连贯、偏离都有票号与官方 `file:line` 注释 |
| **Total** | | **10/20** | **Acceptable — significant work needed** |

分档依据：无障碍只到「部分努力、有重大缺口」，不满足 WCAG AA 主体；响应式在目标平台（桌面键鼠）上不出错，但非同比例；主题化有完整令牌体系而消费端漂移。

---

## 表 B：Implementation Integrity Verdict

**Pass（有保留）。** 实现表达的是一个连贯的、产品特有的系统，不是可互换的模板：

- 设计令牌有正本（`src/app.css`）与副本（`design/_tokens.css`），并有单测逐名逐值锁定（`src/designTokensSync.test.mts`；我另跑了一次逐令牌 diff，名字与取值完全一致）。
- 尺度单位、版面常数、动效时长几乎每一处都带官方 `pinned-b11b274d:<file>:<line>` 出处注释，例如 `songSelectLayout.ts` 的缩放链推导、`app.css` 的 `--duration-*` 行尾出处。抽样 20 条注释里的官方行号，抽到的都对得上（直接验证 0 条：没开参照树逐条核，只做了存在性与命名一致性检查）。
- 素材边界被机械遵守：`src/` 下没有二进制资源，图标是内联 SVG 或 `aria-hidden` 的文字符号，纹理由运行期生成。
- 两个维度上不存在「装饰性/误导性内容」：`aria-live`、`role="progressbar"`、`inert`、焦点陷阱都在实际需要处出现，不是撒胡椒面。

保留意见全部落在**一致性**而非**方向**上：令牌名漂移（`--surface-0` 等）、字号体系双轨、非选歌屏不进缩放链。这些是拼接痕迹，不是审美取向问题。

**静态检测器结果（只作补充，不作基线）**：我对 29 个跟踪的 `.svelte` + `app.css` + `_tokens.css` + `_hud.css` + `index.html` 逐个点名跑 `impeccable detect --json`，**零命中**。先跑的故意写坏文件（缺 `alt`、`div` 挂 `onclick`、`h1→h4` 跳级、`input` 无标签、`outline:none`、Inter、渐变文字、bounce 缓动）只报出 `overused-font`（2 条）、`gradient-text`、`bounce-easing` 共 4 条。**这个零不能当基线**：检测器对 `.svelte` 走正则模式，不覆盖缺 `alt`、div 当按钮、跳级标题、表单标签、焦点可见性、`prefers-reduced-motion`、令牌漂移、键盘可达性中的任何一类。

---

## 表 C：Executive Summary

- **Audit Health Score: 10/20（Acceptable）**
- 问题计数：**P0 = 0，P1 = 4，P2 = 10，P3 = 6**
- Top 5：

1. **【P1·无障碍】** 破坏性操作的二次确认**键盘无法完成**。`ConfirmDialog.svelte:87-91` 的确定按钮只挂 `onpointerdown`，没有任何 `keydown`/`click` 路径；焦点按设计落在「取消」上，Tab 能到确定按钮，但回车/空格什么都不发生。删除整份谱面集、清空本地成绩两条不可逆操作在纯键盘下**做不了**。这与本项目「键盘是主交互」的定位直接冲突。
2. **【P1·无障碍】** 两组筛选/改键控件没有程序化标签：`SongSelect.svelte:3581`、`:3603`（排序、分组 `<select>`），`KeybindsPanel.svelte:220/227/236`（三个 `<select>`）。读屏用户听到的是「组合框 + 第一个选项文字」，不知道这是排序还是分组；改键面板的三个 select 连选项内容都是 `osu`/`mania`/`5K`，没有任何上下文。
3. **【P1·主题化】** 4 个被真实消费的令牌从未定义：`--danger-surface`/`--danger-text`（`KeybindsPanel.svelte:323-324`）、`--surface-0`（`App.svelte:783`、`SettingsScreen.svelte:367`）、`--surface-hover`（`SongSelect.svelte:4824` 等 6 处）。全部靠回退值活着，改令牌不会生效、也不会被同步测试发现（同步测试只比较两份文件里**存在**的令牌）。
4. **【P1·主题化/对比度】** `--accent` 当正文色用在 `--surface-3` 上只有 **3.56:1**（`KeybindsPanel.svelte:373` 的 `0.8rem` 捕获态文字），低于 AA 的 4.5:1；`--accent-strong` 当文字色在 `--surface-1` 上只有 **2.45:1**。令牌本身在深底上作文字色就不成立，不是某一处的用法问题。
5. **【P2·性能】** `attachBeatSync` 每帧在**整屏根节点**上写 `--beat-phase/--beat-length/--beat-pulse`：`Results.svelte:153`（`<main>`）、`SettingsScreen.svelte:159`（含改键面板与全部表单的整棵子树）、`PlayerLoader.svelte:356`。自定义属性继承导致整棵子树样式重算，且**在 `prefers-reduced-motion: reduce` 下 rAF 仍然跑**，只是消费者 CSS 关掉了。

**建议下一步**：按 P1 顺序开票——1、2 是「可访问性缺陷」，3、4 是「令牌修复」，5 与 P2 一起进性能票。它们都能拆成单文件改动，不需要跨票阻塞。

---

## 表 D：Detailed Findings by Severity

### P1

**[P1] 破坏性确认框键盘不可达**
- **Location**: `src/scores/ConfirmDialog.svelte:84-93`（确定按钮），`:68-72`（对话框 keydown 只处理 Escape）
- **Category**: Accessibility
- **Impact**: 删除整份谱面集 / 清空本地成绩是不可逆操作，纯键盘用户走完整条流程后被卡死在确认框前——唯一出路是 Esc/取消，等于永久无法完成该任务。
- **WCAG/Standard**: WCAG 2.1.1 Keyboard（A 级）；2.2 也适用于「按住 500ms」这种非标准激活。官方为键盘提供了数字键直接触发按钮的路径（`ppy-osu-ref/osu` `pinned-b11b274d:osu.Game/Overlays/Dialog/PopupDialog.cs:282-297`，`pressButtonAtIndex`；`:271` 的 `TriggerClick`），本项目没有对应物。
- **Recommendation**: 在 `dangerous` 分支补键盘路径：`onkeydown` 收到 `Enter`/`Space` 时启动与指针相同的 500ms 按住进度，`keyup`/`blur` 中止；或按官方补 `1`/`2` 数字键直接触发。两条选一，都在组件内自包含。
- **Suggested command**: `/impeccable harden`

**[P1] 筛选与改键的 `<select>` 无程序化标签**
- **Location**: `src/screens/SongSelect.svelte:3581`、`:3603`；`src/settings/KeybindsPanel.svelte:220`、`:227`、`:236`
- **Category**: Accessibility
- **Impact**: 读屏只播报当前选项文字（「按标题」「osu!」「5K」），无法区分「排序方式」与「分组方式」，也无法把「osu! / taiko / catch / mania」理解为「规则集」。
- **WCAG/Standard**: WCAG 4.1.2 Name, Role, Value（A）；3.3.2 Labels or Instructions（A）。
- **Recommendation**: 给每个 select 加 `aria-label`（「排序方式」「分组方式」「规则集」「mania 键数」「全局快捷键分类」）；或包 `<label>` 并留可见文本。前者改动最小，不影响照官方的版式。
- **Suggested command**: `/impeccable harden`

**[P1] 被消费的令牌名从未定义**
- **Location**: `src/settings/KeybindsPanel.svelte:323-324`（`--danger-surface`/`--danger-text`）；`src/App.svelte:783` + `src/settings/SettingsScreen.svelte:367`（`--surface-0`）；`src/screens/SongSelect.svelte:4824`、`:5055`、`:6150` 附近共 6 处（`--surface-hover`）
- **Category**: Theming
- **Impact**: 设置浮层的背景、错误条的底色与文字、选歌页悬停底色都冻结在回退字面量上；改令牌、走设计稿、或者将来接皮肤时它们不会跟着变。`designTokensSync.test.mts` 不会红——它只比两份文件共有的名字。
- **WCAG/Standard**: 无（实现一致性）。
- **Recommendation**: 在 `src/app.css` 与 `design/_tokens.css` 同时补 `--surface-0`（比 `--surface-1` 更深一档）、`--surface-hover`、`--danger-surface`、`--danger-text`，删掉组件里的回退字面量。若同步测试要防这类漂移，可加一条「`src/**/*.svelte` 里被 `var()` 引用的每个 `--*` 都必须在 `app.css` 定义」的扫描。
- **Suggested command**: `/impeccable colorize`

**[P1] 强调色令牌在深底上作文字色不达 AA**
- **Location**: `src/settings/KeybindsPanel.svelte:373`（`.slot.capturing` 的 `color: var(--accent)` 压 `--surface-3`）；令牌定义见 `src/app.css:86-88`
- **Category**: Accessibility / Theming
- **Impact**: 捕获态的键位槽文字 3.56:1（0.8rem，需 4.5:1）。`--accent-strong` 直接作文字色时是 2.45:1。这一档在一个「改键」面板里反复出现，而且是玩家需要读清楚「现在在等哪个键」的那个状态。
- **WCAG/Standard**: WCAG 1.4.3 Contrast (Minimum)（AA）。
- **Recommendation**: 文字色改用 `--accent-subtle`（`hsl(268 45% 88%)`，在 `--surface-3` 上约 9:1），边框/描边保留 `--accent`；或在令牌层补一个 `--accent-text`（供深底文字用的亮档），并逐处替换。
- **Suggested command**: `/impeccable harden`

### P2

**[P2] 对话框与浮层没有焦点管理**
- **Location**: `src/scores/ConfirmDialog.svelte:65-72`（`role="alertdialog"` 有了，但没有初始焦点、没有焦点陷阱、没有关闭后归还）；`src/settings/SettingsScreen.svelte`（整份文件无 `focus`/`Escape`/`inert`）；`App.svelte:744-748` 打开设置浮层时背景未 `inert`；`KeybindsPanel.svelte:265-278` 的冲突对话框无 `role`、无 Esc、无焦点
- **Category**: Accessibility
- **Impact**: 设置浮层打开后 Shift+Tab 可以把焦点送回被盖住的选歌页；确认框关闭后焦点落在 `body`；冲突对话框（覆盖在改键面板上）对读屏不可见。
- **WCAG/Standard**: WCAG 2.4.3 Focus Order（A）、4.1.2（A）。
- **Recommendation**: 统一抽一个 `focusContain` action：打开时记录 `document.activeElement`、把背景 `inert`、焦点移入、Tab 保持在容器内、关闭时归还。官方 `OsuFocusedOverlayContainer` 就是这套语义，可写进注释作出处。**设置侧抽屉的方向与焦点归位已由 32c 覆盖**（`.scratch/rebuild/issues/32c-settings-side-drawer.md` 验收条里写着「关闭后焦点归位」），本条只补其余三处。
- **Suggested command**: `/impeccable harden`

**[P2] 焦点可见性只在两个组件里成立**
- **Location**: 全站无 `:focus-visible` 全局规则：`src/app.css` 全文 0 处；只有 `NotificationTray.svelte:282`、`LeaderboardPanel.svelte:579` 各写了一条，`SongSelect.svelte` 有 20 处自定义环。
- **Category**: Accessibility
- **Impact**: 不致命（没有区域被 `outline:none` 吞掉），但键盘用户在不同屏之间会看到三种不同的焦点语言：自定义紫色环、浏览器默认白环、没有环（选中态靠底色）。这是本项目「键盘是主交互」定位下最不该双轨的一层。
- **WCAG/Standard**: WCAG 2.4.7 Focus Visible（AA）。
- **Recommendation**: 在 `app.css` 的 `*` 规则之后加一条全局 `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`，`SongSelect` 里已有的细调保持不动（它需要 `::before` 避开斜切裁切）。
- **Suggested command**: `/impeccable polish`

**[P2] 选歌页行内模式图标对读屏不可见**
- **Location**: `src/screens/SongSelect.svelte:3779`（集内行 `.ss-diff-icon`）、`src/screens/RulesetIcon.svelte:9`（`aria-hidden="true"`）
- **Category**: Accessibility
- **Impact**: 单独成行的面板会在副行文字里写 `{row.diff.mode}`，但**集内难度面板**只有图标。同一个集合混有四个模式时，读屏用户无法得知这一行是 taiko 还是 mania。
- **WCAG/Standard**: WCAG 1.1.1 Non-text Content（A）。
- **Recommendation**: 在 `.ss-diff-icon` 外层加 `role="img" aria-label={modeLabel(row.diff.mode)}`，或给集内行的副行文字补一个 `.ss-visually-hidden` 的模式名（页面里已经有 `.ss-visually-hidden` 这个类，复用即可）。
- **Suggested command**: `/impeccable harden`

**[P2] 结果页的统计图没有文本替代**
- **Location**: `src/screens/Results.svelte:199-212`（判定分布直方图，`<span>` 柱）、`:249-264`（命中位置热力图）
- **Category**: Accessibility
- **Impact**: 柱高与格子明度是唯一的信息载体；读屏只播报一串跨度的 `data-count`，没有语义。
- **WCAG/Standard**: WCAG 1.1.1（A）。
- **Recommendation**: 容器加 `role="img"` + 一句概括性 `aria-label`（例如「判定分布：中心 ±15ms 占 62%」），已有 `data-count` 足够算这句摘要；热力图同理给「命中位置集中在左上 2×2 格」。数值本来就在页面上有文字副本，不需要逐柱描述。
- **Suggested command**: `/impeccable harden`

**[P2] Mod 芯片不暴露开关状态**
- **Location**: `src/screens/SongSelect.svelte:3271-3282`
- **Category**: Accessibility
- **Impact**: 选中态只靠 `.active` 类与视觉样式；读屏用户按 Enter 切换后得不到任何状态反馈。
- **WCAG/Standard**: WCAG 4.1.2（A）。
- **Recommendation**: 加 `aria-pressed={activeMods.includes(mod.acronym)}`（会话外还有互斥 mod，但 `aria-pressed` 表达「开/关」已经够用）。
- **Suggested command**: `/impeccable harden`

**[P2] 通知的 `aria-live` 区域是条件挂载的**
- **Location**: `src/shell/NotificationTray.svelte:176-177`（`{#if visible}` 包着 `aria-live="polite"`）
- **Category**: Accessibility
- **Impact**: live region 与内容同时在 DOM 里出现，多数读屏不会播报「区域创建时已有的内容」；错误通知也不带 `role="alert"`。玩家听不到「导入失败」这类消息。
- **WCAG/Standard**: WCAG 4.1.3 Status Messages（AA）。
- **Recommendation**: 托盘根节点常驻（空时 `height: 0` 或 `display: contents`），内容后到；错误项加 `role="alert"`。
- **Suggested command**: `/impeccable harden`

**[P2] 逐帧向整屏子树写 CSS 自定义属性**
- **Location**: `src/shell/beatSync.ts:147-151`（每帧 3 次 `setProperty`）→ `src/screens/Results.svelte:153`（挂在 `<main>`）、`src/settings/SettingsScreen.svelte:159`（挂在整屏根，子树含改键面板与全部表单）、`src/screens/loader/PlayerLoader.svelte:356`
- **Category**: Performance
- **Impact**: 自定义属性继承，每个消费者的 `calc(var(--beat-pulse))` 都会随之一遍重算样式。设置屏是最大的一棵子树，且这段 rAF 在 `prefers-reduced-motion: reduce` 下**照跑**，只是没人读那个值。
- **Standard**: 无；本项目按帧预算说话，这条是可见的固定开销，不是猜测。
- **Recommendation**: 把 `--beat-pulse` 写到一个只包住装饰层的元素（Settings 已经有 `::before` 光晕层，改挂在那个 1px 的锚点上即可）；`matchMedia('(prefers-reduced-motion: reduce)')` 命中时把 `--beat-*` 写频率降到 0 或直接停掉 rAF 的 property 写入（类名切换仍需保留）。
- **Suggested command**: `/impeccable optimize`

**[P2] LogoVisualiser 每帧重写 1000 个 SVG rect 的属性**
- **Location**: `src/screens/menu/LogoVisualiser.svelte:196-217`（5 轮 × 200 根），`:141-144` 每帧换整个 `amplitudes` 数组
- **Category**: Performance
- **Impact**: 每帧 `y`/`height` 两个属性 × 1000 个节点，加上 DSP 求值与一次 200 元素数组分配。主菜单是**常驻**屏（玩家会在上面停很久），这条是持续开销。
- **标准**: 无官方对应数值；官方用 `VisualisationDrawNode` 自己画，我们的 DOM 方案等价物就该证明它在预算内。
- **Recommendation**: 先测：用 `PerformanceObserver` 或 DevTools 记录主菜单空闲 30s 的长任务与样式重算时长（这条是渲染态只能确认的一半）。若确认超预算，改单个 `<path>` 由 `d` 拼接 1000 段，或把 5 轮合成一份 `<use>`。
- **Suggested command**: `/impeccable optimize`

**[P2] 结算 / 设置 / 暂停 / 过渡屏不在官方缩放链上**
- **Location**: `src/screens/Results.svelte:296`（`--results-content-width: 640px`）、`src/settings/SettingsScreen.svelte:363`（`max-width: 60rem`）、`src/screens/PauseMenu.svelte:43`（`min-width: 220px` + rem 间距）、`src/screens/loader/PlayerLoader.svelte`（31 处字面间距）
- **Category**: Responsive Design
- **Impact**: 官方这几屏都在 `ScalingContainer` 内（本仓 `songSelectLayout.ts` 已经为选歌页推导了这条链），2560×1440 下官方内容等比放大，本仓固定。选歌页与其余屏在大屏上是两种比例。
- **WCAG/Standard**: 不涉及（桌面目标平台，不是断点缺失）。
- **Recommendation**: 把 `songSelectLayout.ts` 的 `u` 提成全局（`--u`），这四屏的尺寸改读 `calc(var(--u) * N)`；官方出处复用同一批 `pinned-b11b274d` 行号。若短期不做，至少在 RESULTS/SETTINGS 的 `data-theme` 上挂上（见下一条）。
- **Suggested command**: `/impeccable adapt`

### P3

**[P3] `SCREEN_HUES` 的两条色相无人消费**
`src/design/overlayColourProvider.ts:161-166` 声明了四屏色相，`src/app.css:437-455` 定义了四个 `[data-theme]`；实际挂上的只有 `main-menu`（`MainMenu.svelte:649`）与 `song-select`（`SongSelect.svelte:3181`）。`results` 与 `settings` 两屏从不写 `data-theme`，也不读任何 `--ov-*`。给结果页与设置页挂上即可让两屏得到与官方同构的换相（同时也是上一条缩放票的顺带产物）。`/impeccable colorize`

**[P3] 字阶与间距双轨**
`src/app.css:151-168` 有 7 档字阶与 `--space-*` 刻度；实际消费：字阶 10 处、字面 `font-size` 52 处（含 `0.8125rem`、`0.85rem`、`0.9375rem`、`0.7rem` 这类不在刻度上的值）。间距同理：`Results.svelte` 15 处、`PlayerLoader.svelte` 31 处、`KeybindsPanel.svelte` 15 处字面值。`/impeccable typeset`

**[P3] 硬编码色值绕过令牌**
`Gameplay.svelte:1732`（`#000`）、`:1767`（`#fff`）、`:1784`（`rgba(255,255,255,.15)`）；`Results.svelte:508/512`（热力图 `#66ccaa`/`#ff6666`）；`PlayerLoader.svelte:530/616/634`；`Intro.svelte:99`；`LoadingSpinner.svelte:171`；其中播放区黑底与 HUD 白字属于「无主题可换」的合理固定值，可保留并注释；热力图两色和 canvas 波形三色应该进令牌。**另**：热力图只靠红/绿区分（`#66ccaa` vs `#ff6666`），对红绿色盲不可辨，这是 1.4.1 的问题，随令牌化一并处理。`/impeccable colorize`

**[P3] `html lang="en"` 与中文界面不符**
`index.html:2`。全站界面文字是中文，读屏会用英文音素朗读。改 `lang="zh-CN"` 是单字符改动；英文专有名词（osu!、mod 名）若需要可局部 `lang="en"`。`/impeccable polish`

**[P3] 输入字体族令牌指向一个未打包的字体**
`src/app.css:152`：`--font-family-base: Inter, system-ui, …`，仓库里没有任何 `@font-face`。没有装 Inter 的机器会落到 `system-ui`，而 `system-ui` 在 Windows 上对中文是雅黑、拉丁是 Segoe UI，与设计稿的观感不一致。令牌注释自己写了「字族未定，占位」。这不是缺陷，是需要拍板的选型项——与本仓「素材自绘」不冲突（Inter 是 OFL）。`/impeccable typeset`

**[P3] 暂停菜单缺官方语义与键盘路径**
`src/screens/PauseMenu.svelte:23-31`：纯 DOM 按钮，没有 `role="dialog"`、打开时不移动焦点、没有 Esc 恢复。Gameplay 的 `onGlobalKeydown`（`Gameplay.svelte:744-748`）对 Escape 无条件 `requestPause`，暂停中按 Esc 不会恢复。官方 `GameplayMenuOverlay` 是焦点容器且 Esc 恢复。另外官方有方向键选菜单项。2026-10-19 的维护性小项，不阻塞任何玩法。`/impeccable harden`

---

## 表 E：Patterns & Systemic Issues

1. **「有令牌，但消费端可以绕过它」**。同步测试只比较两份令牌文件之间，不检查组件是否用了未定义的名字。结果是 4 个死令牌（P1）与 6 处不存在的字阶（P3）同时存在，而 `npm run check` 全绿。**建议**：加一条扫描——`src/**/*.svelte` 与 `src/**/*.ts` 里 `var(--x)` 的每个 `x` 必须在 `app.css` 定义，`--` 开头的局部变量（`--ss-*`、`--lb-*`、`--u`、`--beat-*`）走显式白名单。这条比逐处修更值钱。

2. **焦点管理是「按需手写」而不是「基础设施」**。Svelte 的 `svelte-ignore` 只有 2 处（都在注释里给了理由），说明 a11y 规则被认真对待过；但「打开浮层时管焦点」这件事在 4 个不同组件里各写各的：Toolbar 的点唱机写了完整陷阱（`Toolbar.svelte:337-371`，且注释说明「每次 keydown 现查可聚焦元素」的理由）、SongSelect 的页脚面板写了三分支陷阱（`:2705-2711`）、ConfirmDialog 依赖调用方把焦点放到取消钮（`SongSelect.svelte:2343` 注释）、SettingsScreen 一份没有。**这四处应该共用一个 `focusContain`。** 官方有 `OsuFocusedOverlayContainer` 作为对应物。

3. **选歌页是「完整的官方移植」，其余屏是「局部实现」**。选歌页有缩放链、有 u 单位、有键盘遍历、有 roving 焦点语义、有双档对比度校验；结果页/设置/暂停是 rem + px 的普通布局。这不是审美问题，是同一条 parity 原则在不同屏上的完成度差。**建议**在 `README.md` 票表里把这一条登记为一条系统性欠账，而不是等每屏各自被发现。

4. **逐帧 DOM 写入有 5 个独立实现**（`beatSync.ts`、`LogoVisualiser`、`PlayerLoader:274-291`、`MainMenu:480+` 的 `kiaiTick`、`LoadingSpinner`），各自都做了「用 CSS 变量而不是直接改样式」的正确选择，但没有一个统一的「这一帧需要写什么」预算或降级开关。`prefers-reduced-motion` 只在**消费者 CSS** 上生效，**生产者 rAF** 从不停。**建议**：在 `attachBeatSync` 这一层集中处理 reduced-motion 与「标签页隐藏时暂停」。

5. **检测器在 `.svelte` 上是空转的**。这条不针对本仓，但对所有票的验收有直接影响：凡是「检测器零发现」就写「通过」的收尾，都是假绿。`.scratch/rebuild/README.md:95` 已经写了这条警告，本次实测复现了它（故意写坏的文件只报 4 条中的 1 类）。

---

## 表 F：Positive Findings

- **`design/_tokens.css` 与 `src/app.css` 逐字同步，且有测试守着**。我另跑了一次独立 diff（剥注释、空白折叠后逐 name/value 比较），零差异。这在同类项目里极少见。
- **官方的 `file:line` 出处是注释的一等公民**。`app.css:1-12` 的数值来源规则、`songSelectLayout.ts` 头注释的两层缩放链推导、`Gameplay.svelte:1783-1825` 对 `ArgonSkin.cs` 逐行核对的坐标推导——这些注释让「判保留」与「判偏离」都有据可查，也正是 PRODUCT.md 原则 4 要求的形态。
- **虚拟化列表做得干净**。`SongSelect.svelte:3688-3800` 的 `visibleItems` + spacer，只在视口内渲染面板；滚动、选中、键盘遍历都不依赖全量 DOM。这是 6230 行里最该保持的部分。
- **键盘遍历是真的遍历**。`43m-songselect-keyboard-traversal.spec.ts` 覆盖了方向键/翻页/首尾/Shift+Enter 分组切换，`handlePanelKeydown` 用 `e.target === e.currentTarget` 排除了嵌套按钮的重复触发（`:1357-1364` 注释写清了原因）。这是本项目的关键竞争力之一。
- **`prefers-reduced-motion` 的处理方向是对的**：五处用法全部是 `no-preference` 反选——默认（含「减少动效」用户）拿到静态基线，只有明确不介意时才启用逐帧的 `calc()`（`Toolbar.svelte:495-520`、`SettingsScreen.svelte:518-537`、`Results.svelte:365-372`、`MenuLogo.svelte:200-206`）。没有全站 `0.01ms` 那种「把动效杀掉」的写法，也没有闪烁超过阈值的东西（`game-wide-flash` 是单次 1000ms 淡出）。
- **`inert` 用在了正确的地方**（`SongSelect.svelte:3395` 的 `.ss-body`），而不是靠 `pointer-events: none` 假装。
- **唯一的两个 `svelte-ignore` 都写了理由与替代保障**（`NotificationTray.svelte:182` 的 progress 卡不可聚焦、`LeaderboardPanel.svelte:360` 的命中区扩边）。

---

## 表 G：未验证的部分（只能由渲染态确认）

我没开浏览器。下列结论是**代码推断**，不是直读：

1. **对比度数字**来自令牌值的手算（HSL→sRGB→WCAG 相对亮度）。真实颜色还叠加了 `.tint`、`mix-blend-mode`、`--ov-*` 换相与 `color-mix()` 的结果——例如选歌页的 `--ss-diff-*` 派生色、`StarCounter` 的星色、HUD 血条的 `--hud-health-glow`。这些必须用 `detect --cdp` 对渲染后的像素读，才能定论。
2. **选歌页的键盘选中高亮是否可见**：`data-keyboard-selected='true'::after` 是一层 10%→40% 的 `plus-lighter` 渐变（`SongSelect.svelte:4831-4841`），在深底上是否够显眼只能看图。
3. **焦点环是否被裁掉**：多行面板有斜切/`overflow: clip`（`.ss-row`、`.ss-set`），`outline-offset: 2px` 的自定义环与 UA 默认环是否被祖先裁切，需要在渲染态用 Tab 逐个走查。
4. **性能条目**（`attachBeatSync` 的样式重算、LogoVisualiser 的 1000 rect、`getScoreState()` 每帧分配的代理包装）都是机制层推断。是否真的掉帧、掉多少，要 DevTools Performance 面板在 1280×720 与 1920×1080 各录 30s。本仓已知 `--gpu` 下 rAF 只有约 32fps（远程桌面 vsync 属性），读数必须写明渲染后端。
5. **`onwheel` 的 `preventDefault` 是否真的生效**：Svelte 5 的 `PASSIVE_EVENTS` 只含 `touchstart`/`touchmove`（`node_modules/svelte/src/utils.js:261`），代码层面结论是生效；但实际滚动吞掉行为要在页面上滚一次。
6. **窄窗口/大屏版式**：1024×600、1920×1080、2560×1440 三档都是按公式推的（`u = min(W/1024, (H−40·s1)/768)`）。有没有横向滚动条、有无元素互相压住，必须截图。
8. **测试覆盖的盲区**：我读了 `tests/` 的 110 个文件名与少量用例，没有全量审查。特别是键盘确认破坏性操作、设置浮层的焦点归还这两件事，我已用 grep 确认**没有**对应用例（`confirm-dialog-confirm` 的用例全部用 `click`），但这不是「全仓没有」，是「我抽到的范围内没有」。

---

### 附：一个需要你知道的副作用

跑 `impeccable detect` 时它可能会在仓库根留下 `.impeccable/live/server.json`（当前 `git status` 里是未跟踪项，时间戳 2026-10-19 06:53 +0800）。按硬约束我没有删它（不是我自己创建的东西，删不删由你定），但可以确认：我没有跑 `telemetry on|off`、没有跑 `install/update`，`TEMP/TMP/TMPDIR` 全程指向 `.tmp/impeccable-audit/tmp`，且该目录已按名清理干净（`.tmp/impeccable-audit/` 下我建的 8 个文件逐个删掉，未触碰其他票的目录）。
