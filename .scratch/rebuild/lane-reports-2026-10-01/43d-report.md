# 43d 报告：选歌页左列 → 官方标题楔形 + 详情/排行榜，页脚 Mods / Random / Options，logo 开始与返回

leader：Claude（云端会话）。代码由实现方 agent 写，leader 逐轮写 brief、审 diff、提交。
起点：停工保存的 WIP `4127746`（31 个文件，从未测试），合入本分支 `350ab8a` 后按下文各轮修复。
所有检查、构建、端到端与截图都在远端 GPU 机器上跑（RTX 5090，`OW_E2E_GPU=1`；槽位 `43d:42043`，拔线槽 `43d-m:42044`）；容器内没跑构建、测试或浏览器，只在 R7b 后误跑过一次 `node tools/check-style-blocks.mjs`（纯文本扫描 `<style>` 注释配对，`npm run check` 链首那一步），结果正常，之后的远程 check 覆盖了它。

## 结论

验收条件 1–5 与范围追加 6–7 全部满足，关票。D61 / D66 / D67 核销；新登记 D74、D75（字号随缩放的剩余部分），以及评审转来的 D76、D79、D80、D81。

- `npm run check` 每轮退出 0（终版：svelte-check 0 error 0 warning，单测 2110 pass）。
- 43d spec 共 19 条全过（最初 9 条 + R6b 补的 9 条 + R7 的像素用例）。拔线 14 个（M1–M4、R6 的 7 个、R7 的 3 个），每个都只让预测的那条用例变红；R7 的像素用例第一版容差太松、有两个拔不红，收紧后才全红（见「拔线」）。
- 终版字节上的全量回归：核心 32 份 **195 passed**（30.5 分钟，含基线里负载敏感的三条，这次都绿）。
- 视觉循环六轮：第 1、2 轮看图驱动 7 处修改，第 3 轮无新缺陷；R6 改动后第 4 轮看出读数条根本没画出来（R6a 引入的层叠缺陷，计算样式断言看不出），第 5 轮确认修好并看出倍率在宽字体下溢出，第 6 轮确认修好。

## 规则表

官方 `file:line` 规则表用停工前写好的底稿 [43d-cloud/official-rules.md](43d-cloud/official-rules.md)（行号对 `pinned-b11b274d` 核过；
范围锁、文件分工见同目录 [PLAN.md](43d-cloud/PLAN.md)，验收预测见 [acceptance-predictions.md](43d-cloud/acceptance-predictions.md)，三份都是测试前落盘的原件）。
下表只列**实现与底稿不同、底稿写错或底稿没写**的地方。底稿其余行按「推荐映射」实现，但没有逐行另立断言；第一版报告写的「推荐映射就是实现」是过度声明——评审查出右键清 mod（底稿 :100）与读数双条 / 增减提示（底稿 :64）当时都没做，R6a 才补上（见「评审」）。

| 项 | 底稿 | 实际 | 依据 |
|---|---|---|---|
| 详情/排行榜标签 | 「Tab 宽 200 高 22，字号 20」 | **字号 16**（`OsuFont.Style.Body`），构造参数 20 是**标签间距**。纯文字；未激活 Content2、激活或悬停 Content1（300ms OutQuint）、激活 SemiBold；下方 2u 高的高亮条宽 = 选中文字宽，切换时 300ms OutQuint 滑动、宽度不过渡 | `BeatmapDetailsArea.WedgeSelector.cs:25-147`、`BeatmapDetailsArea.Header.cs:55-61`、`OsuFont.cs:41-46` |
| 排序控件位置 | 未写 | 放进标签同一行右侧：高 30、间距 5、左内边距 258、各占 0.4 可用宽；切到排行榜时 300ms OutQuint 淡入。范围下拉固定为静态「本地」（无在线排行）；Selected Mods 开关不做（D73→43i） | `BeatmapDetailsArea.Header.cs:47-105,123-127` |
| 难度读数 | 「数值 0.##」（WIP 写成 `toFixed(2)`） | `formatStatValue`：最多两位小数、去尾零（`8.00`→`8`、`1.8666`→`1.87`） | `BeatmapTitleWedge.StatisticDifficulty.cs:158` |
| 歌曲长度 | 「round(Length/rate)」 | 先对**毫秒**做 C# 中点取偶，再按 TimeSpan 截断到秒，`mm:ss` / `hh:mm:ss` / `dd:hh:mm:ss` 每段补零（WIP 对秒取整、分钟不补零） | `BeatmapTitleWedge.cs:274-279`、`TimeDisplayExtensions.cs:35-52` |
| 点标题/艺术家/来源/标签 | 「正确转义搜索词」 | 照官方：查询串已含该文本就不动，否则 `查询.Trim() + ' ' + 文本`（WIP 拆成多个 `title="…"` 字段词，而本仓解析器对同一字段只留最后一个） | `FilterControl.cs:355-363`、`BeatmapMetadataWedge.cs:354,359` |
| 滑条结束时间 | 「复用现有读数」 | 复用 `buildSliderModel(...).endTime`（WIP 自写了一遍速度公式） | `src/modes/osu/sliderObjects.ts` |
| 字号随缩放 | 未涉及 | 元数据楔形里的按钮（来源、标签）`font: inherit`；本地排行面板字号、评级块、行高按 `--ss-u` 缩放（回退 1px） | 视觉第 2 轮；官方全屏随 UI 缩放 |
| 难度读数双条 | 「比值/增减提示结构，沿本站 success/danger 色」 | R6a 补：原值底条 + 调整值条。变难：调整条在底条之下、底条右侧渐变到 danger 色、读数 danger 色 + 上三角；变易：底条半透明、success 色调整条在上、读数 success 色 + 下三角；读数格最小宽 65u | `BeatmapTitleWedge.StatisticDifficulty.cs:135-176`、`DifficultyStatisticsDisplay.cs:166` |
| Mods 页脚摘要 | 「选中 mod 在页脚有摘要」（WIP 只有 `Mods (N)`） | R6a 补：按钮上方 30u 高摘要条，左 65% 是 mod 缩写、右侧是分数倍率（`0.00x`，取整照 `ModUtils.FormatScoreMultiplier`），>1 danger、<1 success、=1 白；240ms OutQuint 上滑淡入。缩写用文字而非官方 mod 图标——图标是 `osu-resources` 字形，不可抄 | `FooterButtonMods.cs:41-43,102-165,211-262`、`ModUtils.cs:272-281`、`OsuScoreMultiplierCalculatorV2.cs` |
| 右键 Mods 按钮 | 「右键 reset」 | R6a 补：右键取消全部 mod、不开面板、吞掉系统菜单 | `FooterButtonMods.cs:199-205` |
| 面板里的 Esc | 「输入框内先遵循输入 / 面板自己的处理」 | R6a 补：页脚面板里的文本框有字时 Esc 只清空文字；空时才关面板。空闲选歌页的 Esc 仍不做事（43d 之前即如此）→ D76 → 43f | `FocusedTextBox.cs:79-97`、`ModSelectOverlay.cs:589-596` |
| 详情读取 | 未写 | R6a：只解选中那个 `.osu`（`loadOszDifficulty`），按官方 150ms 去抖，旧请求用 `cancelled` 标记丢弃 | `SongSelect.cs:69` |
| 标签高亮条 / 标题字重 | 底稿未写 | R6a：高亮条底距 7.5u → 5.5u、标签行加 2u 上边距（文字下移 1u）；标题 Regular（WIP 是 600） | `BeatmapDetailsArea.Header.cs:55-61`、`OsuFont.cs:26` |
| 排行范围「本地」 | 「无在线控件占位」 | R3 做成静态下拉样式的方框，评审指出它像控件；R6a 改成纯文字标签 | `official-rules.md:72,86` |
| 摘要条左右比例 | 底稿未写 | 官方固定左 65% / 右 35%（`FooterButtonMods.cs:43`）。本仓字体栈没有 Torus（属 `osu-resources`，不可抄），落到偏宽字体时倍率放不下：R8 让左侧可收缩、倍率按内容宽度起算——字体够窄时与官方 65/35 相同，偏宽时左侧让位 | 视觉第 5 轮 |

范围锁（leader 2026-10-06 批准，未变）：固定三槽 Mods / Random / Options；导入在 Options「通用」区，空库可达；
Random 只迁移入口（D71→43h）；星级明确标「无 mod 星级」（D72→43i）；本地排行不按所选 mods 过滤（D73→43i）。
官方 logo 点击 = 开始当前谱面（`SongSelect.cs:787-791`）。logo 在页脚右下、位于列表之上并在圆内接收输入（官方 `OsuLogo.cs:89` `ReceivePositionalInputAt` 取 logo 容器），所以列表滚动时经过 logo 圆盘下方的那一小片行与滚动条点不到，点到的是 logo——与官方相同；logo `disabled` 时同样吞掉这片点击。43d spec 的 `centreHits` 只证明 logo 与页脚按钮的中心命中自身，**不**证明行不受影响（第一版报告这样写过，是过度声明）；静止时末行不被盖住由 43c 的 TAIL 组守护。

## 各轮

| 轮 | 提交 | 内容 | 云端 |
|---|---|---|---|
| R0 | `350ab8a` | 合入 WIP | check：6 error（`selected` 先用后声明）+ a11y/未用 CSS 警告 |
| R1 | `80425f3` | 修类型错误与警告；追加搜索、歌曲长度照官方；滑条时长复用现有模型 | check 0；43d/43c×2/43e 19 passed |
| 视觉 1 | — | 1024×768 九张（截图脚本第 7 步本地成绩写入失败，修脚本后从第 2 轮起全量） | 看出 3 处：标签做成药丸、读数 `7.00`、「还有 N 个」灰块；外加一份 spec 的旧 CS 断言 |
| R2 | `34df77b`、`<pruned>` | 修上述 4 处；35b/35c 读数定位器改 `data-stat` | check 0；8 份 spec 60 条：首跑 7 红（定位器），修后 7 passed |
| 视觉 2 | — | 4 视口 38 张 | 看出 3 处：来源/标签按钮不继承字体、排序控件位置与官方不同、成绩面板不随缩放 |
| R3 | `<pruned>` | 修上述 3 处 | check 0；6 份 spec 28 passed |
| 视觉 3 | — | 4 视口 38 张 | 无新缺陷（见下） |
| R4 | `<pruned>` | 头注释（验收条件 5） | 见「验收结果」 |
| R5 | `039c175` | 终版回归里 05b 两份规格 7 条取不到 `menu-logo-facade`（logo 改成可点按钮后 testid 变了）：只换选择器；头注释 D75 指向 43j | 见「验收结果」 |
| R6a | `36a01e7` | 三路评审的产品修复（见「评审」）；实现方首轮跑满 201 轮，leader 审半成品 diff 后用 R6a2 补完 | check 0（单测 2110）；9 份受影响 spec 34 passed |
| R6b | `<pruned>` | 9 条新端到端用例补评审指出的覆盖缺口；leader 审出三处测试错误（渐变断言底色、解路由前清空错误记录、漏导航），R6b2 / R6b3 修 | 43d spec 18 passed |
| 视觉 4 | — | R6 改动后复拍：4 视口 44 张，新增 07b（HR 摘要条 + 上调读数）、07c（EZ + 下调读数） | 看出 2 处：读数条无 mod 时只剩灰线、HR 红截看不见、EZ 绿条发灰；摘要条倍率贴右缘 |
| R7 | `<pruned>` | 读数条改成一条轨道（`.ss-stat::before`）+ 两个透明定位框，变易只让底条半透明；摘要条照官方左 65% 独立圆角容器、居中；加像素用例。R7b 补回省略号、订正注释行号 | check 0；43d spec 19 passed（首跑遇到一次网络重置，重跑） |
| R7c | `<pruned>` | 像素用例容差 40 → 8 / 12（拔线发现 40 时两处拔不红） | 43d spec 19 passed；R7 三个拔线全红 |
| 视觉 5 | — | 4 视口 47 张，新增 07d（四个 mod，看省略号） | 读数条三种状态都对；看出倍率在宽字体（DejaVu Sans Bold）下比右 35% 宽、溢出整条右缘 |
| R8 | `<pruned>` | 摘要条左侧可收缩、倍率按内容宽度起算 | 见「验收结果」 |
| 视觉 6 | — | 4 视口 47 张，终版字节 | 倍率完整落在条内，三档视口一致；无新缺陷 |

实现方共 26 次运行（其中 1 次启动即中断无结果、1 次跑满 201 轮），约 800 轮对话。leader 自己改过的产品字节只有两处注释措辞（R3 一处、R4 一处）；拔线脚本与回归脚本（`.tmp/43d-lead/*.sh`）是 leader 写的验收工具。

## 评审（三路，R4 之后、关票之前）

三个只读子 agent 并行审 `<pruned>...HEAD`：规范（CLAUDE.md 与仓库惯例）、票面（对 PLAN / 底稿 / 验收预测逐条）、对抗性核实（从参照树 `pinned-b11b274d` 重算官方值，试图证伪报告）。

- **对抗性核实**的重算表：标签字号 16 / 间距 20 / 高亮条 2 / 300ms OutQuint、标题头 35 与排序控件几何、`0.##` 读数、歌曲长度（毫秒中点取偶再按 TimeSpan 截断）、BPM（`RoundBPM`、最常见拍长）、四模式读数字段与 HR/EZ 换算、`AddToSearch` 语义、字号 32/18/16/14/12、楔形外边距 32 / 斜切 0.2 / 屏边 12、元数据楔形 0.9 宽与内边距、页脚 Mods/Random/Options 与 312+123i / 116×75、返回 240 宽、logo (-76,-36)×0.4 与开始路径、返回优先级、进场 600 / 淡入 200 / x−150、读数条 53 / 间距 8，**全部与官方一致**。偏差三处（高亮条底距 7.5u 应为 5.5u、读数格最小宽 45 应为 65、底稿第 64 行的增减提示与右键清 mod 没做），R6a 全部改掉。
- **它与票面审查共同查出的功能问题**（R6a 修，R6b 各有端到端用例，R6 拔线见下）：面板里搜索框有字时 Esc 直接关面板；右键 Mods 无效；页脚 Mods 只有计数没有摘要；读数只有一根条；详情每次选中都整包解析且不去抖；Options 四个动作、返回优先级、logo 禁用态、快速换难度都没有端到端用例。
- **规范审查**：没有硬性违规；分层约束合规。采纳：开始条件只写一处（`canStartSelected`，此前 logo 与 `startSelected` 两处条件已分叉）、页脚面板 testid 一张映射表、catch 无 OD 只留 `modeShowsOverallDifficulty` 一个出处、五处失实或过时注释。
- **没采纳的规范意见**（不改行为，不登记欠账）：英文注释与英文用例名（本文件既有用例名即英文）、`clockRateForMods` 同块调三次、标签上限 6 的魔数、`LeaderboardPanel.showSortControl` 只有一个调用方、`calc(var(--ss-u) * N)` 重复、`footerOperation` 命名、单行 CSS 写法、几份旧 spec 里重复的幂等打开调用。
- **评审意见里转成欠账的**：空闲时 Esc 不是返回（D76 → 43f）、Mods 浮层打开时 logo 不淡出（D79 → 43j）、排行榜成绩列表外观（D80 → 43i）、无红线谱面 BPM 显示「—」而官方回落 60（D81 → 43i）。
- **如实写下、不改的偏差**：长标题官方是跑马灯，本仓是省略号 + `title` 全文；排行范围「本地」是纯文字标签（底稿说不摆在线控件，R3 的方框像控件，R6a 去掉了方框）；`LeaderboardPanel.svelte` 被改动（字号接 `--ss-u`、排序控件可外置），与 PLAN「只读」不符，R3 起已在本报告披露、PLAN 未改；`0.##` 在 float32 与 double 恰好打平时的取整没有静态验证手段，未验证。

## 视觉循环记录

截图脚本 `.tmp/43d-lead/43d-vis-r*.tmp.mjs`（实现方写，leader 审）：现场合成 osu / taiko / catch / mania 四个谱面集（osu 那份带超长标题、10 个标签、两段红线、往返滑条、转盘、休息段），
每视口拍 00 空库、01 空库 Options、02 osu 详情、03 标签展开、04–06 其余三模式、07 Mods 打开且悬停 DT、08 有选中项的 Options、09 排行榜、10 确认框、11 页脚悬停 logo；
`v1024t`（1024×900）只拍空库与页脚。每张图同名 JSON 记几何、`elementFromPoint` 命中与读数。

- **第 1 轮（看了 9 张，v1024 00–08）**：标签是 100×22 紫色药丸、20px 字，与官方纯文字 WedgeSelector 不符；KC 显示 `7.00`；「还有 N 个」是灰底方块。其余（标题楔形、Options 空/有选中项、Mods (1) 计数、返回、logo）可接受。
- **第 2 轮（看了 10 张，含 1920/2560/1024t）**：第 1 轮三处都已修好（标签纯文字带高亮条、读数 `4 / 9 / 8 / 5`、HR 下 `5.2 / 10 / 10 / 7`）。新发现：1920/2560 下来源值与标签仍是浏览器默认小字；排行榜里「本地成绩」与「排序」各占一行，官方是放在标签行右侧；成绩行字号不随缩放，与放大的楔形比例失调。
- **第 3 轮（看了 4 张，v1024/v1920 排行榜、v1024 详情、v2560 标签展开）**：三处都已修好；排行榜表头一行与官方结构一致。附带变化：标题与艺术家按钮改继承页面字体后与全页同一字族，宽字形让长标题多截掉几个字（仍有 `title` 属性给全文），判定为可接受、不再改。
- **第 4 轮（R6 之后，看了 v1024 的 02 / 07 / 07b / 07c / 11、v1920 07b、v2560 09，另把读数条与摘要条裁出放大 4–5 倍看）**：无 mod 时四格读数条只剩灰线——R6a 的两个条元素都带不透明的整宽灰轨道，后出现的调整条把底条的紫色填充整条盖住（第 3 轮还是紫色填充，见 `crops/r3-02-none-stats.png` 与 `crops/02-none-stats.png`）；HR 时红色那截被底条自己的轨道盖掉；EZ 时绿条也被调成半透明、发灰发蓝。43d spec 当时 18 条全绿，因为读数用例只读计算样式。摘要条的倍率贴着右缘。⇒ R7。
- **第 5 轮（R7c 字节，同样裁图放大）**：无 mod 紫色填充、HR 红截从底条右端探出、EZ 满不透明绿条在上且其右是半透明紫，与官方 `StatisticDifficulty.cs:174-187` 的三种层叠一致；摘要条左侧亮一档圆角、缩写居中、四个 mod 时省略号生效。新问题：服务器字体回落到 DejaVu Sans Bold，倍率比右 35% 宽，从整条右缘溢出（1024 / 1920 / 2560 都是）。⇒ R8。
- **第 6 轮（R8 终版字节）**：三档视口的倍率都完整落在条内，左侧略缩、省略号照常；其余画面与第 5 轮相同。无新缺陷，停止。

PNG 全部在 `<remote-share>/evidence/43d/`（`r1-partial/`、`r2/`、`r3/`、`r4/`、`r5/`、`r6/`，裁图放大在 `crops/`，附 `SHA256SUMS`）。

## 拔线

每个变异在服务器槽位副本 `43d-m` 里做一次精确替换（必须恰好命中 1 处），只跑 `tests/43d-songselect-details.spec.ts`（9 条）。脚本 `.tmp/43d-lead/mutate.sh`。

| 变异 | 预测变红 | 实际 |
|---|---|---|
| M1 logo `onActivate` 改空函数 | logo click / Enter / Space 三条 | 3 failed / 6 passed，正是这三条 |
| M2 页脚返回不先关面板 | 「Mods stays outside Details…Back first closes」 | 1 failed / 8 passed，正是这条 |
| M3 Options 按 `!selected` 禁用 | 三视口「three footer slots and empty local entries」 | 3 failed / 6 passed，正是这三条 |
| M4 去掉「无 mod 星级 · 」 | 「local title/metadata…」 | 1 failed / 8 passed，正是这条 |

M1–M3 跑在 R2 字节上，M4 跑在 R3 字节上（R3 没改这四处代码）。

### R6 拔线（预测在运行前写下，2026-10-07 leader）

评审之后补的变异，全部在槽位 `43d` 的副本里做一次精确替换（脚本 `.tmp/43d-lead/mutate-r6.sh`），跑 R6b 字节（`<pruned>`）。

| 变异 | 替换 | 预测变红 | 实际 |
|---|---|---|---|
| M5 详情宽恢复 420 上限 | `.ss-details` 的 `width: 100%` → `min(420px, 100%)` | `43c-songselect-columns` 五档视口的 DETAILS 宽断言全红（左列 − 12u 依次为 917 / 707 / 611 / 984 / 501 px，都大于 420） | 5 failed：正是五档，10 条错误全是 DETAILS 宽（实测 420.000） |
| M6 Random 与 Options 同槽 | random 的 `--ss-slot` 1 → 2 | `43c-songselect-columns` 的 FOOT 槽位断言；43d 三视口「three footer slots」三条 | 8 failed / 15 passed：43c 五档（20 条错误全是 FOOT Random 槽 1 的 x）+ 43d 那三条 |
| M8 Esc 一律关面板 | 去掉面板内输入框先清空那一支 | 43d「Esc in the Mods search box…」一条 | 1 failed / 17 passed，正是这条 |
| M9 去掉右键 | 删 `oncontextmenu` | 43d「right-clicking the Mods footer button…」一条 | 1 failed / 17 passed，正是这条 |
| M11 读数方向恒为 none | `data-adjust` 写死 `none` | 43d「difficulty readout bars…」一条（right-click 用例断言四格为 `none`，写死 `none` 不会让它红） | 1 failed / 17 passed，正是这条 |
| M13 logo 不看页脚面板 | `canStartSelected` 去掉 `footerPanel` | 43d「the start logo is disabled exactly while a footer panel is open」一条 | 1 failed / 17 passed，正是这条 |

M5 的预测在运行前改过一次：初稿写「1024 档不红」，按 `songSelectMetrics` 算出五档的左列 − 12u 都大于 420 后改成五档全红（改在运行前，但没有单独提交，运行前的版本无从对照）。六个变异的红都与预测逐条吻合，没有多红也没有漏红；每个变异前重新同步一次，M6 的日志里没有 M5 的 DETAILS 错误，证明上一个变异没有残留。M6 是验收预测里「把 Random 搬回第 3 行」的轻量版：不改结构，只让它与 Options 同槽，守的是同一条位置契约。

验收预测底稿里八个变异的去向：M1–M4 与上面六个已跑；「去掉摘要 generation/contentHash 护栏」没跑：详情读取的旧结果护栏（`cancelled` 标记）在端到端里拔不出判别——小夹具的读取按先进先出完成，没有护栏时最后一次读取照样最后落地；要可靠判别需要可控的异步注入点，本票没有加。快速换难度用例（`rapid difficulty switching…`）证明的是最终落点正确，不证明护栏本身。

### R7 拔线（预测在运行前写下，2026-10-07 leader）

看图第 4 轮发现读数条层叠缺陷（见「视觉循环记录」）后补的像素用例 `difficulty readout bars are actually painted…`，拔 R7 的三处接线。脚本 `.tmp/43d-lead/mutate-r7.sh`，跑 R7 字节（`<pruned>`），每次只跑 43d spec（19 条）。

| 变异 | 替换 | 预测变红 | 实际 |
|---|---|---|---|
| M14 轨道回到条元素上 | `.ss-stat-bar` 加回 `background: var(--border-default)` | 像素用例一条（第一处断言：无 mod 时底条填充被调整条的轨道盖住）；原读数用例只读计算样式，不红 | R7（容差 40）：1 failed / 18 passed，红在「CS 无 mod：f=0.2」，符合预测。R7c（容差 8 / 12）：同样 1 failed，同一处 |
| M15 变易半透明命中两条 | `:not(.ss-stat-bar-adjusted)` 去掉 | 像素用例一条（EZ 绿条满不透明那处断言） | R7（容差 40）：**19 passed，没拔红**。R7c：1 failed / 18 passed，红在「EZ 下 CS 格：f=0.1 该是满不透明的绿色调整条」 |
| M17 去掉轨道 | `.ss-stat::before` 的 `content: ''` → `none` | 像素用例一条（EZ「半透明底条 × 轨道」混色那处断言） | R7（容差 40）：**19 passed，没拔红**。R7c：1 failed / 18 passed，红在「EZ 下 CS 格：f=0.3 该是半透明底条 × 灰轨道的混色」 |

第一次运行（`<pruned>`）只拔红了 M14：像素用例的容差 40 太松——纯色填充在截图里是精确的，40 分不开「画对了」与「少画一层半透明」（按合成公式估算，半透明绿压在半透明紫上与满不透明绿逐通道只差约 26 / 35 / 10）。R7c（`<pruned>`）把纯色断言收到 8、HR 渐变改为按 `t = f / adjusted` 现算期望色、容差 12；未变异的 43d spec 19 passed，三个变异各自只红在预测的那一处断言。

## 改动的既有断言（原值 → 新值 + 理由）

| 文件 | 原 → 新 | 理由 |
|---|---|---|
| `43c-songselect-columns` | W 第 3 行去掉 `random-button` | Random 进页脚槽 1（D66，`SongSelect.cs:349-377`） |
| 同上 | FOOT 槽 0/1 = 旧页脚按钮 → 槽 0/1/2 = Mods/Random/Options | 官方 `CreateFooterButtons` 顺序；导入在 Options 通用区另验 |
| 同上 | LOGO `pointer-events: none`、中心不命中 → 圆按钮 `auto`、中心命中 | D67：点 logo 开始（`SongSelect.cs:787-791`）；装饰层仍穿透 |
| 同上 | DETAILS 宽 `min(420, 左列 − 12u)` → `左列 − 12u` | 420 是 43d 之前的过渡上限 |
| `35b`、`35c` | 读数 `'8.00'` 等 → `'8'` 等（共 17 处）；定位器按文字前缀 → `[data-stat]` | 官方 `0.##`；读数前多了装饰条元素 |
| `shell-toolbar-jukebox` | `toContainText('9.00')` ×4 → `[data-stat="OD"] strong` 为 `'9'` | 同上；四处都确认是 OD=9 的难度 |
| `05b-r11-blend-additive`、`05b-r11-d28-arms` | 选歌页球体选择器 `[data-testid="menu-logo-facade"]` → `[data-testid="menu-logo"]`（8 处引用，断言不变） | D67 让选歌页 logo 可点，`MenuLogo` 渲染按钮而非 facade div；同一个 `.menu-logo` 类，几何相同。验收预测底稿漏列了这两份 |
| `43e-songselect-active-contrast` | 断言未改；头注释补两段：激活标签在 43d R2 后是纯文字，头注释里「把两处背景恢复原值」那个变异现在只会让选中行两项变红、标签两项不再变红 | 标签没有背景可恢复；评审指出头注释已与实际不符 |
| 12 份 mod 入口 spec | 直接点 mod chip → 先开页脚 Mods（`tests/helpers/songSelect43d.ts`） | 准备条件随入口迁移，实质断言不变 |

## 验收结果

终版代码 `<pruned>`（之后只合入了集成分支上的一份审计文档 `<pruned>`，产品与测试字节不变），远端 GPU 槽位 `43d:42043`，`OW_E2E_GPU=1`（RTX 5090），一个槽位串行。日志在 `<remote-share>/evidence/43d/final/`。

| 项 | 结果 |
|---|---|
| `npm run check`（远程） | 退出 0：style-blocks 正常，svelte-check 0 error 0 warning，单测 2110 pass / 0 fail |
| 核心 32 份（05b × 10、35b、35c、library-management、shell-toolbar-jukebox、43e、43c-songselect-columns、smoke、local-scores、lastplayed-search、43c-layout-seams、43d、mods-bake-once、mods-score-multiplier-e2e、24b、gameplay-rate-wiring、24d、24bc、24c × 3、24e） | **195 passed**（30.5 分钟）。基线 `<pruned>` 里负载敏感的三条（D78：05b-overlay-gating:904、mods-score-multiplier-e2e:135、43c-layout-seams:129）这次都绿，D78 仍归 02c，不因一次全绿核销 |
| 43d spec 单跑（R7c 字节） | 19 passed |

本地监视进程两次被会话的后台时限或网络重置打断（核心那次远程照常跑完、日志从服务器取回；另一次 sync 阶段网络重置、整轮重跑），都没有影响远程结果。D77（43c 的 39c 回归）的两份 39c spec 不在这份清单里，状态不变、仍归 43k。

## 欠账

- 核销：**D61**（左列内容）、**D66**（页脚三槽）、**D67**（logo 开始与页脚返回）。证据即本报告各节。
- 新登记：**D74**（轮播行文字不随 u 缩放 → 43g；筛选栏字号已在 D69 → 43f 里）、**D75**（Mods 面板内部字号不随 u 缩放 → 新开 43j）。
- 评审转来的新登记：**D76**（空闲时 Esc 照官方返回 → 43f）、**D79**（Mods 浮层打开时 logo 淡出 → 43j）、**D80**（排行榜成绩列表外观 → 43i）、**D81**（无红线 BPM 回落 60 → 43i），各票票面写了「范围追加」，README 行同步。
- `audit-debts-vs-readme.py`（关票提交前跑）：A、C 两组为空；B 组只有 D42「无票」，是本票之前就有的、与 43d 无关，未动。
- 承接方为 43d 的其他行：无。按 DEBTS 规则 2 查了「下一个动该文件的票」类行：D33 涉及 24e spec 的时序余量，43d 只在该 spec 加了打开页脚 Mods 的准备步骤，没动余量与判据，不触发；D35 / D37 / D38 与本票文件无关。
- 保持未动：D69→43f、D70→43g、D71→43h、D72 / D73→43i。
