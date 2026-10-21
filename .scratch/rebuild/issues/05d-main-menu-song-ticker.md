# 05d：主菜单跑马灯与官方的观感差值（追加票）

**Blocked by:** —（只碰 `src/screens/menu/MainMenu.svelte`；开工前再核一次没有别的未关票持有它）

**Status:** ready-for-agent

**起因**：43 号票调研时发现跑马灯被加了官方没有的宽度上限，leader 裁定「范围外 + 登记」，登记为 DEBTS **D57**，但一直没有承接票（2026-10-12 leader 补建）。补建时 leader 重读官方 `SongTicker.cs`，又查出两条 D57 没写的结构差异（下面第 2、3 条），一并放进本票。

**计时已核过，一致，不在本票范围**：

- 官方 `SongTicker.cs:104-106`：`FadeInFromZero(fade_duration / 2f).Delay(4000).Then().FadeOut(fade_duration)`，`fade_duration = 800`（`:21`）。
- 框架语义（`osu-framework` `TransformSequence.cs`）：`Delay(d)` 只做 `currentTime += d`（`:387-392`）；`Then()` 先置 `currentTime = endTime` 再调 `Delay`（`:369-378`）。所以是：淡入 400ms → 停留到 t=4400 → 淡出 800ms，t=5200 结束。
- 我方 `MainMenu.svelte:583-584` 是 `setTimeout(() => tickerVisible = false, 400 + 4000)`，配两条 `transition`（`:871` 的 800ms、`:875` 的 400ms），**逐毫秒相同**。缓动曲线两边不同（官方 `FadeInFromZero` / `FadeOut` 的默认参数是 `Easing.None`，即线性，见 `TransformableExtensions.cs:299`、`:307`；我方是 CSS `ease`），这一条也归本票顺手对齐。

## 要处理的三条

逐条给裁定：修成官方，还是保留现状，并用截图和理由写清「保留的是偏离」。第 1 条的「保留」是 43 号票当时的裁定，本票有权推翻，推翻要写明依据。

1. **宽度上限**。官方 `SongTicker.cs:32` 是 `AutoSizeAxes = Axes.Both`，内层文本流 `:68` 同为 `Axes.Both`——**没有任何宽度上限**，长标题向左生长，只受宿主 `MainMenu.cs:183-187` 的 `Anchor/Origin = TopRight` + `Margin { Right = 15, Top = 5 }` 约束。我方 `.mm-ticker` 有 `max-width: 280px`（`MainMenu.svelte:863`），官方没有的限制。
   - 若判保留：给出「标题多长会撞上什么」的实测（拿一份特别长的曲名截图，说明撞的是什么），不是推断。
   - 若判修：按官方的「无上限 + 靠 Anchor 定位」，注意我方 `.menu-stage` 的坐标系与官方屏幕容器不同（`MainMenu.svelte:839-855` 那段注释解释了换算）。

2. **背衬**。官方是**只有阴影、没有卡片**：一个 `CircularContainer`，`EdgeEffect` 为 Shadow、`Radius = 75`、颜色 `Gray(0.04f).Opacity(0.3f)`，内含一个隐形 `Box`；外层容器 `Position (5,-5)`、`Padding = -5`。阴影形状由遮罩区域本身产生。
   我方 `.mm-ticker`（`:864-870`）是渐变底 + 边框 + 阴影 + `--radius-md` 的**卡片**。这是结构差异（不是在照搬和自绘之间的像素容差），按项目的观感 parity 定义（照结构不照像素）属于应当处理的一条。
   - 我方做不出 `EdgeEffect`，但「圆形边缘的柔和阴影、无实心底、无边框」这个结构可以照。具体色值和模糊半径自绘。

3. **字号**。官方标题 `size: 24, Light, italics`，艺术家 `size: 16`（比例 3:2）；两行间距 `Vector2(0, 3)`。我方标题 `1.1rem`（= 17.6px），艺术家 `var(--font-size-caption1)`。绝对值不必照抄（那是像素），但 **3:2 这个比例应当保留**，经本项目自己的字号刻度换算。间距 3px 同理会经间距刻度换算。

## 范围追加（2026-10-13，leader；DEBTS D97）

4. **按钮区离开 Initial 时的 150 ms 延迟**。
   - 官方：`ButtonSystem.cs:441` 写的是 `using (buttonArea.BeginDelayedSequence(lastState == ButtonSystemState.Initial ? 150 : 0))`，把按钮区和各 `MainMenuButton` 的状态切换推迟 150 ms；从其他状态切换时不延迟。
   - 我方：点击 logo 后大约第二帧（≈ 55 ms）就开始展开（02e 探针，`rebuild/lane-reports-2026-10-01/02e-evidence/probe-routing.txt`）。
     - `expanded` 由 `MainMenu.svelte` 传给按钮区与各按钮（`:645`、`:678`、`:684`、`:724`；按钮带 `.mm-band` 在 `:775`）；
     - 宽度过渡（`MainMenuButton.svelte:61-63`）没有延迟。
   - 修成官方：只在离开 Initial 时延迟 150 ms，按钮区与各按钮一起延迟。若把延迟放进 CSS，本票的文件范围会扩到 `MainMenuButton.svelte`。
   - 验收：
     - 计时探针测出，从点击 logo 到宽度开始变化 ≥ 150 ms，从其他状态切换时不延迟；
     - `tests/05b-main-menu-routing.spec.ts:59` 仍绿；
     - 修好后，把那条用例里 02e 注释的最后一句（「产品没有照做」）改掉。

## 验收

- 三条各自给出裁定和依据：判「修」的条目有 Before / After 截图对照；判「保留」的条目在代码注释里写明「这是我们保留的偏离」并指向本票。
- 视觉验证循环至少三轮，每轮亲眼看 PNG。跑马灯是**瞬时**元素（5.2 秒窗口），截图脚本要能稳定抓到它出现的那一帧，方案写进票里的执行记录。
- 长曲名、空艺术家、艺术家名比标题还长这三种输入各截一张。
- 覆盖既有测试：跑 `tests/05*.spec.ts` 与任何断言 `menu-ticker` 的 spec，不得回归。
- 不碰计时：`400 + 4000` 与两条 `transition` 时长已是官方值，改它们就是引入新的偏离。

## 第一段 brief 与裁定（2026-10-19，leader）

[brief](../lane-reports-2026-10-01/05d-evidence/brief.md)。「逐条给裁定」由 leader 在 brief 里落定，四条都判**修成官方**，另加第五条：

- 宽度上限去掉（推翻 43 号票当时的「保留」）；长标题撞到什么的实测写进报告，不自己加回上限；
- 背衬照官方结构：只有阴影、无实心底、无边框；`Radius = 75`、`Gray(0.04f).Opacity(0.3f)` 出自 `SongTicker.cs`，按版权判据可照用，EdgeEffect 到 CSS 的换算要读框架实现；
- 字号 3:2 经本项目刻度换算，标题 Light + 斜体，间距 3 单位；
- 离开 Initial 时按钮区与各按钮一起延迟 150 ms，logo 不延迟（`updateLogoState` 在 `BeginDelayedSequence` 之前，`ButtonSystem.cs:436-441`）；
- 淡入淡出改线性（官方默认 `Easing.None`），时长不动。

leader 回源核过：`SongTicker.cs:32,36-96,104-106`、`MainMenu.cs:183-187`、`ButtonSystem.cs:430-450`。

## 第一段审查（2026-10-19，leader）

交付：[seg1-report.md](../lane-reports-2026-10-01/05d-evidence/seg1-report.md)。源码改动 `MainMenu.svelte`、`MainMenuButton.svelte`（+99/−20），暂存 `05b-main-menu-routing.spec.ts`（只改注释）与新 spec `05d-main-menu-expand-delay.spec.ts`；副本里 check-style-blocks、svelte-check、三份 tsc、全部单测 3670/3670 都过。

**采纳**：

- 第 1–5 条的改法。宽度上限去掉、背衬 `::before`、字号 `--font-size-body` 与 ×1.5、延迟 150 ms、缓动线性，四处官方 `file:line` 都在代码注释里。
- **背衬的内部填充**：实现方指出票面「只有阴影、没有实心底」不准确。leader 回源核过：`edgeEffectMaskingInfo.Hollow = edgeEffect.Hollow`（框架 `CompositeDrawable.DrawNode.cs` 的 `drawEdgeEffect`），`EdgeEffectParameters.Hollow` 缺省 `false`；`sh_Masking.h` 在非 `DiscardInner` 时 `dist /= g_MaskingBlendRange`、`alphaFactor *= min(fadeStart − dist, 1)`，胶囊内部（`dist ≤ fadeStart`）取 1 ⇒ 内部是均匀的 0.3 黑。所以「没有实心底」= 没有独立的底色元素，胶囊内部那层就是阴影自己的内部。票面措辞据此订正。
- 空艺术家：`SpriteText.IsPresent` 要求 `!string.IsNullOrEmpty(displayedText)`，`FlowingChildren` 只取 `IsPresent` 的子节点 ⇒ 官方空串不占位。`{#if tickerArtist}` 成立。
- EdgeEffect 到 CSS 的换算：`Radius = 75` 与 `AlphaExponent = 2` 的剖面推导与源码一致；拟合取 `box-shadow: 0 0 40px 26px`（三种胶囊上平均误差 0.0047 = 峰值 0.3 的 1.6%）。
- `--mm-expand-delay` 只在 `.menu-stage` 上声明，组件里带 `0ms` 兜底。
- 两处操作失误如实报了：直接改工作树 `tests/` 后按 `git show` 还原（`git diff` 已核为空）、误建的空文件 `=` 已按名删除（已确认不存在）。

**要补的两处（第二段做）**：

- **第 6 条（新增，并进本票）文字阴影**：官方 `OsuSpriteText` 的构造函数设 `Shadow = true`（`osu.Game/Graphics/Sprites/OsuSpriteText.cs:15-20`），默认 `shadowColour = (0,0,0,0.2)`、`shadowOffset = (0,0.06)`，偏移按 `shadowOffset × Font.Size` 换算（框架 `SpriteText.cs:194,213,508-509`）。`SongTicker` 没有改这两个值 ⇒ 标题与艺术家都带这层阴影。照画到两行文字上（`text-shadow`），文字颜色仍用我方 token。**全站**「每个 `OsuSpriteText` 都带默认阴影」本仓普遍没做，那是另一件事，本票不扩；写进报告。
- **第 7 条（新增，并进本票）按钮区整块淡入**：官方 `ButtonArea.State` 的 `InternalChild.FadeTo(state == Hidden ? 0 : 1, 300)`（`ButtonArea.cs:76-86`）在 `BeginDelayedSequence` 里 ⇒ 离开 Initial 时整块按钮区 0→1 用 300 ms（默认线性）淡入，回 Initial 时 0 ms 淡出。我方只有搁板的 `scaleY`（`--duration-fast` 300 ms / `--ease-in-sine` 展开，与官方 `ButtonAreaBackground.Flat` 的 `ScaleTo((2,0), 300, InSine)` 对应），按钮本身从来不淡入。第二段补：`.mm-band`（或按钮行）的透明度在展开时 0→1、`--duration-fast`、延迟同 `--mm-expand-delay`；静止态的 `opacity: 0.85` 是我方观察值，保持不动（它同时作用于未展开态，改成 1 会变亮）。

**第二段的额外要求**：

- **`transition-delay` 的收起方向**：现在 `transition-delay` 写在 `.mm-button.is-expanded` 上，CSS 过渡取「变化之后」那一侧的样式 ⇒ 收起时也在属性上保留 150 ms 延迟，结果是回 Initial 时先原地停 150 ms 再动。官方那里是 `lastState == TopLevel` 延迟 0。展开与收起用两个不同的规则把延迟只给展开；第二段用计时读数验证收起不漏。
- **行距**：官方文本流 `Spacing = (0, 3)`，但两个 `SpriteText` 的行高由框架度量决定；我方 `line-height: 1.5` 会让「间距 3 单位」的实际视觉间距大于官方。第二段先读截图几何 JSON 里两行的盒高与基线，再决定是否把 `line-height` 压到 1 附近；判据是「两行文字的视觉间距接近官方 3 单位」，不要凭感觉。
- **右缘 15 px**：官方 `MainMenu.cs:183-187` 是相对屏幕 `TopRight` 加 `Margin { Right = 15 }`；我方是相对 `.menu-stage` 的 `right: 15px`。第二段量一次 ticker 右缘与视口右缘的距离，确认舞台本身左右贴边。
- **保留的偏离要写进代码注释并指向本票**：官方 `buttonArea.FinishTransforms(true)`（150 ms 内再切状态时把未开始的变换直接跳到终态，CSS 是反向过渡）、`ButtonSystem.Update` 里一部分立即生效的属性、我方固定的 `opacity: 0.85`。
- 第二段的三轮视觉循环里，**Before 必须取 HEAD**（宽度上限 + 卡片背衬 + 1.1rem），After 取 fixed，三种输入各一套；长标题撞到什么的读数与截图写进报告。
- 拔线补两根：文字阴影去掉（视觉轮次里看是否辨认得出）、按钮区淡入去掉。

## 裁定第 3 条订正（2026-10-19，leader）

第 3 条写的「标题照官方 Light + 斜体」**错了**，订正为 **Light、直体**。

- 官方 `SongTicker.cs:77` 的调用确实写了 `italics: true`，但 `OsuFont.GetFont` 把它交给 `getItalics()`，后者恒返回 false（`osu.Game/Graphics/OsuFont.cs:96-101`：「right now none of our fonts support italics. should add exceptions to this rule if they come up.」）。官方屏幕上画出来的是 `Torus-Light` 直体。46d 第一段实现方查出，leader 回源核过。
- 我当时只读了调用点，没有读到 `getItalics` 的实现，违反了项目记忆「官方行为从生命周期入口读到底」。
- 改法：`MainMenu.svelte` 的 `.mm-ticker-title` 去掉 `font-style: italic`（HEAD 里就有，05d 第一段保留了它），注释写「原值 → 新值 + `OsuFont.cs:96-101`」。05d 第二段开头先做这一处，视觉预测随之更新。
- 同类的三处在过渡屏（`PlayerLoader.svelte`，归 16b，D248）。

## 第二段审查与关票（2026-10-21，leader）

证据在 [`05d-evidence/seg2/`](../lane-reports-2026-10-01/05d-evidence/seg2/)，目录与采信规则见其中的 `README.md`。

- **交付情况**：第二段 agent 2026-10-21T03:05:56Z 中途中止，没有交报告。
  - 它 worktree 里的 5 个文件由 leader 逐字节拷入：`MainMenu.svelte`、`MainMenuButton.svelte`、`05b-main-menu-routing.spec.ts`（只改注释）、两份新 spec。
  - 它的 261 次工具调用里有 132 次来自另一条线路的回复。那一段写的预测、观察与汇总不采信；凡是作结论用的读数，leader 都在最终提交的代码上重跑过。
- **修复轮**（leader 出工单，haiku max 执行，13 处逐字替换；工单与改前改后 diff 在 `leader-recheck/fix-round/`）：
  - 计时 spec 里「不延迟」的上界从 `2g + 1` 放到 `3g + 1`。这些项实测都在动作后第 2 帧（62.2–62.8 ms），旧上界 63.4–63.6 ms 只留了约 1 ms，掉一帧就误报。仪器自检同步改成 `3g + 1 < 150 − g`（帧间隔小于约 37 ms）。
  - 官方行号更正：`SongTicker.cs:70`（原写 `:69`）、框架 `SpriteText.cs:233`（原写 `:232`）、`OsuSpriteText.cs:17-21`（原写 `:15-20`）。
  - 样式 spec 头注释的拔线说明按实测改写：删掉 `line-height: 1` 只红两条行盒高，行距那条不红（它量的是两个盒之间的间距）。注释里指向 `.tmp/05d/` 的路径改成证据目录。
- **第 6 条（文字阴影）**：两行的计算值是 `color(srgb 0 0 0 / 0.187648) 0px 1.44px 0px`（标题）与 `/ 0.143502) 0px 0.96px 0px`（艺术家），即 0.2 × max(R,G,B)² 与 0.06 × 字号，和官方换算一致。A/B 像素差（去掉阴影对比）：暗背景最大通道差 7，中灰背景 17；空对照 0。
- **第 7 条（按钮区整块淡入）与措辞更正**：
  - 上文第 7 条写的「回 Initial 时 0 ms 淡出」**不对**。`ButtonArea.cs:83` 的 `FadeTo(…, 300)` 两个方向相同，`ButtonSystem.cs:441` 的 0 是延迟、不是时长 ⇒ 收起是不延迟、同样 300 ms 线性淡出。实现与 spec 都按更正后的语义做。
  - 读数（最终代码，4 次运行，帧间隔 31.2–31.3 ms）：展开时按钮区与按钮同在第 6 帧起步（187.4–188.3 ms），淡入耗时 312.0–312.6 ms，反推起点的漂移 ≤ 0.0002 ms（线性）；收起时第 2 帧起步（62.2–62.7 ms），淡出耗时 281.3–281.5 ms（两端都量化到帧，判据 300 ± 2g）。
- **第二段的额外要求**：
  - 收起方向不漏延迟：收起时按钮、搁板、logo 都在第 2 帧起步；展开时 logo 也在第 2 帧（62.4–62.7 ms），只有按钮区、按钮与搁板在第 6 帧。
  - 行距：`line-height: 1` ⇒ 行盒 24 / 16、两盒间距 3、基线距 20（官方 `useFullGlyphHeight` 缺省 true，`TextBuilder.cs:191` 行高 = 字号）。
  - 右缘：跑马灯右缘到视口右缘 15，舞台左右贴边（几何 JSON 的 `rightGapToViewport` 与 `rightGapToStage` 都是 15）。
  - 保留的偏离写在 `MainMenu.svelte` 的 `.menu-stage` 注释里：`FinishTransforms`、立即生效的属性、搁板的 0.85。
- **长标题撞到什么**：160 字母的标题把跑马灯撑到 2627 px，左缘在 1366 下是 −1276、1920 下是 −722，被舞台的 `overflow: hidden` 裁掉。与它相交的只有两侧闪光层（官方 `sideFlashes` 也在 `songTicker` 之下）和右上角通知托盘的空容器；不碰工具栏（工具栏底 40，跑马灯顶 45）、logo、按钮、提示条。
- **视觉循环**：
  - agent 跑了三轮：`shots/r1-head`、`r1-fixed` 出自正常线路；第 2、3 轮的截图是真实产物，观察文字来自另一条线路，不采信。
  - leader 在最终构建上自己截了一轮（`shots/leader-final/`，三种输入 × 两种视口，加 A/B 裁图），亲眼看过 PNG：
    - 标题是 Light 直体、右对齐，艺术家行在下；长标题从左缘裁出；
    - 空艺术家时只剩一行，胶囊阴影只包着这一行；长艺术家时第二行比标题长，照样向左生长；
    - HEAD（`r1-head`）是 280 px 的卡片、斜体、折行。
  - 截图方案（等计算不透明度 ≥ 0.999 再等两帧）写在截图脚本的头注释里（`scripts/shots/menu-ticker.tmp.mjs.txt`）。
- **拔线**（预测都在开跑前写下；全部由 leader 在最终代码上跑）：
  - 计时 spec：
    - m1 延迟改 0 ⇒ 只红展开（62.2 ms < 150 − g）；m2 收起也延迟 ⇒ 只红收起（187.8 ms > 3g + 1）；m5 logo 也延迟 150 ms ⇒ 两条都红在 logo。
    - m4a 按钮区常亮 ⇒ 两条都红；m4b 去掉按钮区的过渡 ⇒ 展开红在起步（31.2 ms），收起红在耗时 0。
    - m4c 只把展开时长改成 0 ⇒ 只红展开；m4c2 两个方向都是 0 ⇒ 两条都红；m4d 只把收起时长改成 0 ⇒ 只红收起。
  - 样式 spec：
    - 去掉阴影 ⇒ 只红两条「恰好一层」；标题改回斜体 ⇒ 只红「标题应为直体」；删掉 `line-height: 1` ⇒ 只红两条行盒高；加回 `max-width: 280px` ⇒ 只红「不设 max-width」与「宽度应远大于 280 px」。
    - HEAD 上这份 spec 红 11 处，只有右缘那条绿（`runs/e2e-style-head.json`）。
- **回归与检查**（最终代码）：
  - `npm run check` 退出 0：svelte-check 1171 个文件 0 错误，单测 3776/3776。
  - 05 号 12 个文件 76/76；另加 smoke、38g、43s 三份经主菜单导航的 spec，共 91/91。
  - Impeccable 检测器对两个改过的 `.svelte` 报 0 条；探针报 2 条，说明检测器在工作。
- **关票**：
  - 承接方是 05d 的 DEBTS 行只有 D57、D97，均已核销。
  - 全站文字缺官方 `OsuSpriteText` 默认阴影这件事，第一段审查写明本票不扩，现登记为 **D262 → 46d**。
  - 05f 的阻塞解除。
