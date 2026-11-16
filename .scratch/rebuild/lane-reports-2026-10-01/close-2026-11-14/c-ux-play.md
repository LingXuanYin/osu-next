# c-ux-play：票 121（结算页、暂停 / 失败层、恢复确认门、过渡屏）

分支 `impl/c-ux-play`（起点 16497609，14f07247 并入了集成分支 <pruned>）。证据在 `c-ux-play/121/`：`red/` 改前、`green/` 改后、`regression/` 存量 spec、`shots/` 元件截图（`before-*` / `after-*`）、`curves-frames-before-after.json`（曲线与帧间隔的汇总读数）、`check-tail20.txt`、`impeccable-detect.json`。

先说要 leader 注意的三件事：

1. **F-08 的淡出起步晚 90–137 ms**（远端 60 Hz）。淡出本身正好 100 ms 线性，但按 Esc 之后要等选歌页整页重新挂载完，动画才起步：用户看到的是结算页先定住约 0.1 s，再淡出。改前是同一时刻硬切，所以这段等待改前就有，只是现在看得见了。根因是本仓离开结算页时选歌页要重新挂载，官方是恢复一直留在栈里的选歌页。这件事不在本票范围，写在返回的范围外发现里。
2. **C-03 倒数门起步那一帧偏长**。远端 3 次的最长帧是 74–136 ms，改前是 44–74 ms；p50 / p95 与 > 25 ms 的帧数和改前持平或更少。本机 LoAF 观测里，点「继续」后 800 ms 内没有 ≥ 50 ms 的长动画帧（mania、osu! 各一次）。远端这几轮是 6 个浏览器并行，改前和改后不在同一负载下跑，能下的结论只有：「最长帧不比改前差」这一条目前没证实，也没证伪。要定下来，得在同一负载下把改前、改后成对再跑一次。
3. **F-08 的淡出曾让两条存量 spec 变红**（44d:264 / :285，掌声的停与不起播）。原因是停掌声挂在卸载上，卸载被淡出推迟了 100 ms。已改成退场一开始就停（修复轮 3，照官方 `OnExiting`），见「回归」一节。

## 逐条核对与处置

12 条都对着当前代码与官方源码（pinned-b11b274d）核过，全部成立，全部修了。C-06 归 124，没动。

| 编号 | 核对（官方 file:line） | 处置 |
|---|---|---|
| C-01 结算页 Esc / 侧键无效 | `GlobalActionContainer.cs:96-97` Escape、ExtraMouseButton1 → `GlobalAction.Back`；`OsuGame.cs:1379-1386` → `ResultsScreen.cs:427-436` `OnBackButton` 返回 false（本仓没有统计面板）→ Exit。本仓 `Results.svelte` 只处理快速重试与保存回放。成立 | `results/resultsBack.ts`：按全局键位表的 `back` 槽精确匹配（忽略 repeat）；Esc 走 window keydown，侧键（`mouseback`，按钮 3）在 window 捕获阶段的 pointerdown 上接，页面里的组件吞不掉。`leaving` 守卫防连按重入 |
| F-07 同 C-01 的 Esc | 同上，另 `ScreenFooter.cs:76-77,377-393` | 同 C-01 |
| F-08 退场硬切 | `ResultsScreen.cs:410-425` `OnExiting` 里 `this.FadeOut(100)`（缓动缺省 None），`skipExitTransition` 时不淡 | 结算页 out 过渡：100 ms 线性 opacity，淡出期间 `position: fixed; inset: 0` 盖在新屏幕上不挤版式；热键快速重试置 `skipExitTransition` → 时长 0。淡出期间节点 testid 改叫 `results-leaving`（否则依赖「results 消失」的存量 spec 会在这 100 ms 里读错，见回归一节） |
| C-02 数字挤在一起 | `TotalScoreCounter.cs:67-68`（Torus 60 Light、fixedWidth、Spacing −5）、`AccuracyStatistic.cs:54-55` / `StatisticCounter.cs:21-22`（20、fixedWidth、−2）；fixedWidth 的格是 `m` 的纹理宽（`TextBuilder.cs:333`、`SpriteText.cs:540-542`），`. , :` 不定宽（`SpriteText.cs:34`）。本仓的格是 `0` 的前进宽，字距直接写在整段上 → 格比数字墨迹还窄。成立 | 格宽改成 1.08ch（Torus `m` 墨迹 0.57em ÷ 数字前进 0.53em 的比例），字距从格两侧外边距扣（总分 −2.5u×2，统计 −1u×2），整段 `letter-spacing: 0`，逗号 / 小数点保持自然宽；统计数字去掉 `tabular-nums` |
| C-03 倒数门只有小黄字 | `DelayedResumeOverlay.cs:30-35`（外 200 / 内 150 / 环宽 7、2000 ms 三档）、`:105`（Torus 70 Light）、`:115-135` PopIn（外 0→1 200 OutQuint、内 0→1 400 OutElasticHalf、组件 50 ms 后 100 ms 淡入、`countdownStartTime = now + 200`）、`:160-199`（每档 0.25→1 200 OutQuint、外圈 25 ms 后 1.05 脉冲、底闪 400、整门 α = 0.2 + 0.8·count/3、进度环）、`:137-151` PopOut（环 ×2 300 OutQuint 淡出）。成立 | 新 `resumeCountdown.ts`（纯时间线与版式，单测 8 条）；`ResumeGate.svelte` 倒数门每帧读它画圆盘、内盘、SVG 进度环、数字；放行后环放大淡出；单位与中心按各模式游玩区算（taiko / catch / mania） |
| C-04 Z / X 不能放行 | `OsuResumeOverlay.cs:133-148` 悬停在光标上时 LeftButton / RightButton 放行并 ScaleTo 2；`:53-59` InputBlocker 吃掉这一下 | `Gameplay.svelte` 的判定输入回调：门打开时左 / 右键按下 → `resumeGateRef.pressResumeKey()` 并 return（不进判定，等价 InputBlocker）；门里按指针坐标与光标包围盒算悬停（官方 `IsHovered`，门一出现指针没动也算得出） |
| C-05 两项同时亮、移出不取消 | `GameplayMenuOverlay.cs:280-290`（OnHover 不改选中，OnMouseMove 才选中）、`DialogButton.cs:262-274`（OnHoverLost → NotSelected）、`:276-290`（高亮只跟 State） | `GameplayMenu.svelte`：去掉 `:hover` 高亮，只认 `.selected`；`onmousemove` 选中，`onmouseleave` 若是当前选中项则取消；选中为空时把焦点移走（不留焦点环）。`onSelect` 允许 `null`，PauseMenu / FailMenu 同步 |
| C-07 点击门版式与动效 | `ResumeOverlay.cs:56-68`（提示字 Y 0.4、30 号、字距 5、阴影 0.25）、`:72-74`（PopIn / PopOut 500 OutQuint）；`OsuResumeOverlay.cs:154-161`（光标 4→1 1000 OutQuint）、`:163-166`（Orange→White 400 OutQuint）、`:142`（放行 ×2） | 点击门整门 500 ms OutQuint 淡入淡出；提示字按游玩区单位（Y 0.4、30、字距 5）；光标内层 4→1，悬停 400 ms 变白，放行 ×2；右键也放行 |
| C-08 底栏按钮无反馈 | `OsuAnimatedButton.cs:56-66`（圆角 10 的内容层、阴影）、`:101-111`（悬停层 0.1 白加色 500 OutQuint 进出）、`:113-120`（点击闪 0.3 → 800）、`:123-126`（按下 0.75 2000 OutQuint、松开 1000 OutElastic） | 底栏重建成 `.bb-face / .bb-hover / .bb-label`；回放 / 重试用绿、返回用 Gray4 底；`results/osuAnimatedButton.ts` 动作做点击闪与按下缩放（CSS `linear()` 照 OutQuint / OutElastic 采样） |
| C-09 「加载已暂停」一帧消失 | `BeatmapMetadataDisplay.cs:76-77` `blockingLoadLayer.FadeOut(500, Easing.OutQuint)` | `loaderBlocked.ts` 加 `blockedLayerFadeOutAlpha(from, since)`；`PlayerLoader.svelte` 撤层时记下当时透明度，之后每帧取「淡出」与「再次被挡的淡入」的较大者 |
| C-10 标题粗体 700 | `BeatmapMetadataDisplay.cs:116-123` `GetFont(size: 36)` 未指定字重 → Medium → Torus 落到 Regular（`OsuFont.cs:90`） | `.loader-title` 字重 400 |
| C-11 Tab 跑出对话框 | 官方无对应物；WAI-ARIA APG Dialog 模式要求 aria-modal 对话框内 Tab 循环 | `GameplayMenu.svelte` 的 window keydown 里做 Tab / Shift+Tab 焦点环（`inert` 时跳过） |

## 先红

先红一律是「16497609 的实现 + 本票的用例」拼成的临时提交，只用于验红，不并入：

| 临时分支 | 内容 | 远端结果 |
|---|---|---|
| `tmp/c-ux-play-red`（1bdd32f6） | 第一版 121 spec | 6/6 红，各红在本条断言上（`red/remote-red-121-1-1bdd32f6.txt`） |
| `tmp/c-ux-play-red2`（d2949409） | 修复轮 2 的 121 spec（C-02 改成屏幕像素判据），`--repeat-each=3` | 18/18 红（`red/remote-red2-x3-d2949409.txt`），同时是改前的帧间隔样本 |
| `tmp/c-ux-play-red4`（c57bda1e） | 16b 的 C-09 / C-10 用例 | 红：标题字重 700；撤层后 0 / 50 / 100 / 200 / 300 / 450 ms 透明度全是 0，期望 1 / 0.59 / 0.33 / 0.078 / 0.010 / 0（`red/remote-red4-c09-c10-c57bda1e.txt`） |

单测先红：`resultsBack.test.mts`、`loaderBlocked.test.mts`（导出不存在，`red/red-unit-*.txt`）；`resumeCountdown.test.mts` 是新模块。

各条的红：

- C-01 / F-07 / F-08：e2e 里这几条排在 C-02 / C-08 的断言之后，改前的实现上先红在 C-02 / C-08（第 2 条在读不存在的 `.bb-face` 时超时），走不到 Esc 和侧键那一步。返回键的判定由单测 `resultsBack.test.mts` 先红（模块不存在）；审计的实测（Esc / 侧键 800 ms 内结算页仍在，结算页消失与选歌页出现在同一时刻）是改前行为的证据。
- C-02：总分「162,683」在屏幕上只有 6 段墨迹（7 个字符，`2` 与 `,` 粘在一起），`red/c02-ink-runs-before.json`。
- C-03：「出现后先有一段没有数字」不成立（挂上当帧就是 3）。
- C-04 / C-07：门第一帧不透明度 1（硬切），没有光标缩放动画。
- C-05：鼠标下的「重试」没被选中也全亮。
- C-08：静息底色透明。
- C-11：Tab 第 4 下落到 BODY。
- C-09 / C-10：见上表。

## 改后

- 远端 **green5**（<pruned>，`--repeat-each=3`：121 spec 6 条 + 16b 的 121 用例）：**21/21 绿**（`green/remote-green5-x3-d34dbeeb.txt`）。之后 src 只动了结算页退场时停掌声（修复轮 3），final 一轮复跑，见「回归」。
- 本机 `--gpu`：`node tools/local/e2e.mjs c-ux-play 42649 --gpu tests/121-ux-play-around.spec.ts tests/16b-loader-flow.spec.ts:414 tests/44d-ui-sounds-play.spec.ts`：在终版 487d238e 上 **23/23 绿**（121 六条，16b 的 121 用例一条，44d 全份十六条）（`green/local-gpu-final-a767d6c4.txt`）。本机约 32 Hz，计时判据按动画自己的时间比，所以同样成立。
- 中间两轮 green3 / green4 的红都是计时判据的问题，不是实现的问题（`green/remote-green3-*`、`remote-green4-*`）。原来的判据按采样回调的墙钟比曲线；远端 6 个浏览器并行，门挂载、选歌页重挂那一帧常有 40–130 ms，这一帧的起步差会被算成曲线误差。现在改成按动画自己的时间比：F-08 / C-07 读 Web Animation 的 `currentTime` 与时长，C-08 读 CSS transition 的 `currentTime`，C-03 读门自己的 `data-elapsed`。按动画时间看，取值逐帧正好落在官方曲线上，例如光标 0.156 / 0.292 / 0.409… = OutQuint(16.7k / 500)。

## 动效：改前 / 改后的时长偏差与曲线误差

读数来自远端 60 Hz、3 轮（改前 red2，改后 green5），汇总在 `curves-frames-before-after.json`。

| 条 | 官方 | 改前 | 改后（3 轮） |
|---|---|---|---|
| F-08 结算页退场 | 100 ms 线性淡出 | 硬切（结算页消失与选歌页出现同一时刻，审计 F 组） | 动画时长 100；每个淡出帧的不透明度与 1 − t/100 的误差 0；按键到起步 91–120 ms（见开头第 1 条）；按键到卸载 217–227 ms |
| C-03 倒数门时间线 | 起数 200，每档 666.7，2200 放行 | 挂上当帧 = 3，放行 2026–2030 ms（比官方早约 170 ms） | 门时钟起步在点击后 24–27 ms；换档在门内时间越过 200 / 866.7 / 1533.3 后的第一帧；门起步后 2218–2228 ms 放行（多出的是放行那一帧的帧长） |
| C-03 外圆弹出 | 0→1，200 OutQuint | 无 | 按门内时间比，最大误差 0.0065–0.0084 |
| C-07 点击门淡入 | 500 OutQuint | 第一帧不透明度 1（硬切），对曲线的最大误差 0.85–0.89 | 动画时长 500，最大误差 0（`linear()` 采样点上） |
| C-07 光标缩回 | 4→1，1000 OutQuint | 无缩放（改前对曲线的误差 3.8） | 动画时长 1000，最大误差 0.008（CSS `linear()` 30 段近似） |
| C-08 悬停层 | 500 OutQuint 淡入 | 没有悬停态 | 过渡时长 500，最大误差 0.0051 |
| C-09 撤层淡出 | 从当前值 500 OutQuint 淡到 0 | 一帧到 0（撤后 0 ms 就是 0） | 手动时钟逐点：0 / 50 / 100 / 200 / 300 / 450 ms 误差都 < 0.002（远端 3 轮、本机均绿） |

## 流畅度（帧间隔）

远端 60 Hz，每轮从点击算起的采样窗口：

| 动画 | 改前 p50 / p95 / 最大 / > 25 ms 帧数 | 改后 |
|---|---|---|
| C-03 倒数（0–2300 ms） | 16.6–16.7 / 20.6–21.7 / 43.8–74.4 / 4–6 | 16.6–16.7 / 20.9–21.7 / 74.3–136.3 / 3–4 |
| C-07 点击门（约 1.5 s） | 16.6–16.7 / 17.1–18.2 / 20.2–33.1 / 0–1 | 16.6–16.7 / 17.3–18.2 / 19.5–34.0 / 0–1 |
| C-08 悬停（0.9 s） | 改前没有动画 | 16.6–16.7 / 27.7–36.3 / 40.3–50.7 / 3–4 |
| F-08 退场（含选歌页挂载） | 改前硬切；审计记的是返回后首帧 33 ms | 16.5–16.6 / 27.3–34.5 / 37.9–56.2 / 11–14（长帧都在选歌页挂载那几帧） |

C-07 不比改前差。C-03 的 p50、p95、> 25 ms 帧数持平或更少，最长帧落在门起步那一帧（点击后约 45 ms）和 120–140 ms 处，比改前长。本机 LoAF（`green/local-loaf-resume.txt`）在同一段没有 ≥ 50 ms 的长动画帧。远端改前、改后不在同一负载下跑，这一项算未定，见开头第 2 条。

## 交互与边界

每条都照 findings 的复现步骤走了一遍（121 spec 的 6 条用例就是这些步骤），另走的边界：

- C-01 / F-07：Esc 按住不重复触发（`resultsBack` 忽略 repeat，单测）；淡出期间再按 Esc 不会重入（`leaving` 守卫）；侧键在页面任何位置都能退（捕获阶段，spec 在成绩卡上派发 button 3）；热键快速重试不淡出（`skipExitTransition`）。
- C-04 / C-07：指针不在光标上按 Z 不放行，门仍在（spec）；悬停后按 Z 放行，门淡出期间（500 ms）不再挡输入；放行那一下不进判定（门打开时左 / 右键在判定回调里直接 return）；鼠标右键点光标也放行。
- C-05 / C-11：鼠标悬停「重试」再按 ↓（键鼠混用）只有「退出」亮；鼠标移出菜单后没有选中项、没有焦点环；失败层 Tab / Shift+Tab 各连按 5 次，焦点一直在对话框的 3 个按钮里循环。
- C-03：倒数期间 `playState` 仍是 `resumeGate`，按键不进判定（`Gameplay.svelte` 判定回调的早退）；数完放行那一帧开始环的弹出，弹出期间已在 playing，不挡输入。
- C-09：被挡 → 撤层 → 撤层淡出中途再次被挡时，新的淡入照官方排在 500 ms 延迟之后，淡出照常走完（两者取较大者）。

## 截图三轮

元件级截图，DPR 2，`shots/before-*` 与 `shots/after-*` 成对。改前的元件截图来自 red2 的远端产物（同一 spec、同一视口）；C-07 / C-10 的改前截图用审计的。C-10 的改后截图另有本机一份（`*-local.png`，Windows 字体）。

1. **第一轮**（第一版实现之后）：
   - 总分「2,」仍然压字。格补到 1.2ch 后远端仍重叠 0.015em。这一轮的根因判断错了：问题不在格宽，在字距写在整段上，逗号也被扣了。
   - 底栏静息态看得见了（绿 / Gray4 底）。
   - 倒数门的圆盘、进度环、数字版式对了。
   - 点击门提示字落在游玩区 0.4，光标悬停变白。
2. **第二轮**（修复轮 2：字距改从数字格外边距扣，逗号 / 小数点保持自然宽，去掉 `tabular-nums`）：
   - 1280 / 1920 / 1024 三档成绩卡上，「162,683」每个字形分开，逗号不再钻到 2 下面。「62.50%」小数点两侧各有空白，读作 62.50%，不再像 6250%。
   - 统计格的「1 / 0 / 0/1」不受影响。
   - 屏幕像素判据：改前总分 6 段墨迹，改后 7 段；准确率 6 段、相邻空白 1–2 设备像素（`green/c02-ink-runs-after.json`）。
3. **第三轮**（终版）：
   - 底栏的悬停（重试变亮）、按下（内容缩小）、Tab 焦点各一张，都看过。
   - 暂停菜单：悬停「重试」再按 ↓ 只亮「退出」；鼠标移出后三项都不亮、无焦点环。
   - 倒数门 300 ms / 1000 ms：数字、外圆、进度环位置正确。
   - 过渡屏标题与艺术家同为常规体，三档视口都不再是粗黑体。
   - 没有新发现。

## 与官方不同的取舍

- **门期间不显示游玩光标**（官方 `OsuResumeOverlay.cs:82-83` 门期间显示游玩光标）：本仓游玩光标画在 osu! 渲染器里，暂停期间不接收移动；补它要动渲染器，不在本票的文件范围。门期间仍是菜单光标。见返回里的范围外发现。
- **数字格的宽度**：官方格宽是 `m` 的纹理宽；本仓字体不是 Torus，照字面用 `m` 格会宽出 1.64 倍（`shell/fixedWidth.ts` 头注释），所以按 Torus 里「`m` 墨迹 ÷ 数字前进宽 ≈ 1.08」的比例把 `0` 的前进宽放大到 1.08ch，再扣官方的字距。按这个比例估算，官方同位置的数字墨迹间隔约 0～0.02em；本仓实测 0.03～0.06em（字体的数字墨迹比 Torus 略窄），略松于官方，不会压字。
- **标点不扣字距**：官方的 −5 / −2 每个字符后都扣，包括逗号和小数点；本仓把字距放在数字格的外边距上，逗号 / 小数点两侧各只扣到相邻数字的一半。结果是标点两侧比官方松约 1 个单位，「62.50%」的小数点两侧实测各有 1～2 个设备像素的空白。
- **C-02 判据**：小数点两侧只要求至少一列空白，不要求 ≥ 0.03em。0.03em 在 18 px 下约 1.07 设备像素，判据会落在像素取整上；官方同位置按上面的比例估算也在 0.03em 上下。
- **倒数门的配色**：官方用 `OverlayColourProvider`（随所在界面），本仓借主菜单的色相 268（`--overlay-*` 令牌），色值本仓自选。
- **底栏「回放 / 重试」的绿**：官方 `Green`，本仓把绿压暗到 80%，白字对比度才够（静息底色的对比度见截图）。

## impeccable

`detect --json` 跑在改过的 8 个 .svelte 上（`Results`、`results/StatisticDisplay`、`ResumeGate`、`GameplayMenu`、`PauseMenu`、`FailMenu`、`loader/PlayerLoader`、`Gameplay`），输出在 `c-ux-play/121/impeccable-detect.json`，一条：

- `gradient-text`（`StatisticDisplay.svelte:119`，「完美连击」标记）：保留。这是改前就有的、照官方做的渐变字（`ComboStatistic.cs:65` 的 `ColourInfo.GradientVertical(#66FFCC, #FF9AD7)`），观感 parity 优先，组件里已有注释写明。本票没碰这一段。

静态模式只覆盖一部分规则；渲染态看的是下面的截图。

## 回归

受影响的存量 spec 按两条线挑：凡读结算页 testid（`results` / `results-score` / `results-accuracy` / `stat-value` / `results-max-combo`）的；凡走暂停、失败、恢复门、过渡屏的。合起来 70 份，在合并后的 14f07247 上分三批跑远端（`regression/remote-regd{0,1,2}.txt`）。更早在 91336817 上跑过 reg-a / b / c 三批（`remote-reg-*.txt`）。

| 批次 | 结果 | 红的处置 |
|---|---|---|
| regd0（25 份） | 203 绿 1 红 | `21b-1-fail-overlay:348`：用例要在暂停菜单 200 ms 淡出里连做三次 `evaluate`，负载下来不及。单跑 `--repeat-each=5`：本分支 5/5 绿、集成分支 <pruned> 5/5 绿（`remote-21b-x5-*.txt`），算偶发，不是本票引入 |
| regd1（23 份） | 249 绿 3 红 | `44e-ui-sounds-overlays:482`：起点 16497609 上同样红（`remote-base3.txt`），工单列的本机已知红，远端也红，不是本票引入。`44d-ui-sounds-play:264 / :285`：本票引入，原因与修法见开头第 3 条，修复轮 3（f40c2e64 / 487d238e）后复跑见下 |
| regd2（22 份） | 111 绿 | — |
| 91336817 上的 reg-c | `local-scores:136` 红 | 本票引入：淡出期间结算页还叫 `results`，用例把它读成还在结算页。淡出期间改叫 `results-leaving` 后修好（修复轮 2） |
| 91336817 上的 reg-b | `48m-results-retry-restart:88` 红 | 起点上绿（base3），后来 regd 与 final 都绿；属于偶发（87 号票记的那条） |

修复轮 3 之后的终版复跑（487d238e，远端 final-2：44d、121、local-scores、results-screen、46e、46h、46g、48m、30-score-detail、16b-loader-flow）：**75 绿，0 红**，2 条跳过（`regression/remote-final-2-a767d6c4.txt`）。跳过的是 46e:307 和 :348 两条视觉取证用例，只有设了 `OW_46E_SHOTS` 才跑，跳过是设计如此。44d:264 / :285 已恢复为绿。

## npm run check

终版 487d238e 上 `npm run check` 退出 0（svelte-check 0 错 0 警告，单测 9490/9490），末 20 行在 `c-ux-play/121/check-tail20.txt`。
