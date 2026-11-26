# 16b：游玩前过渡屏与通用加载指示（追加票）

**Status:** done

**阻塞于**：16（游玩主流程）、25（回放/autoplay 入口）、29（从成绩列表进重看）、38（beatSync、点唱机让位）、05b（`App.svelte` 路由由它先改）。
**性质**：追加票。**spec「屏幕转场、加载与过渡」一整节（故事 396–400）没有任何实现票认领**。
现状是点「开始」瞬间切进游玩屏。42 号票的癫痫警告卡**挂在这个过渡屏上**，所以 42 阻塞于本票。
2026-09-13 leader 在准备第 5 批时发现。

## 权威来源（冲突时的优先级：本票 > spec > 草稿 > 决策地图）

- spec「主菜单 / 导航 / 全局壳 / 首次引导」节 **B 小节（故事 396–400）**、H 小节（beatSync）
- spec「裁定措辞与官方实现不符，按官方写」一节（**故事 397 的"跳过"就记在那里**）
- 草稿 `.scratch/rebuild/drafts/12-shell-navigation.md` **§2.4、§2.3 末条（点唱机让位）、§2.8 与 §3 搬运判断表**
- 决策地图 `.scratch/restart-2026-09/decision-sheet.md` 里音频那一题的第 (5) 条（`PlayerLoader` 进出场扫频）

## leader 已核实的官方事实（`osu.Game/Screens/Play/PlayerLoader.cs` @ `pinned-b11b274d`）

| 事实 | 行号 |
| --- | --- |
| `CONTENT_OUT_DURATION = 300` | `:55` |
| `PlayerPushDelay => 1800 + disclaimers.Count * 500` | `:57` |
| 推进调度：进场时排一次 `pushWhenLoaded`，时刻 = 当前 + `PlayerPushDelay`；**任一检查不满足就 `cancelLoad()` 并持续重查** | `:387`、`:672-690` |
| 🔴 **`ReadyForGameplay` 要求鼠标"悬停在本屏上或 logo 上，或者已闲置"**——注释原话：*not ready if the user is hovering one of the panes (logo is excluded), unless they are idle*；拖动中不算就绪 | `:136-146` |
| 过渡屏自己的闲置判定是 `new IdleTracker(1500)` | `:306` |
| 🔴 **全文件没有 `OnClick` / `OnKeyDown` / `OnPressed`——官方没有"点击或按键跳过"**；Esc 走通用 `GlobalAction.Back` → 退出本屏回选歌页（`OsuScreen.AllowUserExit` 默认 true） | `grep` 为空；`osu.Game/Screens/OsuScreen.cs:40` |
| 提示卡片：`EpilepsyWarning` 为真 → 加一张；另两类（成绩处理公告 URL、Loved/Qualified 在线状态）**依赖在线服务，本项目无后端，不适用** | `:310-336` |
| 退场：内容 `ScaleTo(0.7, CONTENT_OUT_DURATION*2, OutQuint)` + `FadeOut(CONTENT_OUT_DURATION, OutQuint)`；卡片与侧栏 `FadeOut(CONTENT_OUT_DURATION)` 并横移出场 | `:646-669` |
| 退场时低通截止 `CutoffTo(MAX_LOWPASS_CUTOFF, 300)`、高通 `CutoffTo(0, 300)`；音量调整 `TransformBindableTo(volumeAdjustment, 0, 300, OutCubic)` | `:668-669`、`:714` |
| 卡片入场 `disclaimers.FadeInFromZero(500, Easing.Out)` | `:627` |

`src/beatmap/parser.ts:289` **已经解析**了 `[General] EpilepsyWarning`（`beatmap.general.epilepsyWarning`），不用补。

## 要建什么

1. **过渡屏**（`PlayerLoader` 的等价物）：点「开始」后、判定开始前，展示谱面信息（标题 / 难度名 / 星级）。
   开了 mod 时怎么显示，**去看 `BeatmapMetadataDisplay`（`PlayerLoader.cs:220` 构造它时传了 `Mods`）**。
2. **三条入口共用**：实况开局、autoplay、从成绩列表进重看，都经过同一个过渡屏（草稿 §2.4）。
3. **推进规则照官方**（上表）：停留满 `PlayerPushDelay` 且就绪才进入；鼠标悬停在信息面板上时不推进，闲置 1500 ms 后放行。
   **不做点击 / Enter / Space 跳过**；**Esc 退回选歌页**。spec 故事 397 与此冲突，已在 spec 按官方留痕，你在注释里引那一节即可。
4. **停留时长是机制，不是常量**：**按"卡片列表"设计**，停留 = `1800 + 卡片数 × 500`，不要写成"有癫痫警告就 +500"的二值分支。
5. **癫痫警告卡**（故事 398）：当前唯一适用的卡片类型，由 `beatmap.general.epilepsyWarning` 驱动。
   形状：**被动信息卡、停留后自动继续，不是确认/取消模态框**（spec 已留痕）；"取消"的出口就是 Esc 退回选歌页。
6. **进出场扫频**：退场时用上表那组低通/高通/音量补间；进场的扫频时长见决策地图音频题第 (5) 条（650 ms / 1250 ms），
   **回 `PlayerLoader.cs` 核对是哪一个滤镜用哪一个时长**。只准动可听的播放链，**不得动判定时钟**。
7. **重开不经过过渡屏**（故事 400）：暂停菜单的「重开」保持现在的原地重建路径。**不要为统一而把它改成离场再入场。**
8. **通用加载指示 `LoadingScreen`**（故事 399）：草稿判为**照搬归档**——`git show archive/2026-09-06/restart-baseline:src/ui/LoadingScreen.svelte`
   （归档专门对照过官方 `LoadingSpinner` 的缺口环、转速与分段旋转）。用在任何需要异步等待的屏幕切换上。
9. **beatSync** 挂在过渡屏上（节拍源是即将游玩的谱面）。**点唱机何时让位给谱面音轨**，看 `PlayerLoader` 与 `MusicController` 的音轨行为，
   并遵守草稿 §2.3 的硬约束：**任何时刻不得同时有两条音轨在播**。

## 文件所有权提示（派活时 leader 会再给确切清单）

`App.svelte` 路由由你改（05b 已先改过一轮，**在它的基础上继续**）。`Gameplay.svelte` **本批归 05c**——
你若需要"从过渡屏接手"的入口，把确切代码写进报告交 leader 接。

## 验收条件

1. 实况、autoplay、重看三条入口都先出现过渡屏，再进入判定开始的游玩画面（端到端各一条）。
3. 推进：无卡片时恰在 1800 ms 推进、1799 ms 时未推进；有癫痫警告时恰在 2300 ms——**用可注入时钟断言，不要真等**。
4. 悬停：鼠标停在信息面板上时到点不推进；保持不动 1500 ms 后推进；移开后立即推进。
5. Esc 回到选歌页，且不留下在播的谱面音轨。点击 / Enter / Space **不**提前进入游玩（反向断言，锁住"不做跳过"）。
6. 癫痫警告卡：标记为真时出现、为假时不出现；它自动继续、不需要点确认。
7. 暂停菜单「重开」**不**出现过渡屏（端到端）。
8. 过渡期间与进入游玩后，**同时在播的音轨数恒 ≤ 1**（端到端，给出可观测的断言手段）。
9. 视觉验证循环至少三轮（过渡屏、带癫痫卡的过渡屏、加载指示各截图对照）。
10. `npm run check` 退出 0；既有端到端里凡是"点开始就直接进游玩"的，**改成等过渡屏推进**（或在测试里注入时钟），不许删用例或放宽断言。

## 三条红线

- **不许把"合理推断"的官方行为写进注释当依据、再用测试把它锁死。** 上表之外的官方行为一律回
  `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 查（`git show pinned-b11b274d:<path>`，**只读，不许 checkout/switch/reset/stash**）。
- **不许写"怎么错都是绿"的断言。**
- **不许在本机跑 `npx playwright test` / `npm run preview` / 占用 4173 端口**；视觉截图用 leader 指定的独立端口。

## 裁定（2026-10-18，leader，审第一阶段报告后）

第一阶段报告：[`16b-evidence/phase1-design.md`](../lane-reports-2026-10-01/16b-evidence/phase1-design.md)（下称「报告」）。**冲突时以本节为准**，上面「要建什么」「验收条件」里与本节不符的写法作废。

**leader 回源亲核**（`pinned-b11b274d`，逐条读过原文）：

- 推进：
  - `PlayerLoader.cs:387` 进场时排一个每帧重复（`repeat=0`）的检查，首次执行 = 进场 + `PlayerPushDelay`（`:57`，`1800 + 卡片数 × 500`）。
  - 就绪后还有 500 ms 去抖（`:702-734`），去抖中每帧重查，不就绪就 `cancelLoad()`（`:685-690`）。
- 就绪 `ReadyForGameplay`（`:136-145`）= 窗口激活（回放豁免，`ReplayPlayerLoader.cs:21`）&&（本屏被悬停 || logo 被悬停 || 闲置）&& 没在拖拽 && 没有聚焦的浮层。
  - 拦悬停的只有 `PlayerLoaderDisclaimer`（`PlayerLoaderDisclaimer.cs:117-123`）与 `PlayerSettingsGroup`（`PlayerSettingsGroup.cs:17-22`）。
  - 闲置：`IdleTracker(1500)`（`:306`），`LoadComplete` 时记一次交互（`IdleTracker.cs:48-52`），严格大于 1500 ms（`:57`），窗口不激活时的输入不算（`:76-77`）。
- 元数据展示（`BeatmapMetadataDisplay.cs:101-236`）：logo 占位、标题、艺术家、300×60 缩略图、难度名、星级、Source、Mapper、mod。
- 卡片：`EpilepsyWarning` 生成（`:310-313`）；故事板关闭时淡到 0 但仍在容器里（`:345-346`），所以照样计入停留。
- 进场（`:368-391`、`:582-642`）：内容 500 ms 淡入、650 ms 从 0.7 缩放到 1（OutQuint），缩放完才开始加载 Player；元数据 500 ms 后淡入；侧栏与卡片 750 ms 后淡入并横移。
- 滤镜（`:634-639`，`AudioFilter.cs:16,55-112`，`ITransformableFilter.cs:23`）：
  - 低通 22049 → 1000 Hz，650 ms OutQuint，**之后一直停在 1000 Hz**，直到退场；
  - 高通瞬时到 300 Hz，再 1250 ms 线性降到 0；
  - `fQ = 0.7`，低通 ≥ 22049、高通 ≤ 1 时摘掉。
- 放行（`:411-427`）：`Track.Stop()`、摘音量调整、立即摘两个滤镜。Esc（`:429-448`）：退场动画 + 滤镜 300 ms 回到不生效，**不停轨**。
- 背景（`:505-537`、`:123-134`、`:53`）：加载页上忽略用户设置、模糊 15、亮度压到 0.8（200 ms）；只有悬停视觉设置组或快速重开时撤掉。
- logo（`:452-477`，报告漏了这一项）：移到屏心（300 ms OutQuint）、缩到 0.15、淡入 350 ms，250 ms 后跟踪到标题上方的占位（500 ms InOutExpo）。
- Player 入场（`Player.cs:1113-1163`）：整屏 alpha 0，缩放 0.7 → 1（750 ms OutQuint），250 ms 后 250 ms 淡入；`GameplayClockContainer` 750 ms OutQuint 淡入；背景 250 ms 回到白。**本仓 `Gameplay.svelte` 没有这一段。**
- 重开（`Player.cs:769-784`，`PlayerLoader.cs:393-409,570-611`）：经 `PrepareLoaderForRestart` 退回 `PlayerLoader`；暂停菜单与失败菜单的「重开」是普通重开（`Player.cs:324,524`），快速重开键才是 `Restart(true)`（`:352,1005`）。
- 页脚：`OsuScreen.ShowFooter` 默认 false（`OsuScreen.cs:42`），`SoloSongSelect` 的加载页覆盖成 `!QuickRestart`（`SoloSongSelect.cs:181-189`）；`SoloSongSelect.cs:99` 在加载页存在时忽略再次开局。
- 静音警告（`:777-819`）：主音量 × 音乐音量 ≤ 0.01 或已静音时，同一次会话只发一次；点击把两项各恢复到至少 0.5。
- 选歌页列表加载（`BeatmapCarousel.cs:780-803`）：筛选超过 250 ms 才显示 `LoadingLayer`，同时列表 1000 ms 压暗到 0.5；完成后 500 ms 恢复。

结果与报告一致，另补上 logo、背景压暗、Player 入场、选歌页加载层四项。

1. **R1 结构：A**。过渡屏是盖在已挂载、闸住起播的 `Gameplay` 上的覆盖层。
   - 接受报告 §3.2 的补丁：三个可选 prop（`startGate`、`onAssembled`、`onLoadError`），闸放在挂输入与窗口监听之前；不传时与今天完全一致。
   - App 在加载页时钟 ≥ 650 ms 且皮肤恢复就绪后才挂 `Gameplay`，镜像 `:616-620`。收益没验证，S2 读出四个 demo 谱面的装配耗时（硬件、SwiftShader 各一份）写进交付报告，不断言。
   - `App.svelte` 里按 `screen.name === 'play'` 判断的 6 处改成按相位判断（报告 §3.1）：加载页上工具栏、通知、设置浮层照常可用（官方首次进入不隐藏浮层，`:59`）。
   - 再次触发开局：`beginPlay` 已在加载页或游玩中就直接返回（对应 `SoloSongSelect.cs:99`）。
3. **R3 验收 3、4 改成官方语义**：
   - 验收 3：无卡 `1799` 等待、`1800` 进入去抖、`2300` 放行；一卡 `2299` 等待、`2300` 进入去抖、`2800` 放行。两个边界都断言，用可注入时钟。去抖中变不就绪要回到等待，重新就绪重新计 500。
   - 验收 4：拦悬停的是卡片（本仓没有设置组，无卡谱面上悬停闸为空）；闲置从进场起算，严格大于 1500 ms；指针移开卡片后立即进入去抖，再 500 ms 放行；悬停 logo 视同就绪；窗口失焦时移动鼠标不算交互；浮层打开时不就绪。
4. **R4 重开：本票维持原地重建，登记欠账**。
   - 票面第 7 条与验收 7（重开不出现过渡屏）本票照旧。
   - 但这不是永久偏离：故事 400 自己标了推论，没有所有者原话（DEBTS 规则 4），而官方的重开经过加载页（见上）。
   - 改成照官方开新票 **16d**，登记 **D215**。
5. **R5 点唱机让位挪到放行时**，照 `OnSuspending`。过渡期间点唱机照常在播，低通压在 1000 Hz。
   - 放行顺序：`jukebox.pause()`（非用户）→ 立即摘滤镜 → 兑现 `startGate` → `clock.play`。
   - Esc：滤镜 300 ms 回到不生效再摘，点唱机继续播。
   - 38g T4、38c（38e 那条）、43s 的前提随之改写，每条写「原值 → 新值 + 理由」（报告 §4.3），不许删用例或放宽断言。
   - 验收 8 的判据：过渡期间在播的是点唱机，放行后是游玩主音轨，两者有先后，任一时刻在播数 ≤ 1。
   - 退场的音量补间不做：官方补间开始后下一帧就 `Push`，`OnSuspending` 当场 `Stop`，补间只活一帧。
6. **R6 返回钮只给实况入口**（回放入口没有页脚，见上），与 Esc 同一个处理函数，不是跳过。测试里不要聚焦它，否则 Space 会合法激活它。
7. **R7 静音警告在范围内**：`volumeMaster × volumeMusic ≤ 0.01` 时发一次（同一页面会话内只一次），文案照 `NotificationsStrings.cs:40` 译成中文，点击把两项各恢复到至少 0.5。本仓没有静音开关，只判音量。点击动作用 38b 的 `onActivate`。低电量警告不做（浏览器没有标准电量 API）。
8. **R8 autoplay 那条端到端标 PARTIAL**。产品里没有 autoplay 入口（D126 → 22g），16b 只留接缝：`PlayContext.autoplay?` 原样传给 `Gameplay`，加载页只读 `mods`。登记 **D211 → 22g**，由 22g 补这条端到端。
9. **R9 加载指示**：
   - 交付共享的 `src/shell/LoadingSpinner.svelte`，把 `LeaderboardPanel.svelte` 本地那份迁过来，同一契约只留一份。
   - 照官方补上分段旋转（每拍 +90°、InOutQuart、拍长 < 600 ms 时翻倍隔拍，`LoadingSpinner.cs:198-236`）与 PopIn 的 50 ms 停顿（`:174-196`）。
   - 使用点：加载页缩略图（对应 `MetadataInfo.Loading`）、排行榜（迁移）、选歌页列表加载（S4，照 `BeatmapCarousel.cs:780-803`）。设置页由 S4 核：本仓设置页若没有异步等待就不加。
   - 票面第 8 条「照搬归档」作废，改判「参考重写」，按报告 §3.8 逐项取舍（8 个设计 token 不存在、`ripple` 与 `pulse` 来自 `OsuLogo` 不是 `LoadingSpinner`、`prefers-reduced-motion` 不做）。
   - 草稿 12 §2.1 的「其余屏幕走动态 `import()`」不做。spec 故事 399 要的是加载指示，不是拆包；本票不承接拆包，也不登记。
10. **R10 官方有、本票不做的三项，各自登记**：
    - **游玩前设置组**（`PlayerLoader.cs:239-278` 的视觉、音频、输入三组，以及悬停视觉设置时预览背景的那一支 `:514-526`）→ 新票 **16e**，登记 **D213**。
    - **logo 跨屏移动**（`:452-477`）：本仓每屏各画自己的 logo，没有跨屏共享的同一个元素，主菜单 → 选歌页 → 加载页都没有交接。→ 新票 **05e**，登记 **D214**。16b 的加载页在标题上方画一个静态 logo（缩放 0.15，350 ms 淡入），悬停它视同就绪。
    - **加载页滚轮调音量**（`:212` 的 `GlobalScrollAdjustsVolume`）→ **38f**，登记 **D212**。
12. **背景压暗归本票**（S2）：加载页上背景亮度乘 0.8（200 ms，线性），放行时撤掉；现有 loading 相位（σ15、忽略用户设置）不变。
13. **mod 展示用文字缩写**：官方是图标，图标字形来自 `ppy.osu.Game.Resources`，按版权边界永不可抄。这是永久规则，不进 DEBTS。用仓库里已有的 mod 缩写徽标组件，S2 先 grep。
14. **文件所有权**：票面「`Gameplay.svelte` 本批归 05c」是 2026-09 的旧排批，作废；本票必须改它（R1 的补丁）。

**拆分与顺序**：
- **S1 纯模块**（haiku max，不开浏览器，**现在开工**，只建新文件，产品里没有调用点，可与 43m-a 第二段并行）：
  - `src/screens/loader/playerLoaderRules.ts`：常量、`pushDelayMs`、就绪判定、推进状态机、静音警告判据；
  - `src/screens/loader/loaderCards.ts`：`buildCards`；
  - `src/screens/loader/loaderTimeline.ts`：加载页进场、退场、logo、背景压暗、Player 入场的取值，全是时间的纯函数，缓动用 `applyEasing`；
  - `src/audio/trackFilters.ts`：扫频曲线与滤镜的挂接、摘除，用假 `AudioContext` 单测；
  - `src/shell/loadingSpinnerRules.ts`：分段旋转的拍规则、PopIn / PopOut、盒子尺寸；
  - 各自的单测（报告 U1–U7，加 spinner 一组）。
- **S2 集成与浏览器**（sonnet xhigh）：
  - 范围：`PlayerLoader.svelte`（放 `src/screens/loader/`）、`LoadingSpinner.svelte`、`LeaderboardPanel.svelte` 迁移、`App.svelte` 路由与让位交接、`Gameplay.svelte` 补丁与 Player 入场、`backgroundVisuals.ts` 压暗、beatSync 挂载、返回钮、静音警告，以及 16b 自己的 spec 和视觉循环三轮。
  - 不碰 `SongSelect.svelte`。
  - 开工条件：43m-a 第二段的浏览器回归跑完。
  - `Gameplay.svelte` 串行链上排在 22h-2 之后（22h-2 不开浏览器、改动小，先落），16c、05c、37b、16d 之前。
- **S3 既有 spec 清扫**（sonnet xhigh，串行，紧接 S2，可以由同一个实现方连做）：
  - `tests/helpers/navigation.ts` 装快进时钟 `window.__owLoaderClock`，59 个文件共用，S3 期间冻结别的票对它的改动；
  - 改写 38g T4、38c、43s；
  - 回归由 leader 分段跑全量门禁。
- **S4 选歌页列表加载层**（haiku max，开浏览器）：只改 `SongSelect.svelte` 的列表加载分支，照 `BeatmapCarousel.cs:780-803`；排进选歌页串行链，S2 之后任意两张票之间。
  - 2026-10-18 范围追加（leader 审 S2 时）：过渡屏的返回钮与选歌页 `.ss-footer-back` 是同一个官方元素（全局页脚的返回钮），S2 修复轮在 `PlayerLoader.svelte` 里另写了一份样式。S4 改 `SongSelect.svelte` 时把两份抽成一个共享组件，两处都改用它，包围盒断言保持。
  - 2026-10-18 第二项范围追加（leader 答 S2 修复轮的提问时）：星级缓存。
    - 现状：过渡屏与选歌页各算各的星级。
    - 官方：`BeatmapDifficultyCache` 是全局唯一的一份（`osu.Game/OsuGameBase.cs:323` 注册），按「谱面 × ruleset × mods」缓存（`osu.Game/Beatmaps/BeatmapDifficultyCache.cs:32-36,371-383`）。
    - S4 改 `SongSelect.svelte` 时让两处共用一份缓存。
    - 过渡屏「先显示库存的无 mod 值，再跟随 mods」的做法保留：官方 bindable 的初值就是 `new StarDifficulty(beatmapInfo.StarRating, 0)`（同文件 `:132-138`）。
- 关票在 S4 之后。

**新增验收 11**：`data-loader-phase` 在端到端里可读三个相位（`waiting`、`debouncing`、`released`），推进的断言读它。

## S1 验收（2026-10-18，leader）

实现方交付原文：[`16b-evidence/S1/delivery-report.md`](../lane-reports-2026-10-01/16b-evidence/S1/delivery-report.md)；brief：[`16b-evidence/S1-brief.md`](../lane-reports-2026-10-01/16b-evidence/S1-brief.md)。

**结论：接受，提交。**

- **范围**：六个纯模块与单测，全是新文件，产品里没有调用点：
  - `src/screens/loader/` 下的 `playerLoaderRules.ts`、`loaderCards.ts`、`loaderTimeline.ts`；
  - `src/shell/loadingSpinnerRules.ts`；
  - `src/audio/trackFilters.ts`。
- **leader 复核**：
  - 重跑六份单测：125 条全过。
  - 实现方的写入记录只有这 12 个文件，转写记录里没有 `msg_ccr_` 线路的回复。
  - 读了 `stepLoader` 与 `readyForGameplay` 全文，与 `PlayerLoader.cs:136-145,672-734` 逐项对得上；`playerEntryVisualAt` 的淡入是 250→500 ms，与 `Player.cs:1121-1125` 一致（`Delay` 不推进序列的当前时刻）。
- **实现方的验证**：40 条拔线全部变红；`npm run check` 退出 0（3343 条单测）。
- **接受的偏离**（报告第 ② 节）：
  - 标题缺省显示罗马字（`ShowUnicode` 缺省 false，与选歌页一致）；
  - 高通在连续值 < 1.5 Hz 时摘掉（约 1243.75 ms），对应官方 `Cutoff` 取整后 ≤ 1；
  - 放行时 logo 150 ms 淡出，是 `LogoSuspending` 的那一半，缩放那一半归 05e。
- **交给 S2，必须在浏览器里核的两条**：
  1. **Esc 落在进场扫频途中**：`trackFilters.ts` 先 `cancelAndHoldAtTime(t)` 再从同一时刻 `setValueCurveAtTime(…, t, …)`。Chromium 对自动化事件的重叠检查可能在这里抛 `NotSupportedError`，单测的假 `AudioContext` 测不到。S2 的端到端要有一条「进场 300 ms 内按 Esc」，读控制台错误与滤镜读数；抛错就改排程（推断，没跑过）。
  2. **挂接时显式设直通值**：不设的话 `BiquadFilterNode` 缺省 350 Hz，会把音乐闷掉（单测 F8 钉住了构造这一侧，接线侧要在浏览器里读一次 `frequency.value`）。
- 其余接线要点见交付报告第 ⑦ 节，S2 brief 已指向它。

## S2 审查（2026-10-18，leader）

实现方交付：[`16b-evidence/S2/delivery-report.md`](../lane-reports-2026-10-01/16b-evidence/S2/delivery-report.md)（sonnet xhigh）。

**结论：结构接受，进修复轮；S2 不单独提交，与 S3 一起并进集成分支。**

- **接受的部分**（leader 读过 diff）：
  - `App.svelte`：屏幕模型 `play + phase`、`beginPlay` 收口与早退。
  - 放行顺序：`jukebox.pause()` → `releaseLoaderSweep()` → `startGate.release()`，照裁定 R5。
  - 取消闸的时机：先等屏幕切换落地（`tick()`），再 `cancel()`，避免 `Gameplay` 把取消当成放行。
  - `Gameplay.svelte`：闸在装配完成之后、挂输入之前；取消路径走 `cancelled`；装配失败调 `onLoadError`。
  - `trackFilters.ts` 的产品缺陷修复：曲线起点那一刻不算走完。修前低通的进场扫频一次也没有响过，单测 U6 修前红、修后绿。
  - `playLoaderBeatmap` 用 `$state.raw`：深代理传给难度 worker 会抛 `DataCloneError`。
- **leader 抽看的截图**（第三轮 `.tmp/16b2-shots/20261018-055411/`）：g1 t0 与 t1250、g2 有卡 1280 与 360、g3 暂停、g4 放行 p150 与游玩 p750、g5 HR+DT、g6 转圈 t1250。看出两处观感缺陷，实现方三轮都没看出来：
  1. **返回钮的位置不对，而且一直看不见**。官方实况入口显示全局页脚（`SoloSongSelect.cs:181-189`，`ShowFooter => !QuickRestart`），返回钮在左下角。本仓放在右上，每张截图里都被通知条盖着。
  2. **星级不是官方的胶囊**。官方是 `StarRatingDisplay` Regular 档（`BeatmapMetadataDisplay.cs:193-199`、`StarRatingDisplay.cs:67-160`）：底色是星级色，300 ms InQuint 淡入。本仓是一段黄色文字，`--star-colour` 没有任何地方设置，所以永远是兜底的黄色；算出来之前显示「—」。
- **既有 spec 的影响**（实现方在副本上实跑了 4 个文件、18 条）：38g T4（`:285`）与 38c 38e（`:336`）因 R5 变红，正是设计报告 §4.3 预期要改写前提的那两条。
- **为什么 S2、S3 一起提交**：只提交 S2 时，集成分支上会有已知变红的既有 spec；59 个会点开始的 spec 每次多等 0.7–2.5 s，还贴着 Playwright 5 s 的默认超时。S3 的快进时钟与三条改写是 S2 的另一半。
- **修复轮与 S3 的 brief**：[`16b-evidence/S2fix-S3-brief.md`](../lane-reports-2026-10-01/16b-evidence/S2fix-S3-brief.md)，由 S2 的实现方接着做。先写代码，浏览器段排在 43m-c-2 之后。返回钮的样式要在 `PlayerLoader.svelte` 里另写一份（`SongSelect.svelte` 归 43m-c-2）。两份抽成共享组件的事交给 S4：S4 本来就要改 `SongSelect.svelte`。

## S2 修复轮与 S3 验收（2026-10-18，leader）

实现方交付：[`16b-evidence/S2fix-S3/delivery-report.md`](../lane-reports-2026-10-01/16b-evidence/S2fix-S3/delivery-report.md)（sonnet xhigh，S2 的同一个实现方）。brief：[`S2fix-S3-brief.md`](../lane-reports-2026-10-01/16b-evidence/S2fix-S3-brief.md)。分段日志、逐文件计数、拔线日志、`hasFocus` 探针、第 4 轮的几张截图都在同一目录。

**结论：接受。S2 与 S3 一起提交**（`git log --grep '^16b S2+S3'`）。16b 票继续 S4，关票在 S4 之后。

- **A1 返回钮与页脚**：
  - 过渡屏画出全局页脚条（`ScreenFooter.cs:39,85-88`，`Background5`，高 50）与左下的返回钮。
  - 返回钮与选歌页 `footer-back` 的包围盒逐位相同：1280×720 下是 10.7, 664.9, 213.3×44.4；1024×768、360×640 同样逐位一致。
  - 放行时整条按 `PopOut` 下沉（OutQuint 500 ms，75 单位）；Esc 退出时不动；回放入口没有页脚。
  - 两份样式（`PlayerLoader.svelte` 与 `SongSelect.svelte`）抽成共享组件，归 S4（范围追加第一项）。
- **A2 星级胶囊**：
  - 照官方 Regular `StarRatingDisplay`：底色 `starColour`，字色 `starTextBand`。淡入 300 ms InQuint，读过渡屏的可注入时钟。
  - 初值是库里存的无 mod 星级（官方 bindable 的初值，`BeatmapDifficultyCache.cs:132-138`），之后由 `StarRatingFollower` 跟随 mods。
  - 与选歌页共用一份缓存，归 S4（范围追加第二项）。
  - 1.89★ 显示为粉色，不是官方光谱的青蓝。这是本仓自己的色板（`app.css` 的 `--star-N`，SPEC §0「具体色值原创选取」），选歌页同样如此，不是缺陷。
- **A3 第 4 轮视觉**：leader 亲自看了 8 张 PNG：
  - `g8-loader-1280x720` 与 `g8-select-1280x720`：返回钮同位同色；
  - `g8-loader-360x640`：选歌页同视口的返回钮字号同样很小，两边用同一套尺寸；
  - `g9-stars-high-zoom`（8.91，深底白字）、`g9-stars-low-zoom`；
  - `g9f-fade-dt150`：胶囊约 3% 不透明，与 InQuint 在 150 ms 处的 0.031 一致；
  - `g10-release-p100`（内容淡出、页脚下沉）、`g10-release-p200`（游玩屏入场的 250 ms 延迟内）。
  - 实现方第一轮淡入帧是空白，因为截图脚本没把胶囊的淡入与元数据 500 ms 的延迟淡入错开（官方 `BeatmapMetadataDisplay.cs:246-258` 也是同一结构），补拍后三帧可见。这是仪器问题，不是产品缺陷。
- **S3 快进时钟**（`tests/helpers/navigation.ts`）：
  - `gotoSongSelect` 与 `reloadToSongSelect` 先装 1000 倍速的 `window.__owLoaderClock`；用例自己装过就不覆盖；`useRealLoaderClock(page)` 退出。
  - 状态机每帧只走一步，等待、去抖、放行三个相位都会经过；就绪的真实条件（装配完、窗口激活、悬停、浮层）不受影响。
  - `document.hasFocus()` 实测：headless-shell 与 `--gpu` 两种浏览器都是 true，包括开第二个页面、`bringToFront` 之后。真实时钟下，点开始到 `playing` 用了 2625 ms（headless-shell）和 2586 ms（gpu）。
- **三处前提改写**，都是「原值 → 新值 + 理由」，各配一根「让位挪回点击」类的拔线，都红在预期的那条断言上：
  - **38g T4**：窗口里在响的元素从 0 改为 1（R5：让位挪到放行时；官方过渡屏期间音轨照常播）。另加两条断言：强行触发之后仍是同一个元素在响；放行进游玩后没有元素在响。
    - 窗口过后先收起点唱机浮层再等 `playing`：浮层开着就不就绪（裁定 R3 验收 4），收起是真实用户的做法，断言没有放宽。
  - **38c 的 38e**：从「从不 `play()`」改为「过渡屏期间新元素在响、放行后暂停、在响的音轨始终 ≤ 1、`media-pause` 先于第一次 `track-start`」。
  - **36c 用例 11**：brief 没列，是 S3 全量跑里查出来的。加载期背景灰度从 120 改为 `120 × 0.8 = 96`，容差不变。
    - leader 回源核过：`PlayerLoader.cs:123-134` 的 `BackgroundBrightnessReduction` 设成 `OsuColour.Gray(0.8f)`。
    - 「非纯黑」与「起播后落到 dim 0.7」两条断言原样保留。
    - 拔线 M47（去掉过渡屏底图的 brightness）红。实现方第一版拔错了位置，改过之后才红。
  - **43s**：逐条审过，不改断言。
- **拔线**：M20、M22、M30–M47 全红（`mutations/`）。M33 的两条里只有放行那条红，Esc 那条按设计保持绿。
- **实现方的分段跑**（62 个文件，HEAD `ef0f7a8` 加 16b 文件的副本）：421 过，9 红，都已查明：
  - 36c 用例 11：已按上面改写，重跑通过；
  - `39d-taiko-legacy-texture-sizes` 6 条：测试侧 import 了工作树里 18c 在制的 `layout.ts`（判定线 240 px），构建来自 HEAD（197 px），两边不一致。把 18c 的两个文件叠进构建后 10/10。与 16b 无关。
  - `npm run check` 退出 0。
- **leader 全量门禁**：
  - 对象：HEAD `<pruned>` 加本票 27 个文件的冻结副本，`--gpu`，四段串行，13:37–15:28Z。证据在 [`leader-gate/`](../lane-reports-2026-10-01/16b-evidence/S2fix-S3/leader-gate/README.txt)。
  - 两个 39d spec 的测试侧 import 了 18c 在制的 `layout.ts`。门禁换成把 import 指向副本的两份拷贝来跑：10/10、3/3。
  - 结果：
    - A 段 225/225；
    - B 段 239 条：237 过，1 skip，1 红。skip 是 `16b-loader-flow:277` 的 fixme（D211 → 22g）。
    - C 段 253/253；
  - **B 段的红不归本票**：
    - 用例是 `19c-first-judgement-hitch:119` mania 的症状断言：首次判定窗口内最大 rAF 间隔 104.0 ms，阈值 65。契约断言（起播前解码完、起播后零解码）都过了。
    - 对照：同一副本 ×10 全过；只有 HEAD 的副本 ×10 也全过。两边各有一次 62.6 ms 的单帧掉帧，HEAD 那边另有 41.5、45.5 ms。
    - 两边分布没有差别，多帧停顿在单跑里复现不出来。spec 头注释本来就把这条标为本机 PARTIAL。
    - 读数登进 02g 票面裁定第 6 条，并进第二阶段 ×20 的分布一起判断。
  - 提交态的 `check` 链在副本里跑，过：样式 49 个文件；svelte-check 1166 个文件 0 错；`tsc` 三份退出 0；单测 3555/3555。
- **登记**：无新欠账。

## 范围追加（2026-10-19，leader，DEBTS D248）：过渡屏的三处斜体改直体

- **本仓**：`src/screens/loader/PlayerLoader.svelte:592`、`:600`、`:673` 写 `font-style: italic`。
- **官方**：`OsuFont.GetFont` 的 `getItalics()` 恒返回 false（`osu.Game/Graphics/OsuFont.cs:96-101`），`italics: true` 的调用一律画成直体。
- 归 S4（S4 本来就要改 `PlayerLoader.svelte` 的返回钮）。三处各写「原值 → 新值 + 出处」；视觉循环里看一眼过渡屏的标题与元数据。关票时核销 D248。

## S4 第一段审查（2026-10-21，leader）

[brief](../lane-reports-2026-10-01/16b-evidence/S4-brief.md)；实现方 sonnet xhigh，工作树 `.claude/worktrees/16b-s4`（分支 `lane/16b-s4`，起点 `<pruned>`）。第一段不开浏览器，交付报告走返回文本，leader 在第二段收尾时一起入库。**结论：接受，进浏览器队列（排在 18e 之后）。**

- **`src/App.svelte` 不在 brief 的独占清单里，接受这处改动**（leader 逐行读过 diff，+9 −1）。缓存键要「谱面集内容身份 + 难度文件名」，`PlayerLoader` 自己拿不到；`App.loadStoredStarRating` 本来就在读谱面库，新增的 `playLoaderStarIdentity` 与初值同一次读库得出，没有新的 I/O。读不到时为 `null`，过渡屏退回私有缓存，不碰全局缓存。
- **顺手修掉 43i 留下的一处缺陷**：`starRatingCacheKey` 原来只有谱面集内容身份，同一集里的几个难度共用一个键（实现方实测：同集 a.osu 先算出 3，b.osu 真值 7 订阅时也拿到 3）。43i 的端到端只用单难度夹具，所以没暴露。新键是 `内容身份|难度文件名|模式|按缩写排序的 mods`，照官方 `BeatmapDifficultyCache.cs:371-383`。同票修掉，不另登记。
- **全局缓存加了作废**：`forget(contentHash)` 对应官方 `Invalidate`（`:101-108`），在删除谱面集、导入替换两处调用。理由：缓存活得比选歌页久。
- **`tests/16b-loader-footer-stars.spec.ts` 两条只挪前置条件，接受**：两条都把 `setDifficultyDelay(4_000)` 提到过渡屏命中缓存之前，断言原样保留。原顺序下，过渡屏会命中选歌页刚算好的值，「先显示库存值」这一步看不到；第二条甚至把初值整条摘掉也不会红。命中缓存的那一半由新 spec `16b-s4-shared-parts.spec.ts` 钉住。
- **第二段要盯的风险：首次进选歌页的压暗。** 照官方 `SongSelect.cs:874-885`：没有有效选中时加载层 0 ms 出现，列表按 OutQuint 1000 ms 压向 `Gray(0.5)`；读完库后按 500 ms 恢复。读选歌页像素的既有 spec 若在恢复完成之前取样，会读到偏暗的颜色。
  - 裁定：第二段的回归先照实现方列的 23 个文件跑。若有既有 spec 因为恢复补间变红，允许在 `tests/helpers/navigation.ts` 的 `gotoSongSelect` 里加一步「等加载层退场、恢复补间走完」。只加这一步、不改别的，受影响的 spec 逐个列出并重跑。
  - 其余引用相关 testid 的 spec 由 leader 的全量门禁覆盖。
- **单测**：新增和改动的 5 个文件共 47 条，全过；`npm run check` 退出 0（svelte-check 1175 个文件 0 错，单测 3809/3809）。这两组数字取自实现方报告，第二段收尾时 leader 在提交态上重跑。

## S4 第二段审查（2026-10-21，leader）

[第一段报告](../lane-reports-2026-10-01/16b-evidence/S4/report-seg1.md)、[第二段报告](../lane-reports-2026-10-01/16b-evidence/S4/report-seg2.md)；提交 `9268451`（`lane/16b-s4`），由 `c0d5ad3` 与 18e 一起并进集成分支。**结论：接受**；关票等全量门禁，见下一节。

- **leader 用自己的脚本从原始 Playwright JSON 读了一遍**（[`S4/leader/matrix.txt`](../lane-reports-2026-10-01/16b-evidence/S4/leader/matrix.txt)）：
  - head（`<pruned>` 的 src，叠上新 spec）12/12 红，工作树 ×3 共 36/36 绿。两次都在最后一次修改 spec（20:50:50Z）之后跑。
  - 报告里「连跑三遍」的 `tree1`、`tree2` 早于 spec 的最后一次修改，不算数。算数的是 `tree3`（×3）和回归里的那一次。
  - e2e 拔线 20 根各红自己点名的那几条。每根只跑它对应的用例，所以「没有误红别的用例」只覆盖了这几条。
  - 单测层的 6 根拔线没留日志，只有实现方的叙述，算间接证据。
  - 回归 23 个文件 308 过、1 skip。skip 那条是原有的 fixme（D211 → 22g）。
- **leader 亲自看的 PNG**：
  - `r3-L2-loader-hr-full-1280x720`：标题、艺术家、难度名都是直体（D248）；胶囊从第一帧就是 HR 的 3.45，深色字；左下的返回钮与页脚正常。
  - `r2-S1-first-entry-layer-700ms-1280x720`：列表区压暗，中间有转圈方块。搜索框和筛选控件也是暗的，那是读库期间 `controlsDisabled` 的禁用态，本票之前就是这样，不是压暗层。压暗层只包列表（`.ss-list-loading`）。
  - `r3-L5-back-on-select-1280x720`：回到选歌页，没有加载层、没有压暗；星级回到 3.18★，Mods 计数已清。
- **代码审查**：
  - 缓存键里模式与 mods 都在键的末尾，模式又是固定的四个 id，所以难度文件名里就算有 `|` 也撞不了键。
  - `forget` 按内容身份前缀删除；内容身份是十六进制哈希，不同谱面集之间不会误删。
  - 缓存不设上限，与官方 `BeatmapDifficultyCache` 一样，由作废控制。
  - 诊断用的计算记录 `calculationLog` 也没有上限。它每次计算只追加一条短串，增长量由用户操作决定，接受。
- **压暗恢复的风险没有发生**：23 个文件里没有一条因为恢复补间变红，`tests/helpers/navigation.ts` 没改。其余引用相关 testid 的 spec 由全量门禁覆盖。
- **`npm run check`**：leader 在合并态 `c0d5ad3`（18e 与 16b 都在）上重跑，退出 0。svelte-check 1176 个文件 0 错 0 警告，单测 3861/3861。

## S4 全量门禁与关票（2026-10-22，leader）

证据在 [`16b-evidence/S4/leader/gate/`](../lane-reports-2026-10-01/16b-evidence/S4/leader/gate/)：四段的 spec 清单、原始 JSON、逐条日志，汇总在 `summary.txt`。**结论：关票，D248 核销。**

- **范围**：合并态的 src `c0d5ad3`（18e 与 16b S4 都在），HEAD 里跟踪的 124 个 spec 文件。A、B、C 三段按 `test(` 个数贪心切分，gen 单独一段，串行跑：A 段重建，后三段复用 A 的产物。B、C、gen 开跑时 HEAD 是 `<pruned>`，比 `c0d5ad3` 只多一份票面文字。
- **跑法**：每段一个 harness 后台任务，e2e 的 `--global-timeout` 110 分钟，低于后台任务的 2 小时上限，到点由 Playwright 自己收尾。不再用隐藏控制台。
- **结果**（2026-10-21T22:33Z – 10-22T00:44Z，D3D11 硬件渲染）：
  - A 293/293，44.2 分钟；B 278/278，41.6 分钟；C 290 过、1 skip，40.3 分钟。
- **与 10-20 的门禁对照**（16c 关票那次：817 过、13 红）：那次的非权重红这次全绿，包括 `24f:316`（D259）、`39c:1484`（D261）、`43i:417`、`43j:284`、E8、E1。
  - `39c:1484` 这次 26.0 s。10-20 上午是 23.8 s，下午是 31–33 s。读数记进 D261 的现状，交 02g。
  - 单次全绿不等于 D259 的余量问题已经消失。几何上的余量要由 02g 按 ×20 的分布去读。
- **`npm run check`**：合并态 `c0d5ad3` 上退出 0（日志 `npm-check-merged.log.txt`）。
- **关票核对**：承接方是 16b 的 DEBTS 行只有 D248，本次核销。S1–S4 全部验收。
