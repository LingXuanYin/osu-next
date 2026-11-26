# c-skin2：48g → 48x 报告

分支 `impl/c-skin2`，基于集成分支 `856dc9f3`。交付前并入集成分支七次，都自动合并、无冲突。第三到第七次（`25179fd4`、`aec4c564`、`f53afeee`、`82e7a117`、`<pruned>`；最后一个改代码的合并提交是 `a02f62be`，最终合并提交 `<pruned>` 只带 `.scratch/`）见「合并与门禁终态」，前两次如下：
- `3fc89b98`，合并提交 `1248dde9`：两边都改过的只有 `src/settings/SettingsScreen.svelte`。
- `2afe7a2f`（含 47e），合并提交 `5b24745b`：两边都改过的是 `SettingsScreen.svelte`、`tests/39e-skin-number-fonts.spec.ts`、`tests/helpers/catch19f-page.ts`。合并后核过 48g 的两条 39e 用例与 `comboIndexWithOffsets` 读数都在；39e 的导入改走了 47e 的 `importSkinFileInSettings`。

逐票提交，提交信息以票号开头，没有署名行。证据在同名子目录 `c-skin2/`。

| 票 | 提交 | 结果 |
| --- | --- | --- |
| 48g | `abf48f95` | 做完 |
| 48x | `b573fe9d`、`<pruned>`（helper 注释） | 做完 |

## 48g：连击色按皮肤层取不同的序号（提交 `abf48f95`）

**核对**：brief 与代码、官方都相符。
- 本仓：`OsuRuleset.ts` 的物件 `comboIndex` 取的是 `ComboIndexWithOffsets`；catch `convert.ts` 的 `comboColourIndex` 取 `comboIndexWithOffsets`；`ComposedSkin.getComboColour(index)` 拿同一个序号依次问谱面层、玩家层、内置层。
- 官方（pinned-b11b274d）：`IHasComboInformation.cs:70` 用 `ComboIndex`；`LegacyBeatmapSkin.cs:89-90` 只在谱面层换成 `ComboIndexWithOffsets`；catch `PalpableCatchHitObject.cs:51` 用 `IndexInBeatmap + 1`，嵌套物件与父物件同号（`CatchBeatmapProcessor.cs:49-53`）；香蕉自己定色（`Banana.cs:34`）；catch 连击数取刚接到的物件的 `AccentColour`（`CatchComboDisplay.cs:63`）。
- brief 列的消费点之外，osu 还有三处要一起改：判定光效 `osuJudgementLightingView.ts`、`osuJudgementLayer.ts`、强调色取色 `osuAccent.ts`。它们与渲染器共用同一个取色函数，不改就会出现光效与圈不同色。这三处都在 `src/modes/osu/`。

**做法**：
- `SkinSource.getComboColour(colourIndex, comboIndexWithOffsets = colourIndex)`。`ComposedSkin` 问谱面层用第二个参数，问玩家层与内置层用第一个；问询顺序、归一化、强调色覆盖都不变。只传一个参数的调用方（`Gameplay.svelte` 的 `__owComboColourAt` 测试钩子）行为不变。
- osu：圈、滑条、转盘的状态同时带 `comboIndex`（ComboIndex）与 `comboIndexWithOffsets`。渲染器、判定光效、强调色都改为把两种序号一起传给皮肤。
- catch：字段 `comboColourIndex` 改名为 `comboIndexWithOffsets`（值不变），只给谱面层与「连击组最后一个」的判定用；玩家层与内置层用 `indexInBeatmap + 1`。连击数的颜色、打击光效、盘上物件、hyperdash 染色都走同一个 `comboColourTint` / `texturedKindColour`。`LastInCombo` 仍按 `comboIndexWithOffsets` 分组，结果不变（单测逐个核对）。

**先红**（修之前跑，证据 `48g-red-1.txt` 至 `48g-red-3.txt`、`48g-red-e2e-remote.txt`）：
- `ComposedSkin.test.mts`：两种序号的单测。内置层、玩家层用第一个序号；谱面层用第二个；「谱面颜色」关、或谱面层无色时退回第一个；只传一个参数时两者相同。
- `OsuPlayfieldRenderer.comboColour.test.mts`（新）：brief 写的三个圈（新连击带偏移 3、普通、新连击带偏移 2）。内置色板下取色序号是 ComboIndex 1、1、2；谱面颜色开且谱面带色时是 ComboIndexWithOffsets 4、4、7；谱面颜色关时退回内置。
- `CatchPlayfieldRenderer.comboColour.test.mts`（新）：内置色板下第 k 个顶层物件及其嵌套物件取第 k + 1 号色，果汁流整条同色；谱面带色时取 ComboIndexWithOffsets；`LastInCombo` 只在果汁流尾果为真。
- `OsuRuleset.comboInformation.test.mts`：ppy 测试向量 1、2、3、4、8、9 落在 `comboIndexWithOffsets` 上，并新增 `comboIndex` = 1..6 的断言。
- 端到端：`39e-skin-number-fonts.spec.ts` 新增 `:613` 与 `:628` 两条，在临时分支 `tmp/c-skin2-48g-red`（src 停在 `856dc9f3`，只带新用例）上远端 2/2 红。
  - `:613`：同一连击组三个相邻果实依次是内置色表第 0、1、2 色，改前三个同色。
  - `:628`：导入 `.osk` 后，连击数爆开副本的颜色等于刚接到的第三个果实的颜色，且与第一个果实不同。改前报「第一个与第三个果实不同色」，读到同一个色值 51712。

**改后**：
- 单测全绿。存量单测里按旧规则写死序号的用例改到新规则，注释写了出处：`OsuRuleset.comboInformation`、catch 的 `comboCounter`、`synesthesia`、`hitLighting`、`plateStack`、`catchMirror`、`convert`、`convert.comboInformation`、`CatchPlayfieldRenderer`。
- 端到端读数助手同步改到新规则：`tests/helpers/catch19f-page.ts`、`catch19f-argon.ts`，`tests/19f-argon-pieces.spec.ts` 里香蕉的序号。
- `npm run check`：提交前 9305/9305。

**视觉三轮**（本机 `--gpu`，RTX 4060；截图与读数在 `c-skin2/48g-shots/`，每轮都看过 PNG）：
- catch 内置外观：同一连击组六个果实依次是红、橙、黄绿、绿、青、蓝，相邻两两不同；果汁流整条一个紫色（读数 `935bed`）；下一个顶层果实换成粉色。改前同一连击组同色。
- osu 谱面带 `ComboOffset`、`[Colours]` 四色红 / 绿 / 蓝 / 黄：
  - 谱面颜色开：红、红、黄、黄、红、蓝，对应 ComboIndexWithOffsets 4、4、7、7、8、10。
  - 谱面颜色关：内置色表第 0、0、1、1、2、3 色，对应 ComboIndex 1、1、2、2、3、4，不再跟着谱面偏移跳号。
- 第一轮的「谱面颜色开」截到了库里先导入的 catch 谱面（截图脚本开的是选歌页列表里的第一份谱面）。第二轮起改为每个场景一个新的浏览器上下文，二、三轮这张图都正确。
- impeccable：48g 没有改 `.svelte` / CSS，不适用。

**回归**（远端，提交 `abf48f95`，16 个 spec，证据 `48g-regression-remote.txt`）：114 passed、11 skipped、3 failed。三条失败都与本票无关：
- `39e-skin-number-fonts.spec.ts:513`：即原 `:508`，本票在文件头加了 import，行号下移 5。是已知红，判断见下一节。
- `19f-hit-state.spec.ts:213` 与 `:359`：在集成分支 `856dc9f3` 上同样远端 ×3 全红，读数逐位一致：`:213` 是 J+40 质心差 5.50 px，上限 1；`:359` 是 30 s 超时。证据 `48g-19f-hit-state-x3-remote.txt`、`48g-19f-hit-state-x3-baseline-7b127673-remote.txt`。见范围外发现。

### `39e-skin-number-fonts.spec.ts:508`（现 `:513`）：不是 48g 的问题，留给 82

这条量的是 catch 接盘区连击数随 HUD 淡入淡出的时长，与连击色无关。48g 不碰 HUD 显隐与时钟，改前改后读数同一量级。

**原因在用例的量法**（`tests/39e-skin-number-fonts.spec.ts:546-555`）：
- 用例把 alpha ≥ 0.999 当成「到 1」（`:551`），量出的时长期望是 300 ms，容差 2 × 帧间隔中位数 + 20（`:555`）。
- 300 ms OutQuint 的 alpha = 1 − (1 − t)^5，在 t = 0.749，也就是 224.6 ms 时就到 0.999。产品照规格淡入，这个量法读出的就是约 225 ms 加最多一帧，而不是 300 ms。
- 远端帧间隔 16.6 ms，容差 53 ms，接受范围 [247, 353]，所以必红。本段终跑读到 228.4 ms，帧间隔中位数 16.6 ms，alpha 0.000 0.486 0.589 0.711 0.800 … 0.998 1.000，逐帧与 OutQuint 吻合（`final-regression-d2f60ce0-remote.txt`）。之前多次远端读数偏差 68–72 ms，即 228–232 ms，包括 c-skin1 的三次，都是这个原因。
- 本机 `--gpu` 帧间隔约 31 ms，容差 82 ms，接受范围 [218, 382]，所以本机能过。
- 偶尔更大的偏差（100–190 ms）是远端负载下进间奏那一刻的长帧，叠在上面。例如我早先一次的四个采样点跨 493 ms：0.000 → 0.479 → 0.600 → 1.000。

**给 82 的改法**：期望值改成 OutQuint 到 0.999 的时刻 224.6 ms（淡出同理），或者按每个样本的曲目时间（样本第 4 列已记）逐点对 `OutQuint(t / 300)`，不用墙钟时长。官方连击数走游戏时钟（`CatcherArea.cs:59`，48g 分诊已核），按曲目时间量才对得上产品的时钟。

## 48x：用户皮肤显示为「名字 (作者)」（提交 `b573fe9d`）

**核对**：brief 与代码、官方相符。
- 本仓：`skinLibrary.ts` 的 `listSkins` 用 `u.name`；`skinDisplayString`（官方 `SkinInfo.ToString` 的移植）是私有函数，只给导入判重用；`currentSkin.ts` 的 `getSkinDisplayName` 只返回名字（屏显提示 `App.svelte:613` 用它）；导入完成通知 `importFlow.ts` 用 `first.name`；作者已存在索引里。
- 官方：`SkinInfo.cs:87-91`；下拉 `SkinSection.cs:134` 用 `item.ToString()`；屏显 `OsuGameBase.cs:439` 的 `LookupSkinName` 用 `ToString()`，经 `OsuConfigManager.cs:292-306` 显示；完成通知 `RealmArchiveModelImporter.cs:179` 用 `GetDisplayString()`；删除确认 `SkinSection.cs:247` 只用 `Name`；改名框初值 `:306` 用 `Name`；排序 `:97` 与 `SkinManager.cs:162` 按 `Name`；无作者时 `Unknown`（`SkinImporter.cs:47`）。
- 与工单的出入：设置页下拉不在 `App.svelte`，在 `src/settings/SettingsScreen.svelte:442`。brief 要求改下拉，我改了这一行，范围之外只动了这一行。屏显提示走 `App.svelte:613` 的 `getSkinDisplayName`，`App.svelte` 本身不用改。

**做法**：
- `skinLibrary.ts`：导出 `skinDisplayString`；`SkinEntry` 加 `displayName`（内置与「随机」等于 `name`，同样用 getter 跟语言切换）；`UserSkinRef` 带 `creator`；排序仍按名字。
- `currentSkin.ts`：
  - `getSkinList` 传入作者。
  - `getSkinDisplayName` 对用户皮肤返回显示名；库里没有的 id 仍是 `Unknown`；内置仍是文案表里的名字。
- `importFlow.ts`：端口类型加 `displayName`，只有「只导入一套」的完成文案改用它。「k of N」与多套文案连同其中「点击使用「…」」的名字都不变，这是按 brief「导入多套时文案不变」的字面执行。
- `SettingsScreen.svelte`：下拉的 label 读 `displayName`；删除确认与改名框仍读 `name`。
- 迁移那一次屏显提示：brief 划为范围外，没动。

**先红**：
- 单测（证据 `48x-red-1.txt` 至 `48x-red-3.txt`）：
  - `skinLibrary.test.mts`：作者 `Abe` / `Zed` / `Foo` 的三套 `Bar` 与作者为空的 `Baz`。显示名应为 `Bar (Zed)`、`Bar (Abe)`、`Bar (Foo)`、`Baz`，顺序按名字、并列按 id。用例刻意让「按显示名排」与「按名字排」得到不同顺序；内置与随机的显示名不变。改前 `displayName` 为 undefined。
  - `currentSkin.library.test.mts`：
    - 导入 `Bar` / `Foo`：列表项与 `getSkinDisplayName` 是 `Bar (Foo)`；导入结果 `name` = `Bar`、`displayName` = `Bar (Foo)`。
    - 没有作者的包是 `Aaa (Unknown)`。
    - 复用时显示名取库里那一条。
    - 改名后是 `Zed (Foo)`。
    - 原「提示条用的名字」用例改成 `Alpha (x)`。
  - `importFlow.test.mts`：假端口返回 `name` 与不同的 `displayName`。只导入一套的通知应含 `Solo (tester)`，改前是 `Solo`；多套与「k of N」的既有用例逐字不变。
- 端到端：临时分支 `tmp/c-skin2-48x-red`，src 停在 48g，只带用例改动。远端 5/5 红，证据 `48x-red-e2e-remote.txt`：
  - `39l:150`（T1）与 `:275`（T2）：期望下拉是 `alpha 39l (tester-a)`，实际是 `alpha 39l`。
  - `34c:446`（E9）：只导入一套的通知没有 `34c Alpha (34c-tester)`。
  - `05b`：期望 `menu-bg (Unknown)`。
  - `39c-skin-manage:134`：期望 `… [fixture-39c-manage] (39c-manage)`。

**改后**：
- 单测全绿；`npm run check` 9307/9307，证据 `48x-check-tail.txt`。
- 端到端用例的改动：
  - `39l` 的 T1、T2、T3：下拉条目、下拉选择、屏显提示都改成显示名；T1 新增删除确认正文逐字等于 `「Aardvark 39l」将被删除，删除后回到默认皮肤。`（只有名字）。`__owSkinProbe` 的 `list` / `appliedName` 与改名框初值仍是名字，并有断言。
  - `34c`：下拉条目与只导入一套时的完成通知改成显示名；多套与「k of N」的通知文字不变。
  - `05b`：`menu-bg (Unknown)`（没有 skin.ini）。
  - `tests/helpers/skin39c-manage.ts` 的 `MANAGE_FIXTURE_SKIN_NAME`。
- impeccable `detect --json src/settings/SettingsScreen.svelte`：`[]`，零发现（`48x-impeccable.txt`）。改动只是一行脚本，没有标记 / CSS / 版式改动。
- leader 提醒的 `tests/helpers/toast38b.ts:139`（按 `「名字」` 等通知卡）：48x 没改，仍写名字（`SettingsScreen.svelte` 用 `result.name`），所以这一处不用改，只在 helper 注释里写明（提交 `<pruned>`）。用到它的 `38b-toast-parity`、`49u-notification-card-layout` 列入终跑回归。47e 的 `tests/helpers/skinImport.ts` 不按名字等，不受影响；`47e-skin-import-done-signal` 也列入终跑。

**视觉三轮**：本机 `--gpu`，截图与读数在 `c-skin2/48x-shots/`，每轮都看过 PNG。走真实入口：窗口拖入 `.osk`（CDP 拖放）、设置页下拉、皮肤键 `Ctrl+Shift+T`、删除确认框。
- 第一轮 `x1`（zh）：
  - 只拖入一套：完成通知「已导入皮肤「Bar 48x (Foo)」，点击使用」。
  - 再拖两套：多套通知「已导入 2 个皮肤，点击使用「Alpha 48x」」，文案未变。
  - 下拉条目：内置默认外观 / 随机皮肤 / Alpha 48x (tester-a) / Bar 48x (Foo) / No Ini 48x (Unknown)。按名字排序；没有 skin.ini 的是 `Unknown`。
  - 删除确认：「「Alpha 48x」将被删除…」，只有名字。
  - 屏显提示：「皮肤 / Bar 48x (Foo)」「皮肤 / No Ini 48x (Unknown)」。
- 第二轮 `x2`：加长名字与长作者的探针（`Extremely Long Skin Name For The 48x Layout Probe (an-author-with-a-rather-long-handle)`）。
  - 完成通知卡换成 5 行，不溢出。
  - 屏显提示随文字变宽到 1142 px（视口 1280）。官方 `Toast.cs:43` 同样是 `AutoSizeAxes = Axes.X`、只有最小宽度、不截断，与官方一致。
  - 下拉触发器与条目按既有的省略号截断（宽约 219 px），长名字时作者后缀被截掉。这是共用 Dropdown 组件的既有行为，48x 不改。
  - 结论：不需要改动。
- 第三轮 `x3`（en，同一套流程）：
  - 单套完成通知 `Imported skin "Bar 48x (Foo)", click to use`；多套 `Imported 2 skins, click to use "Alpha 48x"`，文案未变。
  - 下拉 `Built-in default / Random skin / Alpha 48x (tester-a) / Bar 48x (Foo) / No Ini 48x (Unknown)`。`Unknown` 是官方字面（`SkinImporter.cs:47`），不随语言翻译。
  - 删除确认 `"Alpha 48x" will be deleted…`；屏显提示 `SKIN / Alpha 48x (tester-a)`。
  - 与 zh 一致，不需要改动。

## 合并与门禁终态

**终态：合并提交 `a02f62be`（集成分支 `82e7a117`）**
- `npm run check`：9408/9408，`check exit=0`，末尾 20 行见 `final-check-tail.txt`。
- 最后一次并入的 `82e7a117`（c-mania2 的 77 / 47j / 79）只改 mania：`src/modes/mania/`、四份 mania spec、`tests/helpers/input25e.ts`。它与 48g / 48x 改过的 40 个文件没有交集，本段 24 个 spec 也都不引 `input25e`，所以远端终跑没有重跑，以下一条 `67ef9a6e` 的读数为准。
- `67ef9a6e`（集成分支 `f53afeee`）上 `npm run check` 9383/9383。同一份 24 个 spec 远端终跑（`final-regression-3812bf8d-remote.txt`）：**183 passed、11 skipped、2 failed**。
  - `39e:513`：同上文的量法原因，交 82。这次读到 233.1 ms。
  - `39c-skin-manage:270`（R1 (b)）：第二次采样读到 [11,10,12]，期望纯默认像素 [47,18,13]。这条同一提交单跑 ×10 是 10/10，集成分支 `f53afeee` ×10 也是 10/10（`39c-skin-manage-270-x10-head-3812bf8d-remote.txt`、`39c-skin-manage-270-x10-base-3446bcaf-remote.txt`），之前五次终跑也都绿，所以判为一次性的红。48x 对这份 spec 只改了皮肤名常量；50h 的视差只作用在背景（`GameplayScene.ts` 注释与 `Backdrop.ts`），不移动命中圈。
- 50h 视差的影响：本段改过的用例都不读主菜单版式、不按坐标点主菜单按钮、不读背景像素。39e 的 48g 两条读 `__owCatchObjects` 探针的 tint；05b-skin-menu-background 比对计算样式 `backgroundImage`；39l、34c、39c-skin-manage 的 48x 改动是 DOM 文字断言。所以没有加 `parallaxOffAtBoot`。

**四次追加并入**
- `25179fd4`（c-play3 的 57 / 70 / 66 / 72、c-shell 的 68），合并提交 `4ba3bbb5`。自动合并了三个文件：`src/modes/osu/OsuPlayfieldRenderer.ts`、`src/modes/osu/OsuRuleset.ts`（对方改光标与输入，48g 改取色序号）、`tests/34c-drag-drop-import.spec.ts`（对方挪夹具到开场之后，48x 改显示名）。合并后核过 34c 的显示名断言都在。`npm run check` 9354/9354。24 个 spec 远端（`final-regression-3121b1ba-remote.txt`）184 passed、11 skipped、1 failed，只红 `39e:513`，读到 232.5 ms，alpha 序列以 0.999 结束。
- `aec4c564`（c-ss3 选歌页），合并提交 `04c9625f`：没有两边都改的文件。`npm run check` 9365/9365。远端终跑刚起跑就收到 `f53afeee` 的通知，停掉了。
- `f53afeee`（c-menu2 的 50h 菜单视差），合并提交 `67ef9a6e`：两边都改的只有 `src/settings/SettingsScreen.svelte`，自动合并。皮肤下拉 label 读 `displayName` 那一行仍在（现 `:449`）。
- `82e7a117`（c-mania2），合并提交 `a02f62be`：没有两边都改的文件。`npm run check` 9408/9408。
- `<pruned>`，合并提交 `<pruned>`：只有 `.scratch/` 下的报告与证据（168 个文件），`src/`、`tests/`、`tools/` 与配置相对 `a02f62be` 逐字节相同，所以 check 读数沿用 `a02f62be` 的 9408/9408。
- 前一次交付候选 `<pruned>`（并入 `2afe7a2f` 后）：`npm run check` 9335/9335；此前 48x 提交时 9307/9307，并入 `3fc89b98` 后 9327/9327。
- `<pruned>` 上远端，24 个 spec（证据 `final-regression-d2f60ce0-remote.txt`）：**184 passed、11 skipped、1 failed**。
  - 唯一的红是 `39e:513`，见上文 48g 一节的分析，交 82。11 skipped 是它之后同文件串行跳过的用例。
  - 48x 受影响的 `39l`、`34c`、`05b`、`39c-skin-manage`、`38b-toast-parity`、`49u-notification-card-layout`、`47e-skin-import-done-signal`，与 48g 受影响的 catch / osu 系列全部通过。
  - 清单没有 `19f-hit-state`：它在集成分支上本来就红，见范围外发现 1。
- 并入 `3fc89b98` 后（`1248dde9`）同样的 21 个 spec 也跑过一次：167 passed、11 skipped、1 failed，同一条 `39e:513`（`final-regression-14bfbfcd-remote.txt`）。
- 临时先红分支 `tmp/c-skin2-48g-red`、`tmp/c-skin2-48x-red` 已删。证据目录 `git ls-files -o -i --exclude-standard` 为空。

## 本机 e2e

本机浏览器锁排队常在 8–10 个会话，本机只用于截图（48g 三轮、48x 三轮）。用例的先红、改后、回归都跑在远端（Linux + RTX 4090 D，`PASS-NVIDIA-WEBGL`）。本机复跑本段 spec 的命令：`node tools/local/e2e.mjs c-skin2 42821 --gpu tests/<spec>`。

## 范围外发现（不新开票文件，交 leader 开票）

1. `tests/19f-hit-state.spec.ts:213`（漏接 J+40 时质心与模型差 5.5 px，上限 1）与 `:359`（30 s 超时，`page.evaluate` / 等 `paused` 属性）在集成分支 `856dc9f3` 上远端 ×3 全红，读数与 48g 提交上逐位一致。所以不是 48g 引入的，是这两条在当前集成分支上的常红。
   - 证据：`<repo>/<gate-dir>/c-skin2-48g-hs-base-1.log`。
   - `:213` 的注释（`:274-275`）记过 19h-b 把接盘线下移 36 px 之后 J+60 圆盘出舞台底的情形；J+40 的圆盘下缘也可能已贴近舞台底被裁。我没有核这一点。
2. `src/screens/Gameplay.svelte:2336`（`a02f62be` 上的行号；钩子本身在 `:2338`）：`__owComboColourAt` 钩子的注释引用渲染器的旧调用 `getComboColour(c.comboIndex)`。48g 之后渲染器经 `accentOf` 传两种序号。钩子本身收的是用例给的序号，以一个参数调用，三层都用它，行为与改前相同（32d E3 远端终跑通过），只有注释过时。该文件归 c-play3，留给它顺手改注释。官方依据 `IHasComboInformation.cs:70`、`LegacyBeatmapSkin.cs:89-90`。
3. 48x 的多套导入完成通知里，「点击使用「…」」写的是名字，而只导入一套时写显示名。这是照 brief「多套时文案不变」做的；官方多套时不写名字（`RealmArchiveModelImporter.cs:177`），所以这一处是本仓自有的文案。要不要也改成显示名，由 leader 定。
4. 设置页皮肤下拉（共用 Dropdown 组件）对长条目只做省略号截断，条目没有 `title`。48x 之后显示名带作者，长名字时作者后缀会被截掉，读不到完整显示名（`48x-shots/x2-10-long-dropdown-open.png`）。低优先级；官方下拉条目是否截断、有没有悬停提示，我没有核。
