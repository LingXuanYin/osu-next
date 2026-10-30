# 16e：过渡屏右侧的游玩前设置组（追加票）

**阻塞**：**16b**（过渡屏由它建；16b 的推进规则已经把「指针停在拦悬停的窗格上」做成输入，本票往里接设置组）。设置键若还没有，先查 32 系列票有没有在做，**不另起一套设置存储**。
**性质**：功能 parity + 观感 parity。**起因**：DEBTS **D213**（2026-10-18 leader 审 16b 第一阶段时登记，见 16b 票面「裁定（审第一阶段报告后）」R10）。

## 现象

- **官方**（`pinned-b11b274d`）：
  - 过渡屏右栏是三个设置组，可滚动（`osu.Game/Screens/Play/PlayerLoader.cs:239-278`）：
    - `VisualSettings`：背景 dim、背景模糊、故事板 / 视频、谱面皮肤、谱面颜色、连击色归一化（`osu.Game/Screens/Play/PlayerSettings/VisualSettings.cs:25-53`）；
    - `AudioSettings`：谱面打击音、谱面偏移（`AudioSettings.cs:26-37`）；
    - `InputSettings`：游玩中禁用鼠标按键（`InputSettings.cs:24-28`）。
  - 每个组 `OnHover` 返回 true（`PlayerSettingsGroup.cs:17-22`），所以指针停在组上时过渡屏不就绪，不会放行。
  - 悬停视觉设置组时，背景改为预览用户的 dim 与模糊，并撤掉加载页的压暗（`PlayerLoader.cs:514-526`）。
  - 侧栏进场与退场的动画和卡片同步（`:622-629`、`:663-666`）。
- **本仓**：16b 的过渡屏没有右栏（16b 裁定 R10）。
- **范围边界**：
  - spec「屏幕转场、加载与过渡」一节的标题注明「Q9 音频面板内容除外」：**谱面偏移不做**（Q9，谱面级音频偏移永久不做）。音频组只做谱面打击音。
  - 故事板开关在本仓设置里还没有（`src/settings/schema.ts`），故事 444 未落地。开工时查有没有票承接；没有就回 leader。

## 要建什么

1. **规则表**，逐行带出处：三个组的条目、顺序、控件类型与范围，侧栏的宽度、间距与进出场时序，悬停预览的规则。
2. **右栏**：条目直接读写现有设置键，与设置页同一份存储，改了立即生效。缺的键先回 leader 定归属。
3. **悬停闸**：指针在任何一个组上时，16b 的推进规则收到「停在拦悬停的窗格上」。
4. **悬停视觉组时的预览**：背景切到用户的 dim 与模糊，撤掉 0.8 的压暗；移开后恢复。

## 验收

1. 规则表逐条带出处。
2. 端到端：
   - 到点时指针停在设置组上不放行，移开后进入去抖再放行；
   - 在右栏改一项（如背景 dim），进入游玩后生效，设置页里看到同一个值；
   - 悬停视觉组时背景的 dim 与模糊读数切到用户值；
   - 拔线各自必须红。
3. 回归：16b 的 spec 与过渡屏视觉循环。
4. 视觉循环至少 3 轮：右栏进场、悬停预览、窄视口。
5. `npm run check` 退出 0。

## 第一阶段派发（2026-10-30，leader）

- 阻塞的 16b 已于 2026-10-22 关票，本票开工。
- 只读：官方规则表、本仓现状（16b 的悬停输入、缺的设置键与承接票）、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/16e/`。[brief](../lane-reports-2026-10-01/16e-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。`PlayerLoader.svelte` 在 `lane/16d` 段 3 里也要改，先后在审查时排。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [16e-evidence/seg1/](../lane-reports-2026-10-01/16e-evidence/seg1/)：`notes-01-official.txt`（规则表）、`notes-02-official-controls.txt`（控件与版权）、`notes-03-local.txt`（本仓现状）、`notes-04-design.txt`（设计）、`notes-05-hover-mechanism.txt`（悬停命中）、`overlap-branches.txt`（在制分支重叠）。

**leader 核过的**（读官方原文）
- 右栏：宽 `SettingsToolboxGroup.CONTAINER_WIDTH + padding * 2`（`PlayerLoader.cs:244`，`padding = 25` 在 `:208`），底部让出页脚（`:247`），滚动容器里组间距 20、内边距 25，组序 Visual、Audio、Input（`:258-276`）。
- 进场：第一次进入是 `contentIn(metadata_delay + 250)`，即延迟 750 ms（`:380-383`）；从游玩屏回来是 `contentIn()`，延迟 0（`:408`）。退场淡出 `CONTENT_OUT_DURATION` = 300 ms OutQuint、移出 600 ms OutQuint（`:55`、`:665-666`）。
- 预览（`:516-537`）：条件是指针在视觉组上**或者快速重开**。
  - 预览时背景用用户的 dim，模糊 = 0 + `BlurLevel × 25`（`BackgroundScreenBeatmap.cs:168-170`），撤掉 0.8 的压暗；
  - 不预览时 dim 取 `DimWhenUserSettingsIgnored`，过渡屏没设它，是 0；模糊 15（`BACKGROUND_BLUR`，`PlayerLoader.cs:53`）；
  - dim 与模糊 800 ms OutQuint（`UserDimContainer.cs:24`、`:105-106`，`BackgroundScreenBeatmap.cs:202`）。
- 承接：dim、模糊的设置键与游玩接线是 37b 的第 1 条（故事 441、442），故事板 / 视频总开关是 37b 的第 4 条（故事 444，`37b` 票面 `:19`、`:35`、`:70`）。连击色归一化在 32d。
- 游玩屏现在不读用户的 dim 与模糊：`App.svelte:959-970` 挂 `<Gameplay>` 时没传这两个值。这条由 37b 段 C 修。
- 每个设置条目都有单条恢复默认：右栏的滑条、开关继承 `SettingsSlider` / `SettingsCheckbox`（`PlayerSliderBar.cs:13`、`PlayerCheckbox.cs:12`），`SettingsItem` 的 `ShowsDefaultIndicator` 缺省为真（`SettingsItem.cs:48-50`、`:228`），`osu.Game` 里没有地方把它关掉。本仓设置页没有这个按钮（`lane/32d` 里也没有）。

**票面订正**
- 「故事板开关……开工时查有没有票承接」：由 37b 第 4 条承接。dim 与模糊的键也在 37b。
- 预览在快速重开时也触发（`:516` 的 `|| QuickRestart`），票面只写了悬停。
- 侧栏的进退场时序 16b 已经做在 `loaderTimeline.ts` 里（`sideOffset`、`sideAlpha`，`:146-158`、`:191-192`、`:209-210`；常量 `SIDE_DISPLAY_DELAY_MS`、`SIDE_FADE_IN_MS`、`CONTENT_OUT_MS`、`CONTENT_OUT_SCALE_MS`、`BACKGROUND_DIM_BRIGHTNESS`），右栏直接绑这两个值。笔记设计里新写一份 `sidePlan` 是重复，不做。从游玩屏回来延迟 0、快速重开不显示侧栏，由 16d 段 3 改 `loaderTimeline.ts`（16d 票面「段 2 审查」的「留给段 3 的」）。

**裁定**
1. **不另加设置键**。dim、模糊、故事板用 37b 段 C 加的键，连击色归一化用 32d 加的键。谱面皮肤、谱面颜色、谱面打击音三个开关走设置页同一个接口（`currentSkin.ts` 的 `getSkinSwitches` / `setSkinSwitches`）。
2. **触屏条目不做**：spec 故事 347 与「本期不进」的 Q1（触屏不进本期）。输入组只放「游玩中禁用鼠标按键」，读写现有的 `mouseButtonsEnabledInGameplay`，勾上表示禁用，照官方语义。
3. **单条恢复默认**：官方有，本仓设置页与右栏都没有，不在本票范围。登记 **D379**，新开 **32f**，设置页与右栏用同一个实现。
4. **窄视口**照官方：右栏固定宽 320，纵向滚动，没有窄屏分支（`PlayerLoader.cs:244`）。视觉循环的窄视口截图看右栏完整、能滚动。
5. **快速重开时预览**照官方（`:516`）。
6. **故事板开关**照官方放在视觉组里（`VisualSettings.cs:35`），和设置页是同一个键。
7. **不拆纯函数段**：侧栏时序已在 `loaderTimeline.ts`，新的只剩预览的取值与布局常量，量小，而且 `loaderTimeline.ts`、`playerLoaderRules.ts` 都在 `lane/16d` 段 3 的改动范围里。实现合成一段，开浏览器，预览的取值写成纯函数加单测，放在哪个文件到时按 16d 段 3 并入后的样子定。

**分段**
- **段 2**（开浏览器）：右栏组件、悬停闸（含滑条拖动接 `dragging`）、预览（DOM 替身与 Pixi 两处）、条目接线、端到端 E1–E5 与拔线、视觉循环 ≥ 3 轮、16b 与 16d 的回归。
- **前置**：37b 段 C、32d、18b 并入；16d 段 3 并入（同改 `PlayerLoader.svelte`，也给出 `quickRestart` 输入）。`Gameplay.svelte`、`App.svelte` 的串行链里排在它们之后。
