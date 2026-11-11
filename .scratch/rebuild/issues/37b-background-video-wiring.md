# 37b：背景视频接进游玩（含撤销顺序、同步、总开关）（追加票）

**Status:** done

**阻塞**：无硬阻塞。预计只碰 `src/screens/Gameplay.svelte`（接线）、`src/screens/background/BackgroundLayer.svelte`（撤销顺序、同步）、`src/settings/schema.ts`（第 4 条的开关）与新 spec。`Gameplay.svelte` 同时被第 6 组（16b → 42；27 → 40；30；05c）持有，开工时与正在进行的那张串行。若实现方认为必须改 `src/App.svelte` 或 `src/screens/SongSelect.svelte`，先停下说明（两者分别归第 6 组、第 3 组）。
**性质**：功能 parity（接线缺口）+ 38c 契约的另一处。
**起因**：DEBTS **D99**（2026-10-13 38c 第 4 条核实时查出），并入 D88 的「另一处」。

## 现状（2026-10-13 leader 读码确认）

- `src/App.svelte:488` 只把 `backgroundBytes` 传给 `<Gameplay>`；`src/screens/Gameplay.svelte:160` 的 `videoBytes` 默认 `null`；`src/screens/background/BackgroundLayer.svelte:66` 的 `showVideo = !!videoBytes && …` 因此恒为假。`<video>` 分支、它的同步与 URL 撤销，从产品入口一次都没走到过。
- 没有任何 spec 断言过 `gameplay-background-video`。37 号票在 README 标 ✅，票面四个验收框全是空的。
- 导入路径刻意不解压视频（`src/beatmap/osz.ts:303`「不解压视频正是这个函数存在的意义」），但开游玩时 `Gameplay.svelte` 拿到的是完整解压的 `archive`（`:205` 注释），故事板素材就从这里取（`resolveStoryboardAsset`，`:242-243`）。视频字节可以走同一条路，不必改导入，也不必改 `App.svelte`。
- 38c 的探针（两份带 `Video` 事件的谱面，负载下 8 轮，`gameplay-background-video` 计数恒为 0）存档在 [`38c-evidence/item4-bgvideo-probe.spec.ts.txt`](../lane-reports-2026-10-01/38c-evidence/item4-bgvideo-probe.spec.ts.txt)，可以拿来当端到端的起点。

## 要建什么

1. **接线**：游玩时按 `beatmap.videoFile` 从完整解压的 `archive` 取视频字节，交给 `BackgroundLayer`。取不到（文件缺失、解码失败）时退回静态背景，console 无错误。
2. **撤销顺序（D88 的另一处）**：`<video>` 换 URL 或卸载时，先 `pause()`、`removeAttribute('src')`、`load()`，再撤销 URL，与 `src/shell/jukebox.ts` `#teardownElement()` 同一契约（38c）。顺序写进注释，指向本票与 38c。
3. **同步（spec 故事 440）**：视频跟随音轨位置播放，含 DT/HT 的播放速率与 `videoOffsetMs`；放完后隐藏，露出压暗的静态背景。`BackgroundLayer` 已有这些参数（`trackTimeMs`、`isPlaying`、`videoOffsetMs`），先验证现有实现，缺什么补什么。官方对照与容差写进规则表，逐条带 `file:line`（`pinned-b11b274d`）。
4. **总开关（spec 故事 444）**：设置里一个「故事板 / 视频」开关，关掉时故事板与背景视频都不显示（官方是同一个设置键，不是两个）。先找官方的键与默认值并带出处。
5. **故事板视频的命令（spec 故事 435）**：读官方 `osu.Game/Storyboards/StoryboardVideo.cs` 与 `Drawables/DrawableStoryboardVideo.cs`。如果官方的视频元素会应用故事板命令（缩放、淡入淡出等），照做；如果不会，在关票记录里写明官方依据，故事 435 记为「官方不支持，不适用」。

## 验收

- 端到端从真实入口出发（导入 → 选歌 → 开始游玩）：带视频的谱面里 `gameplay-background-video` 出现、在播（`currentTime` 推进），与音轨位置的偏差在规则表的容差内；DT 下速率正确；放完后隐藏、静态背景可见。视频夹具必须是本仓自己生成的（例如测试里用 canvas + `MediaRecorder` 现做，或用脚本生成后提交），不得用社区谱面的素材。
- 撤销顺序：同样的负载（`cpu:6 + jank:400/200/0.5`，沿用 `.tmp/02c-harness/` 的副本方式）下快速切换两份带视频的谱面 ×10，0 次 `ERR_FILE_NOT_FOUND`；在副本里把释放步骤删掉或挪到撤销之后，能看到错误重新出现，或至少单测的顺序断言变红（写明是哪一种）。
- 总开关：关掉后故事板与视频都不出现，打开后都回来；拔线（让开关不起作用）必须红。
- 视觉验证循环至少三轮，亲眼看 PNG：游玩中带视频、压暗、放完露出静态背景各一张。
- 回归：`tests/36b-*.spec.ts`、`tests/37*.spec.ts`（若有）、所有经过游玩背景的 spec（开工时 `grep -rln "gameplay-background" tests/` 列全），`npm run check` 退出 0。
- 关票时把 37 号票票面的四个空验收框按实际结果更新，或写明由本票补齐。

## 范围追加（2026-10-14，45 号对账）

45 号对账查出 spec 故事 **441、442、443、434** 从未有票或只被更窄地覆盖，四条都落在本票已经在改的那批文件上（`BackgroundLayer.svelte` / `Gameplay.svelte` / `schema.ts` / `SettingsScreen.svelte`），并入。

### 1. dim 与 blur 变成真设置（故事 441、442）

- **数值模型与 prop 都已在**：`src/screens/background/backgroundVisuals.ts:41` 的 `DEFAULT_DIM_LEVEL = 0.7`、`:42` 的 `DEFAULT_BLUR_LEVEL = 0`、`:43` 的 `USER_BLUR_FACTOR = 25`；`src/screens/background/BackgroundLayer.svelte:40-41` 的 `dimLevel` / `blurLevel` prop 也已就位（都有默认值）。
- **缺三处**：`src/settings/schema.ts` **没有这两个键**、设置页没有滑块、`src/App.svelte` 从不传 `dimLevel`/`blurLevel`（`App.svelte:488` 只传 `backgroundBytes`）。⇒ 玩家**调不了**，`BackgroundLayer` 永远吃默认值。
- **官方出处**：`osu.Game/Overlays/Settings/Sections/Gameplay/BackgroundSettings.cs`（两个滑块 + break 开关的位置与文案）、`osu.Game/Configuration/OsuConfigManager.cs` 里已核实的默认值 `SetDefault(OsuSetting.DimLevel, 0.7, 0, 1, 0.01)`、`SetDefault(OsuSetting.BlurLevel, 0, 0, 1, 0.01)`、`SetDefault(OsuSetting.LightenDuringBreaks, true)`。**本仓的 `DEFAULT_DIM_LEVEL = 0.7` 与官方相等**——可以照抄。
- **要建**：两个 schema 键（默认照官方）、设置页两个滑块、`App.svelte` 把值传下去。
- 37 号票的验收框「dim 与 blur 可调」**从未勾上**（37b 票面已记这件事）。

### 2. break 段自动减弱压暗 + 全局开关（故事 443）

- **官方出处**：`osu.Game/Graphics/Containers/UserDimContainer.cs`——已核实 `BREAK_LIGHTEN_AMOUNT = 0.3f`（`:22`）、`IsBreakTime` bindable（`:38`，注释写明「必须绑到 `BreakTracker.IsBreakTime`」）、`LightenDuringBreaks`（`:52`，值来自 `OsuSetting.LightenDuringBreaks`）、以及 `private float breakLightening => LightenDuringBreaks.Value && IsBreakTime.Value ? BREAK_LIGHTEN_AMOUNT : 0;`（`:56`）。`BACKGROUND_FADE_DURATION = 800`（`:24`）——本仓 `backgroundVisuals.ts:46` 的 `BACKGROUND_FADE_DURATION_MS = 800` 与它相等。
- **要建**：`backgroundVisuals` 加 break 相位（现在只有 `loading` / `playing` 两相，见 `backgroundVisuals.ts:48` 的 `BackgroundPhase`）；`Gameplay.svelte` 把「当前是否在 break 段」传进去（这个信息来自谱面的 break 区间，开工时 `grep` 已有的 break 数据源）；设置页的全局开关。
- **注意**：`breakLightening` 是**加在 dim 之上**的（官方 `:106` 的 `dimContent.FadeColour(OsuColour.Gray(1f - DimLevel), …)` 与 breakLightening 的叠加方式要逐行读准，别猜）。

### 3. 故事板 Background 层同名图时隐藏静态背景（故事 434）

- **官方出处**：`osu.Game/Storyboards/Storyboard.cs` 的 `ReplacesBackground`（已核实 `:86` 起）——判据是：取 `BeatmapInfo.Metadata.BackgroundFile`，为空则 false；否则把它转小写，然后
  `GetLayer("Background").Elements.Any(e => string.Equals(e.Path, backgroundPath, StringComparison.OrdinalIgnoreCase))`
  ——即**故事板 Background 层里存在某个元素的路径等于谱面背景文件名时**，`ReplacesBackground` 为真。官方在 `BeatmapBackgroundWithStoryboard.cs` 一带消费它。
- **要建**：`BackgroundLayer.svelte`（或 `Gameplay.svelte` 的调用处）读故事板背景层的元素路径，命中同名图时隐藏那张独立的静态背景图。**大小写不敏感比较**（官方用 `OrdinalIgnoreCase`）。
- 注意官方把 `string.IsNullOrEmpty` 判在转小写**之前**（`:93` 的注释解释了为什么：EF 可能把非空值存成 null 绕过编译期约束）——本仓没有这层，但保持同样的判断顺序。

### 验收条件（本条）

1. 规则表逐条带出处，含 `BREAK_LIGHTEN_AMOUNT`、两个默认值、`ReplacesBackground` 的判据。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：
   - 把 dim 改到两个极端值（0 与 1），读背景层的实际压暗程度不同；拔线（`App.svelte` 不传值）必须红。
   - blur 同理，读实际模糊量；拔线必须红。
   - 进入一个 break 段，读压暗被减弱；关掉全局开关后不再减弱；两处各自拔线必须红。
   - 造一份「故事板 Background 层用了与谱面背景同名的图」的夹具，读静态背景图被隐藏（读两个元素的可见性/像素）；拔线必须红。
3. 回归：`tests/36b-storyboard-gameplay.spec.ts`、`tests/37*.spec.ts`（若有）、`tests/32b-settings-reach-game.spec.ts`、全部经过游玩背景的 spec（开工时 `grep -rln "gameplay-background" tests/` 列全）；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：dim 与 blur 各两个极端、break 段的减弱对照、同名图的两态。

### 与 37b 原范围的边界（写清楚，避免重复实现）

- 故事 444 的「故事板/视频合并开关」是 37b 原有的第 4 条，**本条不加第二个开关**（官方就是一个键）。
- 故事 443 的 break 开关是**另一个**设置键（`LightenDuringBreaks`），与 444 的不是同一个——两条官方出处分别在 `UserDimContainer.cs:52` 与 37b 票面第 4 条。

## 范围订正（2026-10-16，leader，随 36c 定方向）

36c 已定为方案 (b)：游玩背景与故事板改由 Pixi 画进同一个帧缓冲，`BackgroundLayer.svelte` 和 `StoryboardView.svelte` 会被删掉。见 36c 票面「裁定（2026-10-16，leader，审 1b 后）」。

- 本票排在 36c 之后。
- 视频照官方挂在故事板的 `Video` 层，不放进背景层，所以不受背景模糊的影响。出处：`osu.Game/Beatmaps/Formats/LegacyStoryboardDecoder.cs:150`、`osu.Game/Storyboards/Drawables/DrawableStoryboardVideo.cs:25-72`。
- 36c 会留下这一层的空槽和接口。本票在上面接 `VideoSource`，复用 `backgroundVisuals.ts` 里的漂移校正纯函数，并补上随游戏速率设置 `playbackRate`。
- 上面验收里提到的 `gameplay-background-video` 等 DOM 断言，改为读 36c 提供的状态钩子和画布像素。
- dim 与 blur 的设置项（故事 441、442）接到 36c 的背景模块上，不再接 `BackgroundLayer` 的属性。

## 接入点（2026-10-16，36c 关票时补）

36c 已落地（[报告](../lane-reports-2026-10-01/36c-report.md)）。本票接在这几处：

- **视频**：
  - 挂在 `StoryboardStage.videoSlot` 上（`src/engine/storyboardStage/StoryboardStage.ts:178`），位置用 `getCanvasRect()` 算（`:183`）。
  - `GameplayScene` 只在有故事板对象时才建 `StoryboardStage`（`src/engine/storyboardStage/GameplayScene.ts:104-118`）。
  - 官方没有 `.osb` 时也会解析 `.osu` 自己的 [Events]（`osu.Game/Beatmaps/WorkingBeatmapCache.cs:302-325`），把视频放进 Video 层（`LegacyStoryboardDecoder.cs:150`）；Video 层在 `Storyboard()` 构造时就有（`Storyboard.cs:66`）。
  - 开工先确认：一张只有视频、没有故事板元素的谱面，在本仓也能建出这个槽。
- **dim 与模糊的设置项**：接到 `Backdrop.setTargets`（`src/engine/backdrop/Backdrop.ts:163`）。
- **漂移校正**：纯函数还在 `src/screens/background/backgroundVisuals.ts:106-148`。
- **视频数据**：游玩里的 `videoBytes` 仍未接线（D99）。

## 设置条目的位置（2026-10-29，leader，32d 第一阶段审查第 2 条）

- 设置抽屉的分区与小节由 32d 照官方重排（D345）。本票的背景设置（dim、模糊等）放进「游玩 → 背景」，与官方 `osu.Game/Overlays/Settings/Sections/Gameplay/BackgroundSettings.cs` 一致。
- 开工时先看 32d 是否已并进集成分支，分区的写法照它的。

## 第一阶段派发（2026-10-30，leader）

- 只读、只写笔记，haiku max，借 leader 工作树只读。[brief](../lane-reports-2026-10-01/37b-evidence/seg1-brief.md)。
- 要交的：
  - 官方规则表：视频、故事板总开关、压暗与模糊、间奏减弱、同名背景隐藏；
  - 本仓现状与在制分支的文件重叠；
  - 浏览器能播哪些视频格式，播不了时怎么办，视频夹具怎么在本仓自己生成；
  - 设计与分段。

## 第一阶段审查（2026-10-30，leader）

**交付**：三份只读笔记，入库在 [37b-evidence/seg1/](../lane-reports-2026-10-01/37b-evidence/seg1/)：`notes-01-official.txt`（官方规则表）、`notes-02-local.txt`（本仓现状与在制重叠）、`notes-03-design.txt`（格式、设计、测试、分段，§8 是待定事项）。

**leader 回源核过的**（`git show pinned-b11b274d:…`）
- 视频事件的偏移：故事板解码器直接取 `Parsing.ParseInt(split[1])`，不加早期版本的 24 ms（`LegacyStoryboardDecoder.cs:137-150`）。24 ms 只加在谱面解码器的物件、控制点、间奏、预览时刻上（`LegacyBeatmapDecoder.cs:74`、`:612-616`）。
- 视频的淡入淡出：起点开始 500 ms 线性淡入；在「起点 + 时长 − 500」处开始 500 ms 淡出；视频应用故事板命令（`DrawableStoryboardVideo.cs:44-76`）。
- 起止时刻：最早、最晚事件时刻都不算视频（`Storyboard.cs:31-55`）。只有视频元素时画布取 16:9（`DrawableStoryboard.cs:68-70`）。
- 压暗：有效压暗 = `max(用户压暗 − 间奏减弱, 0)`，减弱量 0.3，过渡 800 ms OutQuint（`UserDimContainer.cs:22-24`、`:56-58`、`:100-107`）。
- 间奏的判定：除了谱面的间奏区间，开场之前、计分完成之后也算（`BreakTracker.cs:54-68`）。
- 同名背景的判据（`Storyboard.cs:84-100`）。
- 设置默认值：故事板开关开、压暗 0.7、模糊 0、间奏减弱开（`OsuConfigManager.cs:128`、`:142-144`）。
- framework 的视频只在偏差超过 2500 ms 时 seek，显示的帧总是不晚于播放位置的那一帧（`osu.Framework/Graphics/Video/Video.cs:75`、`:138-155`、`:198-205`）。
- 本仓故事板解析器不加 24 ms；只有谱面解析器在 `videoOffsetMs` 上加了（`src/beatmap/parser.ts:509`）。

**裁定**
1. **播不了的格式**：退回静态背景，不显示提示，console 不报错。官方对解码失败也是这样处理的（`DrawableStoryboardVideo.cs:46-47`）。
   - 官方用 ffmpeg，什么格式都能播；本仓靠浏览器，AVI、FLV、WMV、MPG 播不了，H.264 在不带专有编解码的 Chromium 构建里也可能播不了。
   - 不引入任何解码器：ffmpeg.wasm 一类是 copyleft，本仓许可证禁止。登记偏离 **D367**。
   - 段 D 在 Playwright 的 chromium 上实测各格式的 `canPlayType` 与实际解码，读数写进 D367。
2. **同步**：视频应在的时刻 = 音轨时刻减视频起点，视频元素的播放速率跟游玩速率；偏差超过 0.3 s 就 seek。两者都复用 `src/screens/background/backgroundVisuals.ts` 已有的 `videoTimeSecondsFor`、`videoNeedsResync`。
   - 官方画面帧总是跟着播放位置走；浏览器的视频元素用自己的时钟，所以要设一个重新对齐的门槛。0.3 s 是本仓的选择，不来自官方，规则表里照实写。
   - 端到端的容差也用 ±0.3 s。
3. **故事板总开关**放「游玩 → 谱面」，照官方 `BeatmapSettings.cs:48-52`。压暗、模糊、间奏减弱放「游玩 → 背景」（2026-10-29 已定）。设置页的「背景」小节由本票在 32d 并入后加。
4. **视频的来源**：照官方，从故事板模型里来。
   - 故事板解析器把 Video 行建成视频元素，放进 Video 层，带上它下面的命令与原始偏移。官方 `StoryboardVideo` 应用命令，所以故事 435 照做，不是「不适用」。
   - 多条 Video 事件逐条保留，播放取第一条（官方 `PrimaryVideo`）。
   - 谱面模型的 `videoOffsetMs`（带 24 ms）不再用于播放；段 C 接完后没有消费者就删掉。`videoFile` 保留，选歌页的「有视频」标记用它。
5. **压暗与间奏**照官方，间奏包括开场之前与计分完成之后。故事 443 写的是「break 段」，按官方的语义做。
6. **票面订正**：
   - `BackgroundLayer.svelte` 已由 36c 删掉；
   - 不改 `App.svelte`，`Gameplay.svelte` 直接读设置；死掉的 `videoBytes` 属性删掉；
   - 「接入点」一节的行号以 `notes-02` §9 为准。
7. **视频夹具**：用 ffmpeg 现做、提交进仓库。首选 AV1，备选 VP9，装在 `.mp4` 里，因为扩展名白名单里没有 `.webm`。不用 `MediaRecorder`：它产出 WebM，而且每次生成的字节都不同。生成命令写进夹具旁边的说明。

**分段**
- **段 A**（不开浏览器，haiku max，现在派）：纯函数（视频淡入淡出、画布比例、同名背景、有效压暗、间奏判定），以及故事板解析器里的视频元素。`backgroundVisuals.ts` 已有的四个视频函数复用，不另写；这个文件 43q 在改，段 A 不碰。也不碰 `Gameplay.svelte` 与设置。
- **段 B**（不开浏览器）：视频实体，即 `HTMLVideoElement` 加 Pixi 的 `VideoSource` 挂到视频槽；同步、淡入淡出、撤销顺序、失败回退。只改 `src/engine/storyboardStage/`。
- **段 C**（不开浏览器）：设置键、设置页、`Gameplay.svelte` 接线。要等 32d、22e-2b、09b 都并入；`Gameplay.svelte` 一次只给一张票改。
- **段 D**（开浏览器）：
  - 先做格式探针，再生成夹具；
  - 端到端 E1–E12 与拔线，视觉循环 ≥3 轮；
  - 回归：两档 48 份，加 36c 的 spec。

## 段 A 派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/37b`，起点是集成分支。[brief](../lane-reports-2026-10-01/37b-evidence/segA-brief.md)。

## 段 A 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/37b`（`38475241`，含修复轮 A1），先并进集成分支 `04c526ac`，好让 08e 第二段接着改故事板解析器。证据入库在 [37b-evidence/segA/](../lane-reports-2026-10-01/37b-evidence/segA/)，规则表 `rules.txt`。
- 故事板模型：
  - 新类型 `StoryboardVideo`（`kind: 'video'`，起点、路径、命令、循环组）；
  - `Storyboard.primaryVideo`。
- 解析器：
  - Video 行建成视频元素，放进 Video 层，后面的命令行挂到它上面；
  - 偏移照官方 `Parsing.ParseInt` 取原始整数，不加 24 ms。不是整数或超出 ±2147483647 的整行丢掉，后面的命令行没处挂；
  - 扩展名不在白名单的整行丢掉；
  - 起止时刻不算视频。
- `compiledSpritesFor` 只编译精灵与动画。视频由段 B 单独画。
- 新文件：
  - `src/storyboard/storyboardQueries.ts`：`storyboardHasDrawable`、`storyboardOnlyHasVideo`、`storyboardReplacesBackground`；
  - `src/engine/storyboardStage/storyboardVideo.ts`：`videoAlpha`、`storyboardCanvasAspect`；
  - `src/screens/background/dimLighten.ts`：`BREAK_LIGHTEN_AMOUNT`、`effectiveDim`。
- `src/screens/localPlayingState.ts` 加 `isBreakTimeFor`：谱面间奏、开场之前、计分完成之后三支。

**修复轮 A1**（leader 审第一版后发）
- 两处测试辅助跟着类型改：`fixtures.ts` 补 `primaryVideo: null`，`StoryboardStage.test.mts:53` 只收精灵与动画。
- 偏移改成严格整数。第一版用的是宽松的 `num()`，`1000.5` 和空串都会建出元素。
- 拔线 M3（`compiledSpritesFor` 不跳过视频）第一版没有用例能测出来。`compiledSpritesFor` 是 `src/storyboard/index.ts` 导出的公开接口，在它上面补了一条，M3 变红。
- `localPlayingState.ts` 文件头一句过时的注释改成照实。

**leader 核过的**
- 读了全部 diff。对照官方：
  - `LegacyStoryboardDecoder.cs:112-151`：depth 0 先清空当前元素；`ParseInt` 在扩展名判断之前，所以偏移不合格时整行丢，扩展名不合格时后面的命令行也落空；
  - `StoryboardVideo.cs`：起点就是偏移；
  - `Storyboard.cs:40-57`、`:86-100`；
  - `UserDimContainer.cs:56-58`。
- 已有消费方普查：生产代码里遍历故事板元素的只有 `audio.ts`（只收采样）、`evaluate.ts`（已改）、`parser.ts` 自己。
- 逐文件重跑 9 份，都绿：
  - 段 A 相关的 6 份：`parser` 45、`evaluate` 19、`storyboardQueries` 15、`storyboardVideo` 7、`dimLighten` 8、`localPlayingState` 16；
  - 邻居 3 份：`StoryboardStage` 34、`audio` 5、`outro` 4。
- 拔线抽看了 M3、M7 的运行输出与 M3 的 diff，红在对应用例。
- 合并态（`04c526ac`）的检查链结果见 [segA-close/check.txt](../lane-reports-2026-10-01/37b-evidence/segA-close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 拔线 M1–M7 各红 4、2、1、1、2、1、2 条。副本每次先整棵还原再变异。第一轮没有还原，结果互相污染，已重跑。
- 偏移解析只剥 ASCII 空白，不剥 NBSP。依据是 Microsoft Learn 的 `NumberStyles` 页（WebFetch 转述，没有核 .NET 源码）。

**留给后面几段的**
- **段 B**：
  - `videoAlpha` 在视频时长不到 1000 ms（淡入淡出重叠）时的取值，是实现方按 framework 的 transform 语义推的。
  - 不到 500 ms 时淡出排在淡入之前开始，官方的结果没查；现在返回 0，不可信。
  - 段 B 读 `osu.Framework/Graphics/Transforms/` 里同一属性上多段 transform 的取舍规则，照官方改，并补用例。
  - 时长还没拿到时只有淡入，这是实现上的选择：视频元数据在播放前就能读到，看不出差别。
- **段 C**：`isBreakTimeFor`、`effectiveDim` 目前只有单测在调用，由段 C 接进 `Gameplay.svelte`。

**本段范围外、登记的两处**
- **D368** → 08e 第二段：故事板解析器其余的数值字段仍用宽松的 `num()`。它是 `parseFloat`，取不到数就当 0，也不查上限。官方是 `Parsing.ParseFloat`、`ParseDouble`、`ParseInt`（精灵、动画坐标上限 131072），不合格就整行丢。
- **D369** → 本票段 C：视频扩展名白名单有三份，在 `src/beatmap/parser.ts:62`、`src/storyboard/parser.ts:102`、`src/screens/background/backgroundVisuals.ts` 的 MIME 表里。段 C 收成一处，另外两处 import 它。

## 段 B 派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/37b`（已并入集成分支）。[brief](../lane-reports-2026-10-01/37b-evidence/segB-brief.md)。
- 做的是视频实体：`<video>` 经 Pixi `VideoSource` 画进 `StoryboardStage` 的视频槽，同步、摆放、淡入淡出、失败与撤销、状态钩子。短视频的淡入淡出照 framework 的 transform 规则核。画布比例改成「只有视频时也是 16:9」。
- 不改 `GameplayScene.ts`（`lane/18b` 在改）、`Gameplay.svelte`、设置。

## 段 B 重派（2026-10-30，leader）

- 第一个实现方（haiku max）从 19:58Z 读到 21:05Z，之后 40 多分钟没有任何动作，规则表一行没写、`src/` 没动。leader 在 21:49Z 停掉了它。
- 它的结论（同一属性多段 transform 怎么取舍）留在 `segB/progress.txt`。brief 加了「接手说明」，要求先落规则表。
- 重派升到 **sonnet xhigh**：
  - 这一段要读懂 framework 的 transform 调度、`VideoSource` 的生命周期，并设计可注入的假 `<video>`，是比较复杂的实现；
  - haiku 这一回在读源码这一步停住了。

## 段 B 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/37b`（`a6c67a98`），再把集成分支并进来（`83e9b512`，含 36d 的故事板解析器改动）。这一段先不并入集成分支：`StoryboardStage` 的画布比例在只有视频的故事板上变成 16:9，要等段 D 在浏览器里跑过再一起并。证据入库在 [37b-evidence/segB/](../lane-reports-2026-10-01/37b-evidence/segB/)，规则表是 `rules.txt`。

**做了什么**
- `storyboardVideo.ts`：
  - `createVideoAlphaPlan`、`videoAlphaAt`：视频 Alpha 照官方的 transform 取舍；
  - `placeVideo`：视频在视口里的位置、尺寸、翻转、旋转。
- 新文件 `storyboardVideoEntity.ts`：`<video>` 经 Pixi `VideoSource` 画成精灵，挂在视频槽下。
  - 播放位置、速率、seek 门槛复用 `backgroundVisuals.ts` 的三个函数；
  - 失败（`error`、`play()` 被拒）就撤销，不再尝试；
  - 撤销顺序与 `jukebox.ts` 相同；
  - 创建元素、blob URL、纹理都经可注入的宿主，node 单测用假 `<video>`。
- `StoryboardStage`：
  - 选项加 `video`，状态加 `video`；
  - `update` 加可选的第 4 参 `playback`（缺省一直播放、速率 1，现有调用不用改）；
  - 画布比例改用 `storyboardCanvasAspect` 加 `storyboardOnlyHasVideo`。
- `evaluate.ts`：导出 `compileCommandGroup`，精灵与视频共用，行为不变。

**leader 核过的**（读官方原文）
- 尺寸：有没有顶层 Scale 命令决定铺满还是按视频像素（`DrawableStoryboardVideo.cs:29-36`）。只看顶层，循环组里的不算（`Commands.Scale.Any()`）。
- 容器：视频的容器是整个故事板画布（`StoryboardVideoLayer.cs:25-28`）。
- 位置：按视频像素时，外层自动尺寸的算法让居中的子元素对称撑开（framework `Drawable.computeRequiredParentSizeToFit`、`CompositeDrawable` 的 autosize），所以两种模式下位置都是画布中心加 (x, y)。
- Alpha 初值：官方 `ApplyTransforms` 对每个属性先 `ApplyInitialValue`（`StoryboardSprite.cs:148-151`、`StoryboardAlphaCommand.cs:18`）。有 F 命令时初值是最早那条的起始值，盖掉内层的 `Alpha = 0`。
- transform 取舍：加入时删掉排在后面的同属性 transform（framework `TargetGroupingTransformTracker.cs:242-253`）。加入顺序是命令、FadeIn、FadeOut（`DrawableStoryboardVideo.cs:59`、`:72-75`）。
- 读了全部 diff，包括 `storyboardVideoEntity.ts` 全文。
- 逐文件重跑 16 份单测，都绿：
  - `storyboardStage/` 下 5 份：`StoryboardStage` 57、`storyboardVideo` 25、`GameplayScene` 22、`math` 12、`textureCache` 14；
  - `storyboard/` 下 9 份；
  - `screens/background/` 下 2 份。
- 同步后（`83e9b512`）检查链退出 0，单测 4984/4984，svelte-check 0 错，日志在 [segB-close/check.txt](../lane-reports-2026-10-01/37b-evidence/segB-close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前红的消息在 `red/`：`storyboardVideo` 14 条、`StoryboardStage` 23 条，都是新增用例。
- 拔线 M1–M9 都红（`mutations.txt`）：
  - M1–M6 是 brief 指定的；
  - M7 放完仍重播、M8 加入淡入淡出时不删后面的 transform、M9 AbortError 也算失败，是实现方自己加的。
- 旧测试改了 2 条：它们用空故事板代表 4:3，官方空故事板算「只有视频」，画布是 16:9，改成放一个精灵。

**本仓的选择**（不来自官方，照实记下）
- seek 门槛 0.3 s。官方 `Video.cs:75` 是 2500 ms，但官方的帧跟着播放位置走；浏览器的 `<video>` 用自己的时钟，要更紧的门槛。
- 时长还没读到时只有淡入。官方的时长在加载时同步取得，没有这个状态。

**要到段 D 在浏览器里才能证实的**
- 真 `VideoSource`：
  - `autoLoad: false` 再自己接住 `load()`，能不能免掉没人接的 promise 拒绝；
  - 纹理尺寸跟上 `videoWidth`、`videoHeight` 之前视频不显示，这一点依赖它在就绪事件里 resize；
  - 暂停后 seek，纹理会不会更新；
  - 撤销时 `VideoSource.destroy` 再置一次 `src`，有没有残留报错。
- 静音 + `play()` 的自动播放放行，`playbackRate` 的范围钳制。

**留给段 C 的接线**
- `GameplayScene.ts` 把 `video` 选项转给 underlay 的 `StoryboardStage`；`update` 传 `{ playing, rate }`。不传就是一直播放，暂停时视频不会停。这个文件在 `lane/18b` 手里，段 C 照 `Gameplay.svelte` 的串行链排。
- `Gameplay.svelte` 读视频字节并给出 MIME。

## 工作树已删、分支保留（2026-10-30，leader）

D: 盘只剩 1.3 GB，闲置的工作树 `.claude/worktrees/37b` 已删。删之前按规程列过链接与 reparse point。证据此前已入库。

分支 `lane/37b` 保留在 `83e9b512`。下一段开工前，leader 用 `git worktree add .claude/worktrees/37b lane/37b` 重建，再把集成分支并进来。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：游玩里背景视频一项都没接（D99）：spec 故事 440（视频跟随音轨播放）、435（视频应用故事板命令）、444（故事板与视频一个总开关）、441（压暗可调），Q10（故事板做到 (c)，触发组除外）。核过官方 `DrawableStoryboardVideo.cs`、`DrawableStoryboardLayer.cs`、`Storyboard.cs`（`ReplacesBackground`）、`UserDimContainer.cs`、`BackgroundScreenBeatmap.cs:165-200`、`Player.cs:1128-1150`、`BreakTracker.cs`、`OsuConfigManager.cs:128,141-144`、`SupportedExtensions.cs:8`，数值与票面一致；票面「同名背景时隐藏静态背景图」官方实际是把有效压暗取 1（全黑），已按官方写进 brief。多条 Video 事件照官方：游玩里 Video 层每个视频元素都建成并播放（`DrawableStoryboardLayer.cs` 对每个 `IsDrawable` 元素 `CreateDrawable`）。D369（视频扩展名白名单）按 leader 裁定写成行为验收：谱面解析、故事板解析、背景播放三处接受的扩展名都与官方 `SupportedExtensions.VIDEO_EXTENSIONS` 一致。

## Agent Brief

**Category:** enhancement
**Summary:** 把背景视频接进游玩（每个视频元素各建一个、跟随音轨播放、应用故事板命令、撤销顺序正确），加上「故事板与视频」总开关，以及压暗、模糊、间奏减弱、血量低时淡出 playfield 四个设置，故事板层的压暗与同名背景的处理。

**Current behavior:**
- 集成分支 `rebuild/lanes-2026-10-01`，产品行为一项都没有：
  - 游玩屏的 `videoBytes` 属性没有来源，挂载处不传视频、压暗、模糊；
  - 游玩背景与故事板由 Pixi 画进同一帧缓冲，故事板舞台 `StoryboardStage` 有视频槽（`videoSlot`），空着；
  - 设置里没有 `showStoryboard`、`dimLevel`、`blurLevel`、`lightenDuringBreaks`、`fadePlayfieldWhenHealthLow`，设置页没有对应条目。
- 段 A 已并入集成分支（提交 `38475241`），都没有生产调用方：
  - 故事板模型 `StoryboardVideo`，解析器把 Video 行建成视频元素（偏移取原始整数，不加 24 ms）；
  - `storyboardQueries`（`storyboardHasDrawable`、`storyboardOnlyHasVideo`、`storyboardReplacesBackground`）；
  - `storyboardVideo`（`videoAlpha`、`storyboardCanvasAspect`）；
  - `dimLighten`（`BREAK_LIGHTEN_AMOUNT`、`effectiveDim`）、`isBreakTimeFor`。
  - 同步与撤销用的纯函数 `videoTimeSecondsFor`、`videoNeedsResync` 与扩展名到 MIME 的表也已在。
- 分支 `lane/37b`（tip `83e9b512`，未并入集成分支）：
  - 视频实体 `storyboardVideoEntity`：`<video>` 经 Pixi `VideoSource` 画成精灵挂在视频槽下，播放位置、速率、seek 门槛（0.3 s，本仓选择）、放完不重播、失败与撤销，宿主可注入，node 单测用假 `<video>`；
  - `createVideoAlphaPlan`、`videoAlphaAt`（视频 Alpha 照官方的 transform 取舍）、`placeVideo`（位置、尺寸、翻转、旋转）；
  - `StoryboardStage` 加 `video` 选项与可选的播放参数（缺省一直播放），画布比例改用 `storyboardCanvasAspect`（只有视频时 16:9）；
  - 视频来源与实体都是单个：`StoryboardStage` 只从故事板的 `primaryVideo`（Video 层的第一条视频元素）建一个实体，`video` 选项也只给一份字节与 MIME，状态读数里的 `video` 也是单个；谱面有多条 Video 事件时，第二条起都不建。集成分支的故事板类型上还有 `primaryVideo`（解析器填它，解析器单测与舞台夹具在用）。要改成逐元素，不再有「主视频」。
  - 单测在分支上是绿的；**未并入集成分支，没有调用方，也没在真浏览器里验过**：真 `VideoSource` 的 `autoLoad: false` 与 `load()` 拒绝、纹理随 `videoWidth`/`videoHeight` 更新、暂停后 seek 的纹理刷新、撤销时 `destroy` 的残留报错，静音 `play()` 的自动播放放行与 `playbackRate` 钳制。

**Desired behavior:**
把下列行为接进游玩，并在真浏览器里看到、测到：
- **视频**（官方 `DrawableStoryboardVideo.cs`）：
  - 视频字节从游玩屏拿到的完整解压的 `archive` 里，按每个视频元素自己的路径取（一条 Video 事件一份，不是只取谱面的 `videoFile` 或第一条），不改导入；MIME 取自各自路径的扩展名表。舞台为每个视频元素各建一个实体，各自带自己的字节、起点、时长；某一条取不到只影响那一条。
  - 应在的播放位置 = 音轨时刻 − 视频起点（Video 事件的原始整数偏移）；偏差超过 0.3 s 就重新对齐；播放速率跟游玩速率（DT/HT）；暂停时视频暂停；起点之前不出现。
  - 起点起 500 ms 线性淡入，在「起点 + 时长 − 500 ms」处 500 ms 淡出，放完不重播，露出压暗的静态背景。
  - 应用视频自己的故事板命令（缩放、位移、淡入淡出等）；没有顶层 Scale 命令时铺满故事板画布，有时按视频像素大小；视频在故事板的 Video 层，不受背景模糊影响；只有视频元素时画布是 16:9。
  - 只在 `.osu` 的 `[Events]` 里写了 Video 行、没有 `.osb`、没有其它故事板元素的谱面，也出现视频；多条 Video 事件，每一条都建成视频元素并各自按自己的起点播放，游玩里不挑「主视频」（官方 Video 层对每个可画元素都建 drawable）。
  - 取不到视频（文件缺失、解码失败、浏览器播不了）时退回静态背景，不提示，console 无错误；官方解码失败同样不出画面（`DrawableStoryboardVideo.cs:46-48`）。
- **撤销顺序**：换谱面或卸载时，先 `pause()`、`removeAttribute('src')`、`load()`，再撤销 blob URL，与 `jukebox` 的 `#teardownElement()` 同一契约。
- **总开关**：设置里一个「故事板 / 视频」开关，键 `showStoryboard`，默认开，放在「游玩 → 谱面」（官方 `BeatmapSettings.cs`）；关掉时故事板与背景视频都不显示，开回来都回来，不影响压暗与模糊。这是同一个键，不另加视频开关。
  - 过渡屏上的癫痫警告卡（谱面 `EpilepsyWarning` 为真时才有）跟这个开关走（官方 `PlayerLoader.cs:206`、`:345-346`）：开关关着时卡不可见，开着时可见；进入过渡屏时按当前值直接定位，不播动画；开关在过渡屏上变化时，卡 250 ms OutQuint 淡到 0 或淡回 1。卡仍留在列表里，停留时长照旧计入（官方 `PlayerPushDelay` 按卡数算，淡出不减）。过渡屏右栏（16e）里的「故事板与视频」条目与设置页是同一个键，在右栏切换，卡实时跟着变。
- **压暗、模糊、间奏减弱**：设置键 `dimLevel`（默认 0.7，0–1，步长 0.01）、`blurLevel`（默认 0，0–1，步长 0.01）、`lightenDuringBreaks`（默认开），放在「游玩 → 背景」（官方 `BackgroundSettings.cs`）。
  - 游玩背景压暗取 `max(用户压暗 − 间奏减弱, 0)`；间奏减弱 0.3，仅在开关开且处于间奏时；模糊量 = 用户模糊等级 × 25；变化 800 ms OutQuint 过渡。
  - 间奏 = 谱面间奏区间内，或开场之前（早于游玩开始时刻），或计分完成之后（`BreakTracker.cs:52-69`）。
- **故事板层（含视频）的压暗**（官方 `DimmableStoryboard` 继承 `UserDimContainer`，`DimmableStoryboard.cs:22`；整个故事板，含 Video 层，都在它里面）：
  - 整层颜色乘 `1 − 有效压暗`，有效压暗 = `max(用户压暗 − 间奏减弱, 0)`，间奏减弱与间奏判定同上一条（`UserDimContainer.cs:56-58`、`:106`；故事板的间奏信号绑的是同一个 `BreakTracker.IsBreakTime`，`Player.cs:1144`）；变化 800 ms OutQuint 过渡（`:24`、`:105-106`）。
  - 有效压暗到 1 时整层不显示（透明度 800 ms OutQuint 到 0，`DimmableStoryboard.cs:91` 的 `DimLevel < 1`）。例外：故事板有 Overlay 层元素、或任一层有故事板音效时，整层不隐藏，只是被压成全黑（`:29-42`、`:59`）。
  - 总开关关着时整层不显示（`:91` 的 `ShowStoryboard.Value`），见总开关一条。
- **同名背景**：故事板 Background 层里存在元素的路径等于谱面背景文件名（不区分大小写；背景文件名为空则不成立）、故事板有可画元素、且总开关开时，游玩背景的有效压暗取 1（全黑，800 ms OutQuint），官方 `BackgroundScreenBeatmap.cs:189-195`、`Player.cs:1146`；总开关关时不生效。这一取 1 只作用在背景上：故事板层（含视频）不跟着取 1，仍按上一条吃用户压暗（`BackgroundScreenBeatmap.cs:187-196` 只覆写背景的 `DimLevel`，`Player.cs:1136`、`:1146` 只把 `StoryboardReplacesBackground` 绑给背景）。
- **血量低时淡出 playfield**（leader 裁定归本票；官方 `OsuSetting.FadePlayfieldWhenHealthLow`，默认开，`OsuConfigManager.cs:151`）：设置键 `fadePlayfieldWhenHealthLow`，默认开，持久化；设置页条目在「游玩 → 背景」小节，排在「间奏减弱」之后（`BackgroundSettings.cs:44-48`，官方文案是「Fade playfield to red when health is low」，本仓文案自写）。键的消费方：
  - 失败演出的红闪（`FailAnimationContainer.cs:135-136`）：集成分支的红闪现在无条件出现，改为读这个键，关掉就不出现；
  - HUD 的血量低红边（`FailingLayer.cs:83-98`）：红边层本身不在本票（DEBTS D318，07b 承接），它读同一个键；两边谁后并入谁接这一处。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `StoryboardStage` 的视频槽与按视频元素给的视频来源：每个视频元素按自己的路径对应一份字节与 MIME，舞台为每个视频元素各建一个实体，状态读数里的 `video` 也按元素给；不再是单个 `video` 选项，也不再经 `primaryVideo`。`update` 的播放参数（是否在播、游玩速率）照旧；游玩场景把各视频元素的字节、MIME、播放状态传给它。
- `StoryboardStage` 的压暗与显隐入口（`setDim` 及整体显隐）：接故事板层自己的有效压暗（用户压暗 − 间奏减弱）与「有效压暗 < 1，或有 Overlay 层元素 / 故事板音效」的显隐；与 `Backdrop.setTargets` 的背景压暗分开算，同名背景取 1 只进背景那一边。
- 游玩屏的 `videoBytes` 死属性：删掉，由按视频元素给字节的入口取代。
- 设置键：`showStoryboard`、`dimLevel`、`blurLevel`、`lightenDuringBreaks`、`fadePlayfieldWhenHealthLow`。设置页位置只写官方目标：`showStoryboard` 在「游玩 → 谱面」，其余四个在「游玩 → 背景」（官方 `BeatmapSettings.cs`、`BackgroundSettings.cs`）。
- 过渡屏提示卡构造的 `showStoryboard` 输入：现在没有调用方传它，要接上开关；失败红闪的显隐读 `fadePlayfieldWhenHealthLow`。
- `Backdrop.setTargets`：接有效压暗（`effectiveDim`）、间奏判定（`isBreakTimeFor`）、同名背景（`storyboardReplacesBackground`）与模糊。

**Acceptance criteria:**
- [ ] 导入带视频的谱面 → 选歌 → 开始游玩：视频出现并在播（`currentTime` 推进），与音轨位置的偏差在 ±0.3 s 内；DT 下播放速率等于游玩速率；暂停时视频暂停；放完后淡出，静态背景可见。
- [ ] 视频自己的故事板命令生效；没有顶层 Scale 命令时铺满画布；视频不随背景模糊。
- [ ] 只有 `[Events]` 里的 Video 行、没有故事板元素的谱面，视频也出现。
- [ ] 一份谱面写了两条 Video 事件：两个视频元素都出现，各自按自己的起点与时长播放与淡入淡出；两条指向两个不同的视频文件时，各自用自己路径的那份字节（不是都用第一条的），其中一条取不到只影响那一条。
- [ ] 视频文件缺失、解码失败或格式不被浏览器支持时，退回静态背景，console 无错误、无提示。
- [ ] 快速切换两份带视频的谱面十次，没有 `ERR_FILE_NOT_FOUND`；撤销顺序（pause → 去 src → load → 撤销 URL）有单测锁住。
- [ ] 「故事板 / 视频」开关关掉后故事板与视频都不显示，打开后都回来；压暗与模糊不受影响。
- [ ] 谱面带 `EpilepsyWarning` 时，过渡屏上的癫痫警告卡随「故事板与视频」开关：开关关着进入，卡不可见（进入时直接定位，不播动画，卡仍在列表里）；开关在过渡屏上由开变关，卡在 250 ms 内淡出，由关变开淡回；在过渡屏右栏（16e）里切换同一个键，卡实时跟着变（右栏未并入时，用设置存储直接写入切换来验，并入后经右栏的条目验）。
- [ ] 压暗调到 0 与 1，游玩背景的实际压暗读数不同；模糊同理（量 = 等级 × 25）；设置页里能调，默认 0.7 与 0。
- [ ] 进入间奏时压暗被减弱 0.3；关掉「间奏减弱」后不再减弱；开场之前与计分完成之后也算间奏。
- [ ] 故事板 Background 层有与谱面背景同名的图（大小写不同也算）时，游玩背景压暗取 1；总开关关掉或背景文件名为空时不生效。
- [ ] 故事板层（含视频）吃用户压暗：压暗调到 0 与 0.7，故事板层的亮度随之变（乘 `1 − 有效压暗`）；进入间奏时同样减弱 0.3，关掉「间奏减弱」后不再减弱；有效压暗到 1 时整层不显示，但故事板有 Overlay 层元素或故事板音效时不隐藏，只是全黑。
- [ ] 同名背景把背景压暗取 1 时，故事板层不跟着取 1，仍按用户压暗显示（压暗设成 0.7，同名背景谱面里背景是全黑、故事板层不是全黑）。
- [ ] 「游玩 → 背景」里有「血量低时淡出 playfield」开关，默认开；关掉后失败演出不再出现红闪，打开后出现；设置页与键同值。
- [ ] 设置页「游玩 → 谱面」分区里找得到「故事板与视频」条目；「游玩 → 背景」分区里找得到背景压暗、背景模糊、间奏减弱、血量低时淡出 playfield 四个条目。
- [ ] 白名单里各扩展名在 Playwright 的 chromium 上实测一遍：播得了的出视频，播不了的（`canPlayType` 为空或解码失败）退回静态背景，行为同上一条；视频夹具由本仓自己生成（不得用社区谱面素材）。
- [ ] 所有接受视频的入口——谱面解析（`[Events]` 的 Video 行）、故事板解析（故事板里的 Video 行）、背景播放（扩展名到 MIME）——接受的扩展名都与官方 `SupportedExtensions.VIDEO_EXTENSIONS` 一致：`.mp4 .mov .avi .flv .mpg .wmv .m4v`，扩展名大小写不敏感。不在集里的扩展名（例如 `.webm`、`.png`）三个入口都不当视频：谱面解析把那一行当背景处理，故事板解析丢掉那一行，背景播放不走视频路径（官方 `LegacyBeatmapDecoder.cs:462`、`LegacyStoryboardDecoder.cs:147`）；单测对三个入口各验一遍。
- [ ] 界面改动按 spec「视觉验证不是自动化门禁」走至少三轮截图读图：游玩中带视频、压暗与模糊各两个极端、间奏减弱对照、同名背景两态、放完露出静态背景。
- [ ] `npm run check` 退出 0。

**Out of scope:**
- 故事板触发组（Q10，官方也没实现）；谱面级音频偏移（Q9）。
- 引入任何视频解码器（许可证禁止）。
- 血量低红边层本身（官方 `FailingLayer`，DEBTS D318，07b）；本票只给它的开关键，并接失败红闪。
- 过渡屏右栏里的这些条目（16e，读写本票的键）；设置抽屉整体分区的重排（32d）。本票用到的「游玩 → 谱面」「游玩 → 背景」两个分区不留空（leader 裁定）：设置页还没有时，本票照官方建这两个分区（`BeatmapSettings.cs`、`BackgroundSettings.cs`），只建这两个、不顺带重排别的分区；32d 先并入就用它的分区，不另建。
- 故事板解析器其余数值字段的严格解析（D368，归 08e）。

承接 DEBTS：D99、D155、D367、D369

- 2026-11-11 leader 关票：并入集成分支 `3de737d3`。实现方 impl/37b <pruned>：npm run check 7737/7737；37b spec 30/30（--gpu）；视觉三轮无改动；impeccable detect Gameplay/PlayerLoader/SettingsScreen 均 []；证据 .scratch/rebuild/lane-reports-2026-10-01/37b-evidence/segD/。leader 并入后 check 7737/7737。延后：16e 过渡屏右栏切换同一个键，16e 并入后经右栏条目再验；HUD 血量低红边归 07b（D318）。真 bug 顺修：Gameplay.svelte 背景视觉 effect 在 scene 为空时不收集依赖。
