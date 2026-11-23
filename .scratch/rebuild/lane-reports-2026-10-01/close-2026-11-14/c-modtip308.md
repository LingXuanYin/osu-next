# c-modtip308：308（mod 卡悬停提示）

分支 `impl/c-modtip308`，起点是集成分支的 `9b17b2773`。集成分支头 `<pruned>`（310 的 6 个提交）早已并入（合并提交 `2126360db`），这次检查时头没有再动，所以没有新的合并提交。本轮代码的末次提交是 `70220ebb9`；之后的文档提交另起，见 git 历史。更早已并入过 `f351ff71d`（`fa1836288`，默认的合并信息，没有票号前缀）。证据在同名子目录 `c-modtip308/`（摘要与选出的截图；远端日志全文不入库）。

## 结论

交付：mod 卡悬停时显示官方的提示。内容是 mod 描述，加一行互斥列表；没有互斥时显示「与所有 mod 兼容」（英文「Compatible with all mods」）。时序与位置照官方：220 ms 延迟、半径 20 单位的重置、200 ms OutQuint 淡出；southeast 放置，右缘留 5 单位，靠右时夹取，下方放不下时上翻。尺寸与偏移以外层单位 s1 计（s1 = min(W/1024, H/768)，即 `screenUnits` 写在 `:root` 上的 `--s1`）。底色、描述、互斥标题分别用现有的 `--ov-background6`、`--ov-content1`、`--ov-content2`，没有新增令牌。原生 `title` 去掉，无障碍名由卡片内容提供。

验收（70220ebb9）：check exit 0；308 ×3 36/36；308 加 43j、49a、44c、22c、22j 共 55/55；22l、49c、43u、33b、33c 共 74 通过、7 跳过（远端跳过的是 22l 的 V1–V7，V7 本机跑过）；截图三轮重拍，我用 Read 看过每张 PNG；impeccable 三个改动文件 `[]`。

处置：leader 的六项裁定全部做了（见「裁定与处置」）。保留两项：partner 用缩写徽章，互斥列表按面板过滤。

## 核对

- brief 引用的 `ModButtonTooltip.cs:21-64` 不包含描述赋值。`descriptionText.Text = mod.Description` 在 `osu.Game/Overlays/Mods/ModButtonTooltip.cs:68`，类声明在 `:15`。已按 :68 核对。
- 英文说明与官方 C# 原文逐字一致（例：`osu.Game.Rulesets.Osu/Mods/OsuModEasy.cs:12`）。单测按 (模式, acronym) 逐条核对。
- 互斥列表的官方来源是 `IncompatibleMods`。EZ 的列表：`ModEasy.cs:17` 列 HR、DA；osu、catch、mania 的 EZ 继承 `ModEasyWithExtraLives`，它在 `ModEasyWithExtraLives.cs:35` 把 `ModAccuracyChallenge`（即 AC）加进列表；taiko 的 EZ 直接继承 `ModEasy`（`TaikoModEasy.cs:10`），不列 AC。AC 一侧是 `ModAccuracyChallenge.cs:33`，它把 `ModEasyWithExtraLives` 列为互斥。之前写的「官方 EZ 不列 AC」是错的，已删去。
- 面板是官方 `AllMods` 的真子集。官方的互斥列表与当前 ruleset 的 `AllMods` 相交（`IncompatibilityDisplayingTooltip.cs:52-57`），面板外的搭档本段不列。逐模式算出的结果（`incompatibleModsOf`）：osu 下 HD、FL、RD、MU、SY 显示「与所有 mod 兼容」，而官方会列出面板外的搭档：HD（`OsuModHidden.cs:28`，Spin In、Depth、Freeze Frame 等）、FL（`OsuModFlashlight.cs:22`，Bloom、Blinds）、RD（`OsuModRandom.cs:28`，Target Practice）。taiko 下为空的是 HD、FL、MU、CS；catch 下是 HD、FL、MR、MU、SY；mania 下是 RD、DS、MR、CS、MU。这是有意的，见「裁定与处置」。
- 点击后停留与隐藏：官方 `TooltipContainer` 没有按下或抬起的处理，隐藏条件是 `ShallHideTooltip`（`osu.Framework/Graphics/Cursor/TooltipContainer.cs:355`：目标无效，或既没悬停也没拖拽）。我们的组件只监听 `pointerenter` / `pointerleave`，离开即隐藏，对应官方的 `!IsHovered`。没有实现 `IsDragged` 分支，我也没有核对 chip 是否可拖。
- 提示层设了 `pointer-events: none`（`.mt-tip`），不挡卡片的点击与悬停。
- 切换卡片时的延迟缩短：官方 `osu.Game/Graphics/Cursor/OsuTooltipContainer.cs:27` 把 AppearDelay 乘以 (1 − 当前提示的 alpha)，框架的 `TooltipContainer.cs:306` 又乘一次作为判定窗口。两处都已移植（`src/mods/modButtonTooltip.ts:57`、`:72`）。
- 颜色的官方出处：底色 `ModButtonTooltip.cs:32`（Background6）；描述 `:43`（Content1）；互斥标题 `IncompatibilityDisplayingTooltip.cs:35`（Content2）；互斥行上边距 `:34`；预设提示的底色 `ModPresetTooltip.cs:42`（Background6）。

## 做了什么

- 时序与位置：`src/mods/modButtonTooltip.ts`（纯函数，`AppearIntent`，`ModButtonTooltipState`）。
- 卡片组件：`src/screens/ModButtonTooltip.svelte`（模块级 `modButtonTooltipTarget` action，`$effect` 里的 rAF 循环直接写样式，`toBody` 挂到 body）。尺寸单位是 `s1`，由选歌页传入。
- 接线：`src/screens/SongSelect.svelte`（chip 去掉 `title`，挂 action，组件放在 `ss-mod-body` 内；`s1` 由 `screenUnits(viewportW, viewportH).s1` 派生）。
- 说明表：`src/mods/modDescriptions.ts`，覆盖面板里的全部 mod；`src/i18n/strings/modDescriptions.ts` 与 `src/i18n/locales/{zh,ja,ko}/modDescriptions.ts`（每种语言 59 个键）。英文用官方原文。
- 互斥列表：`src/mods/modIncompatible.ts`，来自互斥组，按模式取，只列面板上的 mod。
- i18n：`src/i18n/strings/mods.ts` 与三个 locale 文件各加 `incompatibleWith`、`compatibleWithAll`。
- 颜色：`--ov-background6`、`--ov-content1`、`--ov-content2`（`src/app.css` 已有）；`src/screens/ModPresetColumn.svelte` 的 `.mp-tip` 底色同样改为 `--ov-background6`。
- 设计令牌登记：`src/designTokenUsage.test.mts` 的 LOCAL_VARIABLES 条目改为 `--mt-s1`。
- 测试：`tests/308-mod-button-tooltip.spec.ts`（12 条）；`tests/22l-synesthesia.spec.ts` 的 V7 截图前移开指针。单测三个文件 20 条。
- 提交：`fe1f69bbf` 实现；`d3e5c8b0b` 卸载重置；`8deca8fec`、`fef47289f`、`e75c8db2d` e2e 的修正与补充；`49ccf411a` 时序上界按帧间隔放宽；`2126360db` 并入集成分支 `<pruned>`；`70220ebb9` 本轮代码（s1、颜色令牌、EZ↔AC 依据、22l 截图前移开指针、时序下界）。

## 先红

- 单测四组（说明、时序、互斥、卸载重置）都是先写测试、看到红，再写实现。卸载重置的红：`TypeError: state.reset is not a function`（unit.txt）。
- 变异（在 70220ebb9 的副本里改，工作树不动，mutants.txt）：
  - M1 去掉右缘夹取 → 「靠右边缘夹取（1024×768）」红，右缘 1062.41，期望 <= 0.5，实际差 43.41（期望右缘 1019 = 1024 − 5·s1）。
  - M3 删光 EZ 的四个说明键（osu、taiko、catch、mania）→ 单测四条全红。
  - M2 去掉卸载重置调用 → 键盘关面板用例仍绿（1 passed）。这是实际结果：Chromium 在浮层变 inert 时已经派发 pointerleave，旧状态在卸载前就淡完了。reset 的语义由单测证明，但那个单测测的是状态类本身，组件里少了这一行它不会红。目前没有测试直接钉住这一行，见「注意事项」。

## 三轮截图（我用 Read 看过 PNG）

重拍于 70220ebb9。三轮都是首次尝试通过，页内读数的 problems 为空。

- 第 1 轮，1920×1080，中文：EZ（说明与互斥行 HR AC DA）、MU（「与所有 mod 兼容」）、DT、角落的 SY 卡。
- 第 2 轮，1024×768，中文：靠右下角的 SY 卡夹取。右缘 1019.00 px，离右边 5.00 px，期望 5 px（5·s1，s1 = 1）。
- 第 3 轮，1920×1080，en-US，mania：1K 卡「Play with one key. / Incompatible with: 2K 3K 4K 5K 6K 7K 8K 9K 10K」；AC 角落卡「Fail if your accuracy drops too low! / Incompatible with: EZ NF PF CN」。两张都未被裁切。
- 读数（readings.txt）：说明文字对底色 17.79:1，互斥标题 13.32:1，partner 文字 18.08:1；底色 rgb(25, 23, 28)。
- 视觉上没有需要改的地方。边界的问题见「注意事项」。

## 验收

- 单测：20 条通过（unit.txt）。
- check：70220ebb9 上 `npm run check` exit 0（check.txt）：svelte-check 0 errors、0 warnings；test:unit 9736 通过、0 失败、1 跳过（既有的网络用例）；test:tools 9/9。
- e2e（308 spec）：远端 36/36（c-modtip308-8，@70220ebb9，×3）；远端 36/36 也在 e75c8db2d（-3）、49ccf411a（-5）、2126360db（-6）上。本机 12/12（@49ccf411a，软件渲染，只作功能参考）。
- 回归：远端 55/55（c-modtip308-9，@70220ebb9）：308 12、43j 24、49a 6、44c 6、22c 1、22j 6。
- 引用 mod-preset 与 22l 的 spec：远端 74 通过、0 失败、7 跳过（c-modtip308-10，@70220ebb9）：22l 的 E1–E4 通过，V1–V7 跳过；33b 9、33c 18、43u 41、49c 2。V7 另在本机跑过，1 passed。
- impeccable：三个改动的 svelte 文件 `[]`（有配置与 --no-config 两次），不加忽略项；对照样本命中 side-tab 与 gradient-text，说明规则在跑（impeccable.txt）。

## 裁定与处置

leader 的六项裁定（2026-11-23）及处置：

1. 偏移单位：改为 s1 = min(W/1024, H/768)，与 `screenUnits` 写在 `:root` 上的 `--s1` 同式。SongSelect 传 `s1`；308 的 `unitOf` 读 `--s1`。20 单位在 1920×1080 下是 28.1 px（20 × 1.40625），在 1024×768 下是 20 px。
2. 底色：用现有 `--ov-background6`，文字用 `--ov-content1`、`--ov-content2`；ModPresetColumn 的底色同样替换。没有新增令牌。
3. 错误说法：「官方 EZ 不列 AC」已从 `src/mods/modIncompatible.ts`、`modIncompatible.test.mts` 和本报告删去，改用 `ModEasyWithExtraLives.cs:35` 作依据（见「核对」）。
4. 面板子集：有意为之。HD、FL、RD 等在面板上显示「与所有 mod 兼容」，官方则会列出面板外的搭档。以后往面板加 mod，必须同步补互斥组（`src/mods/catalogue.ts` 的 `EXCLUSION_GROUPS`，以及 `src/mods/challengeCatalogue.ts` 的 `challengeExclusionGroupsForRuleset`）。
5. 22l V7：截图前加 `page.mouse.move(4, 4)`。
6. 时序下界：固定 210 ms 在 120 Hz 下会误红（审查时观测到最早 208.3 ms）。改为 220 − (22 + 2 × 最长帧间隔 + 5)，和上界同形，用本次实测的帧间隔算。
- 保留：partner 用缩写徽章（仓库里没有 ModIcon，卡片也画缩写）；互斥列表按面板过滤。

## 注意事项

- 时序对负载敏感。远端 4 次里 1 次超界：c-modtip308-4 的 308「停满 220 ms 才弹」读数 289.8 ms，旧上界 280 ms（remote.txt）。原因没有核实，我的猜测是共享 GPU 机的负载拉长了那次的帧，但没有量到帧间隔。49ccf411a 的提交信息把这个猜测写成了定论，那是猜测，以本报告为准；提交历史没有改写。
- 时序下界的取舍（70220ebb9 起）：下界约 176 ms（120 Hz，最长帧间隔约 8.3 ms）或约 160 ms（60 Hz，约 16.7 ms）。下界变松，早出现的判据变弱：一个在 180 ms 出现的实现，在 120 Hz 下会过（之前会红）。单测仍钉死精确的 220 ms；e2e 的上下界只作功能交叉检查，时序证据以远端读数为准。
- 远端的 22l V1–V7 跳过，原因是门禁不转发 `OW_22L_SHOTS`（见 remote.txt）。V7 只在本机跑过。
- 没有测试直接钉住 `ModButtonTooltip.svelte` 卸载时的 `hover.reset()` 调用（M2 的结果）。
- 翻转（上翻）只有单测，没有 e2e。票面写「夹取或翻转」，e2e 的夹取已满足。
- 触摸输入不显示提示；没有对照官方的触屏行为。
- partner 文字是 11·s1：1920×1080 下 15.47 px，1024×768 下 11 px，1024×768 下偏小（readings.txt）。
- 提示的底（rgb(25, 23, 28)）与面板的底很接近，边界主要靠圆角与颜色差分辨。这是官方 Background6 的结果。要不要加强边界（描边或别的令牌）另定，我没有擅自改。
- impeccable 只跑了静态规则，需要 DOM 的规则没有跑；结果是下界。
- 一次没有 spec 过滤的本机全量跑被我停掉，残留进程占着浏览器锁约 8 分钟。已结束那棵进程树；它的日志未完成，不计数。

## 受影响的 spec 面

- 点击后停留的机制：点击不挪动指针，所以点完一张卡后指针停在卡上，220 ms 后提示会出现在 body 上（`pointer-events: none`，不挡点击）。这与官方一致（见「核对」）。
- 会受影响的，是在这种状态下做截图或按文字定位的 spec：
  - 79 个非 helper 的 spec 引用 `mod-chip-` 测试 ID。其中 13 个有截图（`toHaveScreenshot`，以及普通的 `screenshot(`；后者未必是比对）：120-songselect-ux、121-ux-play-around、16b-loader-flow、18d-taiko-drumroll-entry、18e-taiko-drum-flash、22l-synesthesia、37b-background-video、43d-songselect-details、43m-songselect-keyboard-traversal、46a-a11y、46e-results-structure、48w-judgement-lighting、shell-toolbar-jukebox。
  - 判定条件：提示随面板卸载（测试「面板关闭时提示随卡片一起卸载」），所以只有 mods 浮层打开、指针停在卡上时拍的截图才可能被影响。这 13 个 spec 里哪些截图是在这种状态下拍的，没有逐个确认；全仓回归由 leader 跑。
  - 在这 79 个里没有 acronym 的文字或角色定位（`getByText('XX')`、`getByRole(…, name: 'XX')` 都没有命中）。但 partner 徽章 `span.mt-partner` 的文字就是 acronym（如 `HR`），以后写不带作用域的 acronym 定位会和它重复。
- ModPresetColumn 的提示（`.mp-tip`）底色改为 `--ov-background6`：引用 mod-preset 测试 ID 的 7 个 spec（22j、33b、33c、43j、43u、44c、49c）都在 70220ebb9 上跑过（22j、43j、44c 在 -9；33b、33c、43u、49c 在 -10）。22j 对这个提示断言的是可见与文字（`tests/22j-mod-presets.spec.ts` 283–285 行），没有断言颜色。
- 没有 spec 查询卡片的 `title`，也没有查询 `role=tooltip`（已 grep：`[title`、`getByTitle`、`toHaveAttribute('title'`、`role=tooltip`、`getByRole('tooltip'`）。唯一对卡片 title 的断言是 308 自己的「卡片没有 title」。
- 远端回归跑的是 43j、49a、44c、22c、22j，外加上面的 33b、33c、43u、49c、22l。全仓回归由 leader 跑。
- 并入的 310（`src/screens/menu/MenuTipDisplay.svelte`、`tests/117-main-menu-ux.spec.ts`、`tests/310-menu-tip-card.spec.ts` 等）与本段的文件没有重叠（并入前后都没有文件交集）。

## 旁支

- 远端门禁不转发 `OW_22L_SHOTS`，22l 的 V1–V7 在远端恒跳过。这是门禁的环境问题，不在本段；要在远端跑它们，需要改共享的门禁脚本。证据：门禁的远端运行只设了 `OW_ARTIFACT_DIR`。
- 时序的 e2e 只在失败时打印延迟与界，通过时没有读数，所以时序余量没有留痕。若要看余量，spec 需要在通过时也记下延迟。
- 49ccf411a 上曾有一次 npm 段错误（exit 139），原因没有查（check.txt）。
