# c-ruleset301 段报告：全局模式选择器（票 301）

分支 `impl/c-ruleset301`。第二轮清单（六项）之后的代码提交是 `ab33af6ec`，文中的「HEAD」都指它。此后的提交只含报告与证据（目录 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/`），不改代码；当前的 HEAD 见返回结果。未推送，未改票状态，未建票文件，未派 agent。历史改写后的 SHA 对照见「SHA 映射」。

## 结论

- 第二轮六项已处置（见「第二轮清单处置」）：私有路径改写完成，`b475ff159..HEAD` 的补丁与提交信息命中 0 处；线改为纯白 `#fff`；`presentImportedSet` 看全部新集合，并补了先红用例；三个单测文件改为命名导入（这三个文件在 `src/` 下，见「待你定」5）；check 那句已删，只引用有日志的两次 check；Tab 注记写入「与官方的偏离」。
- 第一轮的四项待定：(1) 三条先红 e2e 已补，基线上红、HEAD 上绿，基线红与 HEAD 绿各跑 ×3（另加批导入一条）；(2) impeccable 元素规则在远端服务的构建上跑过一次，结果 `[]`，但只扫了入口页，选歌页与模式选择器没有覆盖；(3) 169 的超阈按裁定接受，如实写（「282 与 169 的数字」）；(4) Ctrl+数字在真 Chrome 里未真机验证。
- 远端（HEAD `ab33af6ec`）：301 spec 的 17 条用例全部 ×3 通过（27/27 与 24/24）。回归组（35b、38h、22m、43j、46a）在 `65b2c4c77` 上 ×3 全绿；`ab33af6ec` 是 `65b2c4c77` 的子提交，只改了 301 spec 的 6 行，`src/` 两者相同，所以回归结果对 HEAD 同样成立。与第 2、3 项相关的 `43o-songselect` 与 `250` 在 `ab33af6ec` 上 ×3 通过（57/57）。
- check：`ab33af6ec` 与 `65b2c4c77` 的退出码都是 0。
- 需要你定的：(a) 同模式批导入的落点，我做的读法和字面有出入（「待你定」1）；(b) 模式按钮 Tab 聚焦与官方不同的取舍（「待你定」2）；(c) Ctrl+数字的真机验证由所有者做（「待你定」3）；(d) impeccable 要不要补选歌页（「待你定」4）；(e) 第二轮第 4 项动了 `src/` 下的测试文件（「待你定」5）。

## 第二轮清单处置

| 项 | 处置 | 证据 |
| --- | --- | --- |
| 1 私有路径 | 在 merge-base `b475ff159` 之上改写（`git filter-branch --index-filter`，只替换证据文件里的路径；非证据文件没有变化，映射表里 `outside-evidence-changes=0` 即此意）。改写后 `git log -p b475ff159..HEAD` 的补丁与提交信息里，查远端根路径、盘符路径、本地文件 URL（file 协议）三类，命中 0 处。`<pruned>`（票面）在 `b475ff159` 之前、不在改写范围，单独查过，0 处。今后新加的日志先脱敏再提交：本次提交的 `r2/` 证据已自查。 | `c-ruleset301/r2/sha-map.txt`；「检查」 |
| 2 线白色 | `07d5ea80e`：`.ruleset-line` 背景由 `var(--text-primary)` 改为 `#fff`（`Toolbar.svelte:807`），diff 只有这一行。未激活的图标保持 `--text-primary`（`Toolbar.svelte:778`）。第一轮报告里「未激活的图标与线是白色」的说法已改准。 | CSS diff：`c-ruleset301/r2/item2-css-f41aa6214.diff`；截图只做肉眼确认：`c-ruleset301/r2/301r3-a2-art/b-toolbar-osu.png` |
| 3 `presentImportedSet` | `07d5ea80e`：新集合里只要有一张属于当前模式，就返回 false，不落选中、不切模式；都不是当前模式时，选中第一张并切模式（`SongSelect.svelte:4709`）。`presentImportedRuleset`（4723）本来就遍历全部新集合，没有改。先红用例：`51db59a45` 新增「一批导入」用例（HEAD 375 行），修复前红，HEAD 绿。**未实现的半句**：清单字面还有「落在那一张上」（同模式的那张被选中），没有实现，选中照旧。理由：`38h-import-progress.spec.ts:279` 导入的 P、Q 是 osu 谱面（与当前模式相同，`buildMenuTestOsu` 写 `Mode: 0`），`:283–284` 断言导入完成后选中仍是 `38h Existing`；若落在同模式那张上，`38h:284` 会红。见「待你定」1。 | 「先红与绿」 |
| 4 命名导入 | `d8ca96afd`：三个单测文件的 `import * as` 合并为命名导入，调用处 `ns.x` 改为 `x`，断言的参数与期望不变。三个文件在 `src/` 下（`src/shell/rulesetSelector.test.mts`、`src/shell/rulesetSwitchSound.test.mts`、`src/screens/songSelectRuleset.test.mts`）。注意：清单写的是「只限第 2、3 项」改 `src/`，第 4 项的文件也在 `src/` 下，这一项超出了字面范围；按清单做了，只改 import、没改断言，请确认（「待你定」5）。单测 16/16 通过。 | `c-ruleset301/r2/unit-three-files-after-imports.txt` |
| 5 check 句 | 「`9ab3a7d35`、`702a602f9` 上 check 退出 0」一句已删。本报告只引用有日志的两次：`ab33af6ec`、`65b2c4c77`（「检查」）。 | `c-ruleset301/r2/check-30162ad64-tail.txt`、`check-M-a851b194d-tail.txt` |
| 6 Tab 注记 | 写入「与官方的偏离」：本仓其他工具栏按钮都能 Tab 聚焦，模式按钮照官方不能（`Toolbar.svelte:575` 的 `tabindex="-1"`）。代码层面：其他按钮是原生 `button`，没有 `tabindex="-1"`；没有在浏览器里逐个按 Tab 验证。 | 「与官方的偏离」；「待你定」2 |

## 第一轮的 11 项（现状）

| 项 | 现状 | 证据 |
| --- | --- | --- |
| 1 禁用态 | `App.svelte:2090` 传 `rulesetDisabled={rulesetDisabledFor(screen.name)}`：`play` 屏与 `results` 屏禁用，整块变灰，按钮 `disabled`，Ctrl+数字不处理。`play` 屏的相位只有 `loader` 与 `playing`（`App.svelte:202` 的类型），暂停、休息、回放是 `playing` 相位里的状态。Intro 与选歌不灰。 | 结算页：e2e 红（按钮仍可点）→ 绿。`play`：单测红 → 绿；e2e 在第二轮补上（「先红与绿」，298 行） |
| 2 呈现别的模式的谱面 | 「通知点开」`presentRequestedSet` 去掉「列表非空」的前提，改取 `presentRowForSet`（列表里可见的当前模式行 → 库里同集合当前模式的第一张 → 集合里第一张，官方 `OsuGame.cs:738-745`）。切模式收进 `selectRow` 一个入口，切换与选中同一步完成；「初始恢复」（`SongSelect.svelte:1790`）也走 `selectRow(row, 'now')`。导入的新集合都不在当前模式时，选中刚导入的那张。 | `presentRowFor` 单测红 → 绿。「通知点开」与「初始恢复」的 e2e 在第二轮补上，都是先红（322、351 行） |
| 3 `adoptJukeboxRow` 的 `setGlobalRuleset` | 删除。那里的行来自当前模式的 `sortedRows`，切模式是死代码；官方 `ensureGlobalBeatmapValid` 也不切模式。 | 没有测试（删死代码）；e2e 全绿 |
| 4 悬停音 | 四个按钮挂 `hoverSounds`，tag 为 `toolbar-ruleset`，禁用时不播；点击不播。官方模式按钮只有悬停音（`ToolbarRulesetTabButton.cs:43`）。 | e2e「悬停播悬停音、点击不播点击音」红 → 绿 |
| 5 版式 | 按钮宽 40、内边距 3/3/5、图标 20；线 18×3，底边高出组底 1 个单位，单位都是 s1（`ToolbarButton.cs:26,74`、`Toolbar.cs:26`、`ToolbarRulesetSelector.cs:55-59`）。激活态用本仓强调色；未激活的图标 `--text-primary`，线 `#fff`（第二轮）。 | e2e「版式照官方」红（按钮宽 45，期望 37.5）→ 绿；「截图与 measure.json」 |
| 6 Ctrl+数字 | `rulesetHotkey` 只认顶排 `Digit1`–`Digit9`；Alt、AltGr（`getModifierState('AltGraph')`）与输入法组字中不处理；输入框聚焦时不挡（`TextBox.cs:1245`）。Alt 与官方不同，见「与官方的偏离」。 | e2e「AltGr 加数字不切模式」红 → 绿；单测红 → 绿。真 Chrome 未验（未真机验证） |
| 7 焦点 | 按钮 `onmousedown` 阻止取焦，`tabindex="-1"`（框架里只有 `TabbableContainer` 接受 Tab，`TabbableContainer.cs:41`）。141 里的 `blur()` 去掉。 | e2e「点模式按钮后焦点不留在按钮上」红 → 绿；05b:308、05b:621 同时转绿 |
| 8 切换音 | 样本 110 ms（`uiSamples.ts` 的 `RULESET_SWITCH_SAMPLE_MS`）。压低保持时长 = 样本 + 40 = 150 ms，四个模式同一个值（领导裁定：本仓只有原创样本，500/750 没有依据）。压低过渡 `DuckDuration = 0`，与官方一致；恢复用默认 500 ms In。 | 单测「压低要比样本长，且差不超过 100 ms」红 → 绿 |
| 9 43o | N11 的原前提（选中项不在可见项里，筛到一个集合即自动选推荐难度并展开）恢复：osu 视图里搜 Bravo，断言推荐难度与展开。原先在 osu 视图断言的「`A Taiko Easy` 的图标是 taiko」换到 taiko 视图里断言，没有丢。 | 43o 18 条 ×3 通过（第二轮在 `ab33af6ec` 上重跑：`301r3-batch-x3`，见「远端结果」） |
| 10 先红 | 第一轮的先红不完整（第 1、2 项）。第二轮补齐了三条 e2e 与批导入一条，见「先红与绿」。 | 「先红与绿」 |
| 11 数字 | 数字对照了 `6163390c4` 的 diff、`npm run check` 输出、远端 gate 日志和 `measure.json`。43o 的 `DIFF_TOTAL` 为 24 → 21。「34 条单测」「全量 9811 条」「285 的分支侧读数」核实不了，已从报告删除。 | 「测试改写的原值 → 新值」 |

### 测试改写的原值 → 新值（对照 `6163390c4` 的 diff）

| spec | 原值 | 新值 | 依据 |
| --- | --- | --- | --- |
| 43o | `DIFF_TOTAL = SETS` 的全部难度，24 个（6 个集合，全部模式） | `DIFF_TOTAL` 为 `VIEW_SETS` 的难度，21 个（只数 `mode === 0`），`TITLES` 同改为 `VIEW_SETS` 的标题 | 列表只列全局模式的谱面（osu 视图） |
| 46a | 「3 个匹配」，3 行 | 「1 个匹配」，1 行（osu 视图）；taiko、mania 的行由 `switchMode` 切过去再查 | 同上 |
| 43j | 每次导入后匹配数 = 累计个数（`index + 1`） | 每次导入后匹配数 = 1（当前模式的一张）；mania 的 pair 步骤先 `switchMode(mania)` | 同上 |
| 250 | `Light`、`Tiny` 是 osu 难度 | 改为 mania（`maniaOf` 把 `Mode: 0` 换成 `Mode: 3`），导入后呈现 mania，两集可见 | `Huge` 是 mania，osu 视图下不可见 |
| 141 | 导入后 taiko 行 `toBeVisible` | osu 视图下 `toHaveCount(0)`；taiko 局前切到 taiko，行随之出现 | 同上 |
| 301「通知点开」（第二轮） | 导入后直接点 osu，再点卡片 | 导入后先等选中变化（最多 2 秒，基线没有落点就等满），再点 osu，再点卡片 | 基线假绿，见「先红与绿」 |

## SHA 映射

- 代码提交：`ab33af6ec`（第二轮）。集成尖：`b5ba6fd19`（`rebuild/lanes-2026-10-01`），并入为 `65b2c4c77`。
- 第二轮新做的提交：`51db59a45`（先红）、`07d5ea80e`（第 2、3 项）、`d8ca96afd`（第 4 项）、`65b2c4c77`（合并）、`ab33af6ec`（通知用例的等待）。
- 第一轮的 20 个提交在改写中有两类：13 个 SHA 变了，7 个不变。下表是全部 20 个（完整映射在 `c-ruleset301/r2/sha-map.txt`）。第一轮报告和证据文件名里出现的旧 SHA（如 `red/e2e-red-1-at-d5891a62c.log`）按本表对照。

| 第一轮 SHA | 现在的 SHA | 提交 |
| --- | --- | --- |
| 771aa56f1 | 771aa56f1 | 全局模式状态（未变） |
| caeda3909 | caeda3909 | 工具栏模式选择器（未变） |
| 49e5acc57 | 49e5acc57 | 选歌页按全局模式筛选（未变） |
| f42441977 | f42441977 | 切换音压低音乐（未变） |
| 797489471 | 797489471 | 合并集成分支（投递前，未变） |
| 6163390c4 | 6163390c4 | 导入非 osu 谱面的 spec 改写（未变） |
| d9cad8ed9 | d9cad8ed9 | 合并集成分支（未变） |
| d5891a62c | 9792595cb | 先红 |
| 81580d649 | 57387d8fe | 先红（补）；基线红用的就是它的改写版（见下） |
| 5aa7bf3c7 | 4b5540419 | 实现 |
| c151ff4f3 | <pruned> | 切模式收进选中入口；呈现集合与导入后落位 |
| d89b84b38 | <pruned> | 43o N11 的前提恢复 |
| 74745266d | d21322d49 | 结算切模式守护用例的夹具改为 osu |
| db1e4ceb1 | 8d683ea29 | 合并集成尖 `b475ff159` |
| 54277664b | 2842ccf2d | 线的位置由 s1 算（282 的修复） |
| c4bb81caf | 867a30a00 | 布局用例写四张远端画面 |
| 702a602f9 | 22dafae8a | 报告与证据（第一轮） |
| 9ab3a7d35 | a8b254580 | 注释：官方 500/750 的含义 |
| 8a3347b48 | 0f3910aa5 | 报告修订 |
| 3e0bf56a4 | 5d96af3bb | 报告：282 修复的红在远端跑 |

## 先红与绿

| 用例（HEAD 行号） | 基线（`81580d649` 的改写版 `57387d8fe` 的产品树，加 HEAD 的测试树：叠加提交 `061556ef`） | 修复前 `51db59a45` | HEAD `ab33af6ec` |
| --- | --- | --- | --- |
| 游玩屏禁用（298） | 红：313 行 `toolbar-ruleset-taiko` 的 `toBeDisabled()` 失败（按钮仍可点） | 绿 | 绿（×3） |
| 通知点开（322） | 红：345 行，点完卡片后模式应为 mania，实际仍是 osu | 绿 | 绿（×3） |
| 初始恢复（351） | 红：369 行，恢复后模式应为 osu，实际是 taiko | 绿 | 绿（×3） |
| 一批导入不切模式（375） | 没有在基线上跑（修复前即红，见下） | 红：修复前文件的 369 行（标题行），断言在 379 行：`setPanel('Batch Osu')` 的 `toBeVisible` 失败（元素不存在；测试注释说明切到 taiko 时它不可见） | 绿（×3） |

- 基线红 ×3：`301r3-red-x3`（清单 298、322、351，`--repeat-each=3`）：9/9 失败，失败行与单次相同（313、345、369 行）。日志 `c-ruleset301/r2/red-base-81580d649-x3-*`。
- 基线红 ×1：`301r2-red81580-t4b`（同一清单），3 失败，日志 `c-ruleset301/r2/red-base-81580d649-t4-*`。另有一次 `301r2-red81580-t4`，清单里 restore 用的是旧行号 345，跑的不是 restore 用例，作废。
- 叠加提交 `061556ef`：父提交是 `57387d8fe`（`81580d649` 的改写版），测试树换成 HEAD 的 `tests/`。核对过：`src/` 与 `81580d649` 相同；`tests/` 与 HEAD 相同；`57387d8fe` 与旧的 `81580d649` 之间，除了 `red/unit-red.txt` 里的路径替换（改写的结果）没有别的差异。
- 修复前 `51db59a45`：`pre-fix-40111d162-*`，4 条 ×1，3 通过、1 失败（批导入）。
- HEAD：`301r2-fin2-a1`（9 条 ×3，27/27）与 `301r3-a2`（8 条 ×3，24/24）。

通知点开的假绿（第一版）：第一版用例在基线上是绿的。原因：基线上 mania 导入的落点发生在点 osu 之后，把模式切回了 mania，所以末尾「模式为 mania」是导入落点造成的，没有测到通知点开。`ab33af6ec` 改为：导入后先等选中变化（最多 2 秒，基线没有落点就等满），再点 osu，再点卡片。基线上现在红在预期的地方（点完卡片后模式仍是 osu）。修复前在 `65b2c4c77` 上这一步有竞态（`final-M-a851b194d-301-a2-chunk-superseded.log`，23/24，失败在 322 行），被这次修复取代。

## 远端结果

| 标签 | 清单（每条 ×3，除注明） | 提交 | 结果 | 本地证据 |
| --- | --- | --- | --- | --- |
| `301r2-fin2-a1` | 46、60、77、94、111、129、160、176、198（9 条） | `ab33af6ec` | 27/27，rc 0 | `final-30162ad64-301-a1-*` |
| `301r3-a2` | 218、235、247、257、298、322、351、375（8 条） | `ab33af6ec` | 24/24，rc 0；257 写出四张图与 `measure.json` | `final-30162ad64-301r3-a2-*`、`301r3-a2-art/` |
| `301r2-fin-b` | 35b、38h、22m（`--repeat-each=3`） | `65b2c4c77` | 60/60 | `final-M-a851b194d-35b-38h-22m-*` |
| `301r2-fin-c` | 43j、46a（`--repeat-each=3`） | `65b2c4c77` | 129/129 | `final-M-a851b194d-43j-46a-*` |
| `301r3-red-x3` | 298、322、351（`--repeat-each=3`），基线红 | `061556ef`（叠加） | 9/9 失败，预期的红（313、345、369 行） | `red-base-81580d649-x3-*` |
| `301r3-batch-x3` | `43o-songselect-set-panels-group-folding`（18 条）、`250-star-rating-off-main`（1 条），整文件，`--repeat-each=3` | `ab33af6ec` | 57/57，rc 0（11.6 分钟） | `final-30162ad64-301r3-batch-x3-*`、`list-301r3-batch-x3.txt` |

与第 2、3 项相关的规格：`43o-songselect` 与 `250` 一次导入多套集合，已在 `ab33af6ec` 上 ×3（上表）。`35b`、`38h`、`22m`、`43j`、`46a` 与第 3 项的导入落位有关，它们在 `65b2c4c77`（已含第 3 项，`src/` 与 `ab33af6ec` 相同）上 ×3 通过。`141`、`44a`、`43o-d162` 每次只导入一个集合（`141:156`、`44a:145`；`43o-d162` 的 `alphaOsz`、`bravoOsz` 返回单个集合），单集合时「看全部新集合」与「看第一张」判断相同，没有重跑。第 3 项只在批次里含非 osu 集合、且首张不是当前模式、其后有当前模式的集合时改变落位。本段核对了全部非字面单对象的 `setInputFiles`（177 处，按直接导入的 helper 看夹具）：单文件载荷（`demoOszPayload`、`failerOsz`、`skinnedOsz`、`DEMO_OSZ` 等）只有一个集合，不触发；夹具里没有非 osu 的（`43m` 的默认集合、`120` 的 `ASH`、`BIRCH`、`CEDAR`、`jukeboxFlow`、`songSelect43l`、`202` 等）全是 osu，首张就是当前模式，改动前后相同；`124` 的首张是 osu（轻集），`39c` 的批次全是 catch（批里没有当前模式的集合），也相同。含非 osu 集合的多文件批次只在 `43o-songselect`、`250`、`301` 里，三者都已 ×3 跑过。所以没有需要补跑的规格。

作废或被取代的运行（不计入上表）：

- `301r2-fin2-a2`：与 `301r3-a2` 同一清单（8 条）。远端汇总（`runs/301r2-fin2-a2/301r2-fin2-a2.log`）里同一标签有两段记录：第一段 `rc=0`，05:21:38 结束；第二段 `rc=1`，05:23:41 结束，2 失败、22 通过。远端分块日志是第二段的内容（24 条：22 过、2 失败）。两个失败都是版式用例（257）第 2、3 次重复写 `measure.json` 时 ENOENT，写入在全部断言之后，断言都过了。证据：`overlap-30162ad64-301r2-fin2-a2-*`（远端原始日志）。
- 第二段 ENOENT 的原因（我猜）：远端收尾会在拉取后 `rm -rf` 产物目录，第一段 05:21:38 收尾时删掉了第二段还在用的 `artifacts/`，之后的 `measure.json` 写入就 ENOENT 了。依据是脚本路径和时间线，没有直接日志。这是我的操作失误：远端门禁的文档写明标签全局唯一，同名会覆盖旧结果；我停掉了本地那一侧，远端的运行没有停，又用了同一个标签。处置：换新标签 `301r3-a2` 整组重跑，24/24，产物齐全；旧结果作废。
- `301r2-red81580-t4`：清单用了旧行号 345，作废（见「先红与绿」）。
- 本地中途拉回的两份不完整副本（各 10 条，无汇总）：`overlap` 与 `stopped` 两个名字下的早期拉取，已由远端原始日志替换或删除，不作结果。
- `final-M-a851b194d-301-a2`：23/24，通知用例（322）的竞态，修复后取代，`final-M-a851b194d-301-a2-chunk-superseded.log`。

第一轮的远端结果（`c4bb81caf`，×3，回归四条与 282、169、190 等）保持原样，见「回归」。第二轮之后没有重跑它们；第二轮的 src 改动是三处：线色（一行）、导入后的落位（`presentImportedSet`，净 0 行）、三个单测文件的 import 写法（第 4 项）。

## 呈现与导入

| 路径 | 用例 | 覆盖 |
| --- | --- | --- |
| 导入新集合（`onImportReport`） | 301「导入别的模式的谱面：选中落在刚导入的那张…」（三轮）；「列表自动切到那个模式」；301「一批导入…」（HEAD 375 行，第二轮新增） | e2e，先红 |
| 切模式后的选中落位（`selectRow`） | 301「全局模式切换后，选中项不在新模式里就落到新模式的谱面上」 | e2e，守护（红提交上已绿） |
| 通知点开（`presentRequestedSet`） | 301「通知点开…」（HEAD 322 行，第二轮新增，基线红于 345 行）；单测 `presentRowFor` 覆盖回落链 | e2e，先红；单测先红 |
| 初始恢复（`SongSelect.svelte:1790`，`selectRow(row, 'now')`） | 301「初始恢复…」（HEAD 351 行，第二轮新增，基线红于 369 行） | e2e，先红 |
| 游玩屏（`rulesetDisabled`） | 301「游玩屏：模式选择器禁用…」（HEAD 298 行，第二轮新增，基线红于 313 行） | e2e，先红 |
| 点唱机（`adoptJukeboxRow`） | 无；只删了死代码 | 无 |

行为改动：

- 导入：导入的新集合都不在当前模式时，选中刚导入的那张（同时切模式）。批里有当前模式的集合时，选中照旧，不落位、不切模式（第二轮 item 3，见「待你定」1）。
- 通知点开：不再要求当前列表非空，当前模式没有谱面、库里有别的模式时也能呈现。
- 选中跨模式：切模式与选中落位同一步完成，不再排队。

## 回归

- 05b:308、05b:621（Tab 焦点）：原因是框架里只有 `TabbableContainer` 接受 Tab（`TabbableContainer.cs:41`），本仓的模式按钮是 `<button>`。修法：按钮 `tabindex="-1"`，并阻止 `mousedown` 取焦（第一轮第 7 项）。结果：`c4bb81caf` 上 05b 整个 spec（35 条）×3 全部通过。
- 282:91、282:95（片头时间轴抢跑）：线的位置在 `$effect` 里用 `getBoundingClientRect` 量出来，挂载时强制了一次布局，片头的「零点」与测量时刻错开。修法：线的左边 = `s1 × (40·i + 11)`，由 `screenUnits(w, h).s1` 算，不再量 DOM（`2842ccf2d`）。`AHEAD_TOLERANCE_MS` 没有动。
- 第二轮回归（`65b2c4c77`，×3）：35b、38h、22m 60/60；43j、46a 129/129。`ab33af6ec` 上 43o-songselect、250 ×3：57/57（`301r3-batch-x3`）。
- 268：失败不是本段的，按说明归票 338，本段没有改它。

## 282 与 169 的数字

| 运行 | 282 的 `over`（ms，阈值 50） | 169 的 `showForced`（ms，阈值 8） |
| --- | --- | --- |
| 修复前 `db1e4ceb1`，3 次 | 51–94（6 次读数全部超阈） | 6 次读数中 2 次超阈（cold-1 39.7、warm-1 23.9，同一次重复）；其余 4 次 0.7–5.9 |
| 基线 `b475ff159`（无 301），3 次 | 0、-1、-1、0、0、0 | 0.4–4.2，全部通过 |
| 候选 `54277664b`，3 次 | 0、-1、0、1、0、0 | 1.1–5.5，全部通过 |
| 最终 `c4bb81caf`，3 次 | 282 的 6 次全部通过 | 169 的 15 条全部通过 |

169 超阈的那一次重复里，forced read 的站点是交替出现的 `offsetHeight` 与 `getBoundingClientRect`，不是线的三次连读的形态。那一次的 `logoReads`（35.7、18）和 `clickForced`（15.3、13.4）也明显偏大，像是机器那次整体变慢。站点的 bundle 位置在各次构建之间不同，无法逐行对照。结论：没有证据指向本段代码，也没有排除。候选与最终的 ×3 都没有复现。

按领导的裁定，169 的那次超阈接受，如实写在这里，不做归因。

## 截图与 measure.json

来源：`301r3-a2`（`ab33af6ec`，远端 e2e 产物），位于 `c-ruleset301/r2/301r3-a2-art/`：`a-full-osu.png`、`b-toolbar-osu.png`、`c-full-taiko.png`、`d-toolbar-taiko.png`、`measure.json`。

- `b-toolbar-osu.png`：osu 状态的工具栏，线在激活的 osu 按钮下面（肉眼看过）。线的颜色以 CSS diff 为准（第 2 项），截图不作色值证据。
- `d-toolbar-taiko.png`：点击 taiko 后立即截的，500 ms 的补间不一定已经结束，不作位置证据；线落在 taiko 按钮下面由 301「点击模式按钮即切换，线滑到新按钮下面…」断言（`expect.poll`，偏移小于 2 px）。
- `a-full-osu.png`、`c-full-taiko.png`：整屏，这一轮没有逐张看。
- `measure.json`：s1 = 0.9375（15/16）；组宽 150 = 160 s1；单个按钮宽 37.5 = 40 s1；图标 18.75 = 20 s1；线 16.875 × 2.8125 = 18 s1 × 3 s1；组底边减线底边 0.9375 = 1 s1；线中心距组左 18.75，即 osu 按钮的中心。

第一轮的截图与 `measure.json`（`c4bb81caf`，线色为近白）在 lane 证据目录 `c-ruleset301/` 下，线色已过时，不再作为版式证据。

## 检查

- `npm run check`：`65b2c4c77`（集成合并，`ab33af6ec` 的父提交）与 `ab33af6ec`（代码）退出码都是 0。两者的 `src/` 相同；之后的提交只动报告与证据目录。两者的单测汇总都是 9857 条：9856 通过，0 失败，1 跳过（既有）；tools 测试 9/9。保存的尾部只有单测与 tools 的汇总行（`check-30162ad64-tail.txt`、`check-M-a851b194d-tail.txt`），明细在工作机上。
- check 的 tools 测试输出里有 `[gpu-adapter]` 的告警（工作机探测没有用上独显，之后回落到默认适配器）。这是 tools 测试既有的输出，与本段无关，测试本身通过。
- 单测（三个改过 import 的文件）：16/16 通过（`unit-three-files-after-imports.txt`）。
- impeccable：对远端服务中的构建（`65b2c4c77`，它的 `src/` 与 `ab33af6ec` 相同）做 URL 扫描，视口 1280×800，入口页，结果 `[]`（`impeccable-url-a851b194d.txt`）。覆盖只到入口页；选歌页与模式选择器没有扫到。
- impeccable（第一轮，源文件扫描）：`detect --json` 对 `Toolbar.svelte`、`SongSelect.svelte`、`App.svelte` 的结果为 `[]`，退出 0。这是源文件的正则规则，不是选择器的覆盖；它的输出没有放进 r2 证据。
- 历史改写复查：`git log -p b475ff159..ab33af6ec` 的补丁与提交信息，查远端根路径、盘符路径、本地文件 URL（file 协议）三类，命中 0 处。本报告提交之后再查一次，结果见回复（报告不能在自己的内容里放查找的字符串）。

## 与官方的偏离（有意的）

- Alt 与 AltGr：官方 `ToolbarRulesetSelector.cs:156-168` 不检查 Alt。本仓不处理 Alt 和 AltGr，因为 Windows 的 AltGr 报成 Ctrl+Alt，会打出字符。组字中也不处理（官方 `TextBox.cs:1210-1211` 组字时先吞键）。
- 切换音的保持时长：官方（`ToolbarRulesetSelector.cs:136-138`）播完采样后调用 `DuckMomentarily(unduckDelay, DuckDuration = 0)`，`unduckDelay` 为 mania 750、其余 500，是压低后保持的时长，与采样时长无关。本仓的保持时长取样本时长加余量，即 150 ms，四个模式同一个值。`DuckDuration = 0` 与官方一致。
- 颜色：激活态用本仓的强调色。未激活的图标是 `--text-primary`（`src/app.css:1155` 为 `var(--gray-50)`），官方未激活图标为 GrayF。线按领导裁定用纯白 `#fff`（第二轮 item 2）。
- 票面：「蓝线」已由 `<pruned>` 改为「白线」，依据是票面引用的 `ToolbarRulesetSelector.cs:110`。
- Tab 聚焦（第二轮 item 6）：模式按钮 `tabindex="-1"`，不进 Tab 序，照官方。本仓其他工具栏按钮都能 Tab 聚焦（原生 `button`，没有 `tabindex="-1"`），模式按钮照官方不能；没有在浏览器里逐个按 Tab 验证。键盘用户切模式只剩 Ctrl+数字；若真 Chrome 把 Ctrl+数字截走，键盘用户就没有别的办法切模式。未真机验证。

## 待你定

1. 同模式批导入的落点（第二轮 item 3 的读法）。你的字面是「新集合里有当前模式的就留在当前模式，落在那一张上」。我做的是 A：批里有当前模式的集合时，选中照旧，不落位、不切模式。依据：`38h-import-progress.spec.ts:283–284` 断言「导入完成后选中不变」（仍是 `38h Existing`），它导入的 P、Q 是 osu 谱面，与当前模式相同；官方只在玩家点了完成通知时才跳到导入的谱面（`RealmArchiveModelImporter.cs:181-189`）。若改成 B（同模式那张被选中），`38h:284` 会红，要 38h 那一票的所有者同意改期望。提交说明里还记了与 `22m:188` 的冲突，这一条我没有重新核对。推荐 A：同模式的落位由「点完成卡」承担（通知点开，已有 e2e）。批导入的先红用例现在断言的是 A（选中仍是 `BatchSeedOsu.osu`）。
   另：`22m-selected-mods-persist.spec.ts:188` 的注释写「已有选中项时，导入之后……选中不变」，这是 301 之前的行为：301 下导入别的模式的集合会落到导入的那张上（`SongSelect.svelte:4709` 的 `presentImportedSet`），注释过时。它的断言都在点击 taiko 集合之后，所以测试结论不受影响。属于 22m 票，没有改。
2. Tab 聚焦与官方不同的取舍。当前照官方，模式按钮不进 Tab 序。若 Chrome 截走 Ctrl+数字（未验证），键盘用户就没有办法切模式；届时要不要让模式按钮可 Tab 聚焦（偏离官方），由你定。推荐：先记着，等线上试的结果再定。
3. Ctrl+数字在真 Chrome 里是否被截走：未真机验证，由所有者线上试。
4. impeccable 覆盖：扫的是服务根路径（入口页），选歌页与模式选择器没扫到。impeccable 只接受 URL（它自己加载页面），要扫选歌页得先把页面带到选歌态，需要另外的脚本。要不要做由你定。推荐：本票先记为缺口。
5. 第二轮第 4 项：三个单测文件在 `src/` 下，本轮允许改 `src/` 的范围是第 2、3 项。这一项是按你的清单改的，只改了导入方式和对应的调用写法，没有改断言。请确认这样算在范围内。

## 未完成与旁支

1. 远端标签重叠：`301r2-fin2-a2` 的运行与另一次同标签运行重叠，是我的操作失误（见「远端结果」）。建议远端门禁对运行中的标签拒绝重提，而不是覆盖。
2. `Toolbar.svelte:772` 的 CSS 注释写「未激活的图标是白色（官方 GrayF）」，实际用的是 `--text-primary`（`src/app.css:1155` 为 `var(--gray-50)`），注释与值不一定一致，没有核对色值。第二轮只改了线色（item 2 的范围），注释没改。
3. `22m-selected-mods-persist.spec.ts:188` 头注释与断言不一致（见「待你定」1）。
4. 本段扫描留下的 impeccable 预览（远端 4190 端口）与它的 Chromium 进程仍在跑。已停止：先核对了工作目录在 impeccable 目录下才停，之后 4190 与 9222 端口不可达。远端其他 lane 的 gate 浏览器（slots 1、3）仍在跑，没有动。扫描脚本没有在退出时收尾，这是我的疏漏；之后的扫描要在退出时清理。
5. `rulesetDisabled` 缝只留了 prop，没有本地驱动。官方的 Disallow 来自编辑器、多人、每日挑战等屏（`OnlinePlaySubScreenStack.cs:61-62` 等），本仓没有对应的屏。
6. 143 条新候选：按你的说明，由全量回归处理，本段没有补跑。
7. 169 的超阈读数未归因，按裁定接受（见「282 与 169 的数字」）。

## 证据目录

`c-ruleset301/`（第一轮）：

- `red/`：第一轮的先红日志（单测、两次 e2e）。
- `remote/`：各次远端 gate 日志与读数。`pre-fix-282-169/`（修复前）、`baseline-99996d499-282-169/`（基线）、`candidate-282-169/`（候选）、`final-A/`、`final-B/`。250 的单独运行在 `remote/final-250/`。
- `a-full-osu.png`、`b-toolbar-osu.png`、`c-full-taiko.png`、`d-toolbar-taiko.png`、`measure.json`：`c4bb81caf` 的远端产物（线色已过时）。
- `check-summary.txt`：`npm run check` 的汇总行（`c4bb81caf`）。

`c-ruleset301/r2/`（第二轮，本次提交）：

- `sha-map.txt`：第一轮 20 个提交的旧 → 新 SHA 映射。
- `list-301r3-a2.txt`、`list-301r3-red-x3.txt`、`list-301r3-batch-x3.txt`：清洁重跑、基线红 ×3、批导入相关规格 ×3 的清单。
- `final-30162ad64-301r3-a2-chunk.log`、`final-30162ad64-301r3-a2-summary.log`：清洁重跑（24/24）。
- `301r3-a2-art/`：四张画面与 `measure.json`（`ab33af6ec`）。
- `final-30162ad64-301r3-batch-x3-chunk.log`、`final-30162ad64-301r3-batch-x3-summary.log`：批导入相关规格 ×3（57/57）。
- `item2-css-f41aa6214.diff`：第 2 项的 CSS diff（`07d5ea80e`，`Toolbar.svelte` 一行）。
- `final-30162ad64-301-a1-chunk.log`、`final-30162ad64-301-a1-summary.log`：a1 组（27/27）。
- `red-base-81580d649-x3-chunk.log`、`red-base-81580d649-x3-summary.log`：基线红 ×3（9/9 失败，叠加提交 `061556ef`）。
- `red-base-81580d649-t4-chunk.log`、`red-base-81580d649-t4-summary.log`：基线红 ×1（`301r2-red81580-t4b`）。`red-base-81580d649-T1-chunk-superseded.log`：更早的一次（被取代）。
- `pre-fix-40111d162-chunk.log`、`pre-fix-40111d162-summary.log`：修复前的先红。
- `final-M-a851b194d-35b-38h-22m-chunk.log`、`-summary.log`；`final-M-a851b194d-43j-46a-chunk.log`、`-summary.log`：回归组（`65b2c4c77`，×3）。
- `final-M-a851b194d-301-a1-chunk.log`：`65b2c4c77` 上的 a1 组。`final-M-a851b194d-301-a2-chunk-superseded.log`：竞态一次（被取代）。
- `overlap-30162ad64-301r2-fin2-a2-chunk.log`、`overlap-30162ad64-301r2-fin2-a2-summary.log`：同标签重叠运行的远端原始日志；分块日志是第二段（22 过、2 失败），作废。
- `check-30162ad64-tail.txt`、`check-M-a851b194d-tail.txt`：check 的尾部。
- `unit-three-files-after-imports.txt`：三个单测文件的 16/16。
- `impeccable-url-a851b194d.txt`：URL 扫描结果 `[]`。
