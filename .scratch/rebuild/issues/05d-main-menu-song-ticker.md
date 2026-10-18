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
