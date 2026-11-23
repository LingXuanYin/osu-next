# c-modtip308：308（mod 卡悬停提示）

分支 `impl/c-modtip308`，起点是集成分支的 `9b17b2773`。交付前集成分支前进到 `4acdc89e2`（333 段的 13 个提交，默认关闭的帧统计叠层，38 个文件）；本段并入过两次：`<pruned>` 经合并提交 `2126360db`；`4acdc89e2` 是交付前头又前进后再并入的一次，合并提交 `15bf144c3` 是本段的代码交付点。`f351ff71d` 经 `fa1836288` 进入本分支，`fa1836288` 是默认的合并信息，没有 308 前缀。本报告所在的文档提交另起，它的 SHA 见交回 leader 的回报。证据在同名子目录 `c-modtip308/`（摘要与选出的截图；远端日志全文不入库）。

## 结论

交付：mod 卡悬停时显示官方式的提示。内容是 mod 描述，加一行互斥列表；没有互斥时显示「与所有 mod 兼容」（英文「Compatible with all mods」）。时序与位置照官方：220 ms 延迟、半径 20 单位的重置、200 ms 淡出；southeast 放置，右缘留 5 单位，靠右时夹取，下方放不下时上翻。尺寸与偏移以外层单位 s1 计（s1 = min(W/1024, H/768)，即 `screenUnits` 写在 `:root` 上的 `--s1`）。底色、描述、互斥标题分别用现有的 `--ov-background6`、`--ov-content1`、`--ov-content2`，由屏幕的 data-theme 代入（选歌页色相 176），没有新增令牌。卡片的原生 `title` 去掉（308 e2e 断言卡片没有 title）。

验收（15bf144c3）：
- check：退出码 0（check.txt）。svelte-check 0 错误、0 警告；test:unit 9766 条，9765 通过、0 失败，1 条既有的联网用例跳过；test:tools 9/9。
- 单测三个文件：20/20（unit.txt）。
- 远端 e2e：308 ×3 36/36（c-modtip308-14）；308 加 43j、49a、44c、22c、22j 共 55 条，全部通过（-15）；22l、49c、43u、33b、33c 共 81 条，74 通过、7 跳过，跳过的是 22l 的 V1–V7（远端门禁不转发 OW_22L_SHOTS）（-16）；44f 5 条全部通过（-17）。
- 本机：V7 在 15bf144c3 上 1 passed（OW_22L_SHOTS=1）；308 全份本机 12/12 在 49ccf411a 上（软件渲染，只作功能参考）。
- impeccable：三个改动的 svelte 文件 `[]`（有配置与 --no-config 各一次），没有加忽略项。
- 截图三轮（15bf144c3）：三轮首次尝试通过，三份页内读数的 problems 均为空。

处置：leader 的六项裁定全部做了（见「裁定与处置」）。核对中另外发现并修正了两处：挂到 body 的提示取到的是 :root 的色相（268），已改为选歌页的 176；淡出的下界也随时序下界一起改了（这一条没有在裁定里点名，见「裁定与处置」第 7 条）。保留两项：partner 用缩写徽章，互斥列表按面板过滤。

## 核对

- 官方描述赋值在 `osu.Game/Overlays/Mods/ModButtonTooltip.cs:68`（类声明在 :15）。英文说明与官方 C# 原文逐字一致（例：`osu.Game.Rulesets.Osu/Mods/OsuModEasy.cs:12`），单测按 (模式, acronym) 逐条核对。
- 互斥列表的官方来源是 `IncompatibleMods`。EZ 的列表：`osu.Game/Rulesets/Mods/ModEasy.cs:17` 列 HR、DA；osu、catch、mania 的 EZ 继承 `ModEasyWithExtraLives`，它在 `ModEasyWithExtraLives.cs:35` 把 `ModAccuracyChallenge`（即 AC）加进列表；taiko 的 EZ 直接继承 `ModEasy`（`osu.Game.Rulesets.Taiko/Mods/TaikoModEasy.cs:10`），不列 AC。AC 一侧是 `osu.Game/Rulesets/Mods/ModAccuracyChallenge.cs:33`，它把 `ModEasyWithExtraLives` 列为互斥。之前写的「官方 EZ 不列 AC」是错的，已删去。
- 面板是官方 `AllMods` 的真子集。官方的互斥列表与当前 ruleset 的 `AllMods` 相交（`IncompatibilityDisplayingTooltip.cs:52-57` 一带），面板外的搭档本段不列。逐模式算出的结果（`incompatibleModsOf`）：osu 下 HD、FL、RD、MU、SY 显示「与所有 mod 兼容」，而官方会列出面板外的搭档：HD（`OsuModHidden.cs:28`，Spin In、Depth 等）、FL（`OsuModFlashlight.cs:22`，Bloom、Blinds）、RD（`OsuModRandom.cs:28`，Target Practice）。taiko 下为空的是 HD、FL、MU、CS；catch 下是 HD、FL、MR、MU、SY；mania 下是 RD、DS、MR、CS、MU。这是有意的，见「裁定与处置」。
- 点击与隐藏：官方 `TooltipContainer` 与 `OsuTooltipContainer` 里没有按下、抬起或点击的处理（已 grep）。隐藏条件是 `ShallHideTooltip`（`osu.Framework/Graphics/Cursor/TooltipContainer.cs:355`）：目标无效，或既没悬停也没拖拽。我们的组件只监听 pointerenter / pointerleave，离开即隐藏，对应官方的「不再悬停」。没有实现「拖拽中也不隐藏」的分支，也没有核对 chip 是否可拖。
- 触摸：组件忽略 `pointerType === 'touch'` 的进入事件（`src/screens/ModButtonTooltip.svelte:14`），触摸输入不显示提示；没有对照官方的触屏行为。
- 提示层的样式里有 `pointer-events: none`（`src/screens/ModButtonTooltip.svelte:149`），不挡卡片的点击与悬停。
- 切换卡片时的延迟缩短：官方 `osu.Game/Graphics/Cursor/OsuTooltipContainer.cs:27` 把 AppearDelay 乘以 (1 − 当前提示的 alpha)，框架的 `TooltipContainer.cs:306` 又乘一次作为判定窗口。两处都已移植（`src/mods/modButtonTooltip.ts:57`、`:72`）。
- 颜色的官方出处：底色 `ModButtonTooltip.cs:32`（Background6）；描述 `:43`（Content1）；互斥标题 `IncompatibilityDisplayingTooltip.cs:35`（Content2）；互斥行上边距 `:34`；预设提示的底色 `ModPresetTooltip.cs:42`（Background6）。
- 挂到 body 的颜色来源（03c17ee82 修正）：`--ov-*` 的公式挂在 `:root, [data-theme]` 上，色相由元素自己的 `--ov-hue` 代入（`src/app.css`：`[data-theme='song-select'] { --ov-hue: 176 }`，`:root` 的兜底是 268）。提示挂到 body 后脱离了选歌页那个带 data-theme 的祖先，底色会落在 :root 的 268 上，面板本身是 176。70220ebb9 有这个问题；03c17ee82 修正：挂载时把最近的 data-theme 复制到提示自己身上。其它几个浮层（ContextMenu、Dropdown、ConfirmDialog、ModPresetPopover）当前不用 `--ov-*` 令牌，没有同类问题（已 grep）。
- 仓库里没有 ModIcon 组件；`src/scores/LeaderboardPanel.svelte:880` 的一条注释提到官方的 `ModIcon` 样式。partner 徽章因此用缩写，与卡片一致。

## 做了什么

- 时序与位置：`src/mods/modButtonTooltip.ts`（纯函数，`AppearIntent`，`ModButtonTooltipState`）。
- 卡片组件：`src/screens/ModButtonTooltip.svelte`（模块级 `modButtonTooltipTarget` action，`$effect` 里的 rAF 循环直接写样式，`toBody` 挂到 body 并复制屏幕的 data-theme）。尺寸单位是 `s1`，由选歌页传入。
- 接线：`src/screens/SongSelect.svelte`：chip 挂 action；`s1` 由 `screenUnits(viewportW, viewportH).s1` 派生（`SongSelect.svelte:862`），组件在 `:4972`。
- 说明表：`src/mods/modDescriptions.ts`，覆盖面板里的全部 mod；英文源在 `src/i18n/strings/modDescriptions.ts`，zh / ja / ko 在 `src/i18n/locales/{zh,ja,ko}/modDescriptions.ts`。英文用官方原文。
- 互斥列表：`src/mods/modIncompatible.ts`，来自互斥组，按模式取，只列面板上的 mod。
- i18n：`src/i18n/strings/mods.ts`（英文源，第 37–38 行）与 `src/i18n/locales/{ja,ko,zh}/mods.ts`（第 25–26 行）加 `mods.tooltip.incompatible_with`、`mods.tooltip.compatible_with_all`。
- 颜色：`--ov-background6`、`--ov-content1`、`--ov-content2`（`src/app.css` 已有）；`src/screens/ModPresetColumn.svelte` 的 `.mp-tip` 底色同样改为 `--ov-background6`，它的 `toBody` 同样复制 data-theme。
- 设计令牌登记：`src/designTokenUsage.test.mts` 的 LOCAL_VARIABLES 条目 `--mt-s1`。
- 测试：`tests/308-mod-button-tooltip.spec.ts`（12 条）；`tests/22l-synesthesia.spec.ts` 的 V7 截图前移开指针。单测三个文件 20 条。
- 提交（主题见 git log）：`fe1f69bbf` 实现；`d3e5c8b0b` 卸载时清模块级状态；`8deca8fec`、`fef47289f`、`e75c8db2d` e2e 的修正与补充；`49ccf411a` 时序上界按帧间隔放宽；`2126360db` 并入 `<pruned>`；`70220ebb9` s1、颜色令牌、EZ↔AC 依据、22l 截图前移开指针、时序下界；`03c17ee82` 挂到 body 时带上屏幕的 data-theme；`15bf144c3` 并入 `4acdc89e2`。

## 先红

- 单测四组（说明、时序、互斥、卸载重置）都是先写测试、看到红，再写实现。卸载重置的红：`TypeError: state.reset is not a function`（unit.txt）。
- 变异（15bf144c3 的副本，工作树不动，mutants.txt）：
  - M1 去掉右缘夹取 → 「靠右边缘夹取（1024×768）」红，右缘 1062.41，期望 <= 0.5，实际 43.41（期望右缘 1019 = 1024 − 5·s1）。
  - M3 删光 EZ 的四个说明键 → 单测四条全红。
  - M2 去掉卸载重置调用 → 「面板关闭时提示随卡片一起卸载，不留在 body 上」仍绿。这条 e2e 证明不了卸载时的 reset。我猜原因：浮层变 inert 时 Chromium 已派发 pointerleave，卸载前的旧状态已淡完（没有验证）。reset 的语义由单测证明，但单测测的是状态类本身，组件里少了这一行它不会红；目前没有测试直接钉住这一行的调用。

## 三轮截图

重拍于 15bf144c3。三轮各自首次尝试通过，三份页内读数的 problems 均为空。shots/ 里是 11 张选出的截图加 V7。

- 第 1 轮，1920×1080，中文：EZ（说明与互斥行 HR AC DA）、MU（「与所有 mod 兼容」）、DT（互斥行 HT DC NC WU WD AS）、角落的 SY 卡（「与所有 mod 兼容」）。
- 第 2 轮，1024×768，中文：靠右下角的 SY 卡夹取，完整在视口内。右缘 1019.00 px，离右边 5.00 px，期望 5 px（5·s1，s1 = 1）。
- 第 3 轮，1920×1080，en-US，mania：1K 卡「Play with one key. / Incompatible with: 2K 3K 4K 5K 6K 7K 8K 9K 10K」；AC 角落卡「Fail if your accuracy drops too low! / Incompatible with: EZ NF PF CN」。两张都未被裁切。
- 读数（readings.txt）：底色 rgb(23, 28, 28)（选歌页色相 176）；说明文字对底色 17.22:1，互斥标题 14.53:1，partner 文字 18.08:1。三份 readings JSON 与 03c17ee82 的逐字段相同。
- 字节：11 张里 7 张与 V7 与 03c17ee82 那一轮的字节不同（抓帧时刻或动画相位的差异，没有查明原因），这 8 张我逐张 Read 过，文字、位置、夹取与芯片点亮都对。其余 4 张（r1 的 corner-zoom、ez-zoom、mu-zoom，r2 的 corner-zoom）与 03c17ee82 那一轮逐字节相同，沿用那一轮逐张读过的结论。
- 视觉上没有需要改的地方。边界的问题见「注意事项」。
- 列上的提示（ModPresetColumn 的 `.mp-tip`，裁定 2 改了它的底色）不在三轮截图里，单独用探针测了一次（本机，22j 悬停「快速」后）：底色 rgb(23, 28, 28)，data-theme 是 song-select（自身与最近的祖先一致）。截图 shots/mp-tip-probe.png 逐张 Read 过：「一句描述」与 DT、HD 两行可读。探针是在工作树里临时改 22j 跑的，跑完用 git checkout 还原，没有入库。

## 受影响的 spec 面

- 提示挂在 body 上，指针停在卡上时它会出现在卡的右下方，`pointer-events: none` 不挡点击。
- 79 个非 helper 的 spec 引用 `mod-chip-` 测试 ID（已 grep）。其中 13 个有截图调用（`toHaveScreenshot`，或普通的 `screenshot(`，后者未必是比对）：120-songselect-ux、121-ux-play-around、16b-loader-flow、18d-taiko-drumroll-entry、18e-taiko-drum-flash、22l-synesthesia、37b-background-video、43d-songselect-details、43m-songselect-keyboard-traversal、46a-a11y、46e-results-structure、48w-judgement-lighting、shell-toolbar-jukebox。
- 提示随面板卸载。所以只有 mods 浮层打开、指针停在卡上时拍的截图才可能被影响。这 13 个里哪些截图是在这种状态下拍的，没有逐个确认；全仓回归由 leader 跑。
- 用 acronym 文字或无障碍名定位卡片的写法（`getByText('XX')`、`getByRole(…, name: 'XX')`，2–3 个大写字母）在 tests 里没有命中（已 grep）。partner 徽章的文字就是 acronym，以后写这样的定位会和它重复，要注意。
- 引用 mod-preset 测试 ID 的 spec 有 8 个：22j、33b、33c、43j、43u、44c、44f、49c，都在远端跑过（22j、43j、44c 在 -15；33b、33c、43u、49c 在 -16；44f 在 -17）。只有 22j 断言列上的提示（`mod-preset-tooltip`，283–285 行只断言可见与文字，没有断言颜色）。44f 点的是列上的「+」（`src/screens/ModPresetColumn.svelte:267`，`mod-preset-add`），属于列的相关 spec；我先前误写成只测弹层，已更正。
- 没有 spec 查询卡片的 `title`，也没有查询 `role=tooltip`（已 grep）。唯一对卡片 title 的断言是 308 自己的「卡片没有 title」（`tests/308-mod-button-tooltip.spec.ts:151`）。
- `data-theme`：全仓 tests 里没有对 `[data-theme]` 的无作用域查询（已 grep；只有 46c 按 settings、results 取值，不会命中提示）。提示挂到 body 后也带上了 data-theme="song-select"，`Dropdown.svelte`（:200、:430）已经用同样的做法把 data-theme 抄到 body 菜单上，是本仓库的先例。
- 远端回归跑的是 43j、49a、44c、22c、22j，外加 33b、33c、43u、49c、22l。全仓回归由 leader 跑。
- 并入的 310 与 333 和本段的文件没有重叠：本段自己的 13 个提交改的 43 个文件（不含并入的集成提交），与并入的 310（73 个文件）和 333（38 个文件）都没有交集。333 的 ticket 文件 `.scratch/rebuild/issues/333-frame-statistics-overlay.md` 经集成分支的历史进入本分支，它只被集成提交改过（`f351ff71d`），不是本段的改动。

## 裁定与处置

leader 的六项裁定（2026-11-23）及处置：

1. 偏移单位：改为 s1 = min(W/1024, H/768)，与 `screenUnits` 写在 `:root` 上的 `--s1` 同式。SongSelect 传 `s1`；308 的 `unitOf` 读 `--s1`。20 单位在 1920×1080 下是 28.125 px（20 × 1.40625），在 1024×768 下是 20 px。
2. 底色：用现有 `--ov-background6`，文字用 `--ov-content1`、`--ov-content2`；ModPresetColumn 的底色同样替换。没有新增令牌。颜色按屏幕的色相（176）代入，见「核对」。
3. 错误说法：「官方 EZ 不列 AC」已从 `src/mods/modIncompatible.ts`、`modIncompatible.test.mts` 和本报告删去，改用 `ModEasyWithExtraLives.cs:35` 作依据（见「核对」）。
4. 面板子集：有意为之。HD、FL、RD 等在面板上显示「与所有 mod 兼容」，官方则会列出面板外的搭档。以后往面板加 mod，必须同步补互斥组（`src/mods/catalogue.ts` 的 `EXCLUSION_GROUPS`，以及 `src/mods/challengeCatalogue.ts` 的 `challengeExclusionGroupsForRuleset`）。
5. 22l V7：截图前加 `page.mouse.move(4, 4)`。注意：(4,4) 落在工具栏「设置」按钮上，它的提示入画（见「注意事项」）。
6. 时序下界：固定 210 ms 在 120 Hz 下会误红（审查时观测到最早 208.3 ms）。改为 220 − (22 + 2 × 最长帧间隔 + 5)，和上界同形，用本次实测的帧间隔算。
7. 我自己的延伸（裁定里没有点名）：(a) 淡出的下界也改了，190 ms → 200 − (27 + 2 × 最长帧间隔)，与第 6 条同理。不同意的话改回固定 190 ms 即可，但 120 Hz 下的同类误红风险仍在。(b) 挂到 body 的提示取到的是 :root 的色相（268），不是选歌页的 176，已修正（03c17ee82）。
- 保留：partner 用缩写徽章（仓库里没有 ModIcon 组件，卡片也画缩写）；互斥列表按面板过滤。

## 注意事项

- 时序对负载敏感。远端 4 次里 1 次超界：c-modtip308-4 的 308「停满 220 ms 才弹」读数 289.8 ms，旧上界 280 ms（remote.txt）。原因没有核实，我的猜测是同一台机器上别的槽位在占用 GPU，没有量到那次的帧间隔。49ccf411a 的提交信息把这个猜测写成了定论，那是猜测，以本报告为准；提交历史没有改写。
- 时序下界的取舍（70220ebb9 起）：按 120 Hz 的帧间隔 8.3 ms 算，appear 下界约 176 ms，fade 下界约 156 ms；按 60 Hz 的 16.7 ms 算，分别约 160 ms 与 140 ms。下界变松，早出现的判据变弱：一个在 180 ms 出现的实现，在 120 Hz 下会过（之前会红）。单测仍钉死精确的 220 ms 与 200 ms；e2e 的上下界只作功能交叉检查，时序证据以远端读数为准。
- 本段的远端时序结果是 -14、-15、-16（15bf144c3）；70220ebb9 与 03c17ee82 的结果已被取代，只留作记录。
- 22l 的 V7 截图：(4,4) 落在工具栏「设置」按钮上，它的提示（「调整 suwebo 的各项行为 CTRL-O」）入画并盖住 Mods 标题（shots/22l-v7-mods-panel-osu.png）。mod 卡的提示没有出现。这是 leader 指定的坐标，没有改。候选 (1000, 420) 已在本机用探针验证：截图里没有提示，Mods 标题干净，SY 芯片仍点亮（shots/22l-v7-candidate-1000x420.png）；但那一点落在一个 BUTTON 上（最近的 data-testid 是 song-select 的根），不是空白区，只是没有提示。建议 `page.mouse.move(1000, 420)`，是否改由 leader 定。
- 没有测试直接钉住 `ModButtonTooltip.svelte` 卸载时的 `hover.reset()` 调用（M2 的结果）。
- 翻转（上翻）只有单测（`src/mods/modButtonTooltip.test.mts`「位置：靠下边缘时翻到光标上方」），没有 e2e。票面（`.scratch/rebuild/issues/308-mod-button-tooltip.md` 第 30 行）写的是「靠右下边缘时夹取或翻转」，e2e 只覆盖了夹取。
- 提示的底（rgb(23, 28, 28)）与面板的底很接近，边界主要靠圆角与颜色差分辨。这是官方 Background6 在选歌页色相下的结果。要不要加强边界（描边或别的令牌）另定，我没有擅自改。
- partner 文字是 11·s1：1920×1080 下 15.47 px，1024×768 下 11 px，1024×768 下偏小（readings.txt）。
- impeccable 只跑了静态规则，需要 DOM 的规则没有跑；结果是下界。

## 旁支

- 远端门禁不转发 `OW_22L_SHOTS`，22l 的 V1–V7 在远端恒跳过。这是门禁的环境问题，不在本段；要在远端跑它们，需要改共享的门禁脚本。
- 时序的 e2e 只在失败时打印延迟、界与最长帧间隔，通过时没有读数，所以时序余量没有留痕。若要看余量，spec 需要在通过时也记下延迟。
- npm run check 的段错误出现过两次：check-5（早先的提交）与 837fd1bab 的第一次运行。两次都是 npm 顶层进程 exit 139。check-5 的日志停在全量悬空检查打印「总数 0」之后（tsc 与 test:unit 的输出之前）；837fd1bab 的那次停在夹具步骤之后、全量检查输出之前。原因没有查。837fd1bab 的那次运行覆盖了 TEMP/TMP，重跑时没有覆盖，两次重跑都退出 0（check.txt）。TEMP 覆盖是否与崩溃有关没有测：同一覆盖下 15bf144c3 的 check 曾经通过。
