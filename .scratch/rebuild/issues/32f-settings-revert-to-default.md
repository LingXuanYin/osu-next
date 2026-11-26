# 32f：设置条目的单条恢复默认（追加票）

**Status:** done

**阻塞于**：**32d**（设置页的分区与条目在它手里，同改 `SettingsScreen.svelte`）、**16e**（过渡屏右栏的条目由它建）。**性质**：功能 parity、观感 parity。**起因**：DEBTS **D379**（2026-10-30 leader 审 16e 第一阶段时开）。

## 现象

- 官方每个设置条目（`osu.Game/Overlays/Settings/SettingsItem.cs`）左侧有恢复默认按钮（`:228`）。`ShowsDefaultIndicator` 缺省为真（`:48-50`），`osu.Game` 里没有地方把它关掉。
- 按钮的行为（`osu.Game/Overlays/RevertToDefaultButton.cs`）：
  - 值不等于缺省时显示；
  - 设置被禁用时淡到 0.2；
  - 点了恢复缺省（`:82-83`、`:120-137`）。
- 过渡屏右栏的滑条与开关继承同一个基类（`osu.Game/Screens/Play/PlayerSettings/PlayerSliderBar.cs:13`、`PlayerCheckbox.cs:12`），所以右栏也有。
- 本仓设置页没有这个按钮，`lane/32d` 里也没有。spec 只有改键的「恢复默认」（故事 323），没有设置条目的。

## 要建什么

开工时先只读出规则表（`file:line`），再定分段：
- 外观、位置、显隐与禁用、过渡时长与缓动；
- 点击与悬停的反馈；
- `SettingsRevertToDefaultButton.cs` 与 `RevertToDefaultButton.cs` 的分工。

## 约束

- 设置页与过渡屏右栏用同一个实现。
- 图标与音效素材自绘：指向资源包的名字不抄。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/32f/`。[brief](../lane-reports-2026-10-01/32f-evidence/seg1-brief.md)。
- 实现仍排在 32d 之后（同改 `SettingsScreen.svelte`）；先出规则表，等 32d 并入后直接开工。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [32f-evidence/seg1/](../lane-reports-2026-10-01/32f-evidence/seg1/)：`notes-01-official.txt`（规则表）、`notes-02-local.txt`（本仓现状）、`notes-03-design.txt`（设计与分段）。

**leader 读官方原文核过的**
- 官方有两种按钮，票面「现象」只写了一种：
  - 设置页：`osu.Game/Overlays/Settings/Sections` 下的条目都是 `new SettingsItemV2(...)`（102 处），没有一处用旧的 `SettingsSlider`、`SettingsCheckbox`。按钮是 `SettingsRevertToDefaultButton`（`SettingsItemV2.cs:55`），叠在控件右上角。
  - 过渡屏右栏：`PlayerSliderBar`、`PlayerCheckbox` 继承 `SettingsSlider`、`SettingsCheckbox`，走旧的 `SettingsItem` 与 `RevertToDefaultButton`，按钮在条目左侧。
- 设置页的按钮：不等于缺省、而且没禁用才显示（`SettingsItemV2.cs:92`），所以禁用就隐藏。显示时向右移到 `WIDTH − 10` = 18（`SettingsRevertToDefaultButton.cs:18`、`:82-85`，200 ms，`OutElasticQuarter`）；隐藏时 120 ms `OutExpo` 移回 0，再淡出（`:87-90`）。
- 右栏的按钮：等于缺省淡到 0；禁用淡到 0.2；其余淡到 1，同时图标从 150° 转回、从 0.7 放大回 1（`RevertToDefaultButton.cs:114-137`，淡入淡出 200 ms，图标 400 ms，都是 `OutQuint`）。点击只在没禁用时恢复缺省（`:83`）。
- 改键：
  - 每行的恢复按钮在整行等于缺省时隐藏（`KeyBindingRow.cs:255-261`）；
  - 恢复时逐个槽位走冲突检查（`:264-277`、`:561-580`）；
  - 分类的「全部恢复」按钮，不是所有行都等于缺省时才可点（`KeyBindingsSubsection.cs:62-85`）。spec 故事 323 写了「当前整个分类」，本仓没有这个按钮。
- 禁用的实例：官方 taiko 的「命中动画」关掉时，「随倍速调整命中动画」被禁用（`fetched-fc819e0` 的 `TaikoSettingsSubsection.cs`；spec 故事 52）。这两个设置键由 18b 加（18b 票面「第一阶段审查」第 7 条）。

**接受**：规则表、本仓现状、文件重叠的普查。票面「现象」的三处订正（笔记 01 §10）接受：
- 「左侧」只对右栏成立；
- 「禁用淡到 0.2」只对右栏成立，设置页禁用就隐藏；
- 分类级的恢复是另一个控件。

**裁定**（实现方提的六个问题）
1. **一个纯函数模块，两种样式**：等于缺省的判定、显示状态、过渡都放在一个新模块里，按 `settings` / `player` 两种样式分支；Svelte 组件也只写一个，带样式参数。官方两种几何与禁用行为确实不同，这里照官方各写一支，判定与点击只有一份。
2. **禁用**：判定与过渡在段 A 做，有单测。端到端在段 B 做，用 18b 加的那两个 taiko 设置。段 B 本来就要等 18b 并入，不另开欠账。
3. **悬停与点击的音效**：本票不做。界面音效统一归 44（它的「要建什么」第 2 条：按钮的悬停与点击），登记 **D382** → 44，写明这个按钮挂的是 `HoverClickSounds`。
4. **改键行**：换成同一个组件、照官方语义（整行等于缺省才隐藏，恢复走冲突检查）；分类的「全部恢复」也在本票做，补上故事 323 的后半句。放段 D，等 32d 的改键子面板（D304）并入。登记 **D383** → 32f 段 D。
5. **精度**：不用一个常量，每个数值设置用官方声明的 `Precision`。判定函数把精度当参数。精度表在段 A 先列进笔记，段 B 加进 `schema.ts` 的设置定义，只写这一处。理由：32d、18b 都在改 `schema.ts`，现在加会冲突。
6. **图标**：官方用的是字族名加码位（FontAwesome 的 Undo），照 `CLAUDE.md` 的版权判据不抄，自绘 SVG。音效同理，见第 3 条。

**分段**
- **A**（现在，不开浏览器，只加新文件）：纯函数模块与单测。[brief](../lane-reports-2026-10-01/32f-evidence/segA-brief.md)。`lane/32f` 起于记下本节的那次提交。
- **B**（等 32d 2b、18b 并入；开浏览器）：
  - 组件，用 impeccable，视觉循环至少三轮；
  - 设置页接线，包括皮肤的三个开关；
  - 精度进 `schema.ts`；
  - 端到端与拔线，包括禁用。
- **C**（等 16e 段 2、37b 段 C、16d 段 3）：过渡屏右栏用 `player` 样式。
- **D**（等 32d 的改键子面板）：改键行与分类的「全部恢复」（D383）。

## 段 A 审查（2026-10-30，leader）

提交 `9c8cecea`（`lane/32f`），只加两个新文件：`src/settings/revertToDefault.ts`、`revertToDefault.test.mts`。证据入库在 [32f-evidence/segA/](../lane-reports-2026-10-01/32f-evidence/segA/)：
- `rules.txt`：R1–R41，逐条带官方 file:line；
- `precision-table.txt`：本仓 6 个数值设置的官方 Precision（都是 0.01），段 B 写进 `schema.ts`；
- `mutations.txt`：第一轮 M1–M5、修复轮 M1–M7 的 diff 与原始输出；
- `red-01-run.txt` / `a2-red-01-run.txt`：实现前先红。

**第一轮**（12 条单测）：判定、两种样式的显示状态、过渡曲线都对，但过渡总从固定起点算。官方变换被打断时从当前值接着走（framework `TargetGroupingTransformTracker.cs:121-157`），按钮在显示动画中途又被隐藏时，本仓会先跳回 18 再收。leader 出修复轮 A2。

**修复轮 A2**（18 条）：
- `settingsRevertFrame(target, elapsedMs, fromX)`、`playerRevertAlpha(from, to, …)`、`playerHoverTransform(from, hovered, disabled, …)` 都从调用方给的当前值起算；
- 悬停放大 1.2、旋转 −40°，离开 100 ms 回原样（`RevertToDefaultButton.cs:139-153`）；
- 实现方给 `hoverColourProgress` 多加了 `fromProgress` 参数，理由同上（换色中途反向）。接受。

**leader 复核**
- 在 `lane/32f` 上复跑 `node --test src/settings/revertToDefault.test.mts`：18/18。
- 读了 `settingsRevertFrame` 与 `playerHoverTransform` 的实现，与 A2 的要求一致。
- 拔线 M1–M7：精度判定、禁用即隐藏、右栏禁用 0.2、显示曲线、「全部恢复」用 every、悬停放大、过渡起点，各至少红一条。
- `tsc -p tsconfig.unit.json` exit 0。实现方的 `npx tsc` 一次段错误（exit 139，没有 TS 错误），改用 `node node_modules/typescript/bin/tsc` 重跑（`a2-final2-tsc-unit-direct.txt`）。

**未做**：并入集成分支与合并后的 `npm run check` 放到门禁跑完之后，避免和门禁抢 CPU。段 B–D 的等待条件不变。

## 段 A并入（2026-10-30，leader）

- 全量门禁跑完之后并入集成分支：合并提交 `6034746d`（`lane/32f` = `9c8cecea`，无冲突）。同一批还并了 32f 段 A、20h 段 2、20j 段 A，三者都只加纯函数与单测。
- 合并态（`3ce77029`）检查链退出 0，单测 5130/5130。日志在 [merge-2026-10-30/check-20c00417.txt](../lane-reports-2026-10-01/merge-2026-10-30/check-20c00417.txt)。
- 「恢复缺省」的纯函数还没有调用方，段 B 起接线（顺序见 README 本行）。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：Q8（官方有的先做到）：官方每个设置条目都带恢复默认按钮。spec 故事 323 只覆盖改键的「恢复默认」，单条设置条目的恢复默认在 spec 里没有故事，本票主体不挂在 323 上；其中改键行与分类「全部恢复」补的是 323 后半句。已核官方 `RevertToDefaultButton.cs`、`SettingsItemV2.cs`、`SettingsRevertToDefaultButton.cs`、`KeyBindingRow.cs`（`RestoreDefaults`）、`KeyBindingsSubsection.cs`（分类重置）。

## Agent Brief

**Category:** enhancement
**Summary:** 设置页每个可恢复默认的条目带单条「恢复默认」按钮，过渡屏右栏（与 16e 共用）用同一个实现；改键行与分类「全部恢复」照官方。

**Current behavior:**
- 纯函数模块 `revertToDefault`（等于缺省的判定、两种样式的显示状态、过渡曲线，18 条单测）已并入集成分支：`lane/32f` = 9c8cecea，相对集成分支 ahead 0、behind 150，完全并入，origin 上没有该分支。**它没有任何产品调用方**，只被自己的单测引用。
- 设置页没有任何条目恢复默认按钮；设置定义里没有数值设置的精度字段。改键页每个动作有一个常驻的「恢复默认」按钮（`keybinds-reset-action`），不检查冲突，也没有分类级的「全部恢复」。过渡屏右栏的滑条与开关没有恢复按钮。官方用来演示「禁用」的 taiko「随倍速调整命中动画」子项，本站还不存在（18b 在制）。
- 依赖的在制工作：设置页条目所在的分区与改键子面板在 32d（`lane/32d` = c3524ae7，ahead 1、behind 316，同改设置屏）；过渡屏右栏由 16e（无 lane 分支）、37b（`lane/37b` = 83e9b512）、16d（`lane/16d` = 992a0574）在制；taiko 子项由 18b（`lane/18b` = d9343cf5）在制。接线要在对应部分并入集成分支之后做，开工前以集成分支最新提交为底。

**Desired behavior:**
1. **设置页**（官方 `SettingsItemV2` 与 `SettingsRevertToDefaultButton`；官方设置页的条目全部是 V2）。每个条目的控件右上角有恢复按钮：只在「值不等于缺省，且条目启用」时显示，条目被禁用时按钮隐藏；显示时向右移到 18（`WIDTH − 10`，宽 28），200 ms OutElasticQuarter；隐藏时 120 ms OutExpo 移回 0，再淡出。点击把值设回缺省。
2. **过渡屏右栏**（官方 `PlayerSliderBar`、`PlayerCheckbox` 继承旧的 `SettingsItem` 与 `RevertToDefaultButton`）。按钮在条目左侧：值等于缺省时淡到 0，禁用时淡到 0.2，其余淡到 1，淡入淡出 200 ms OutQuint，显示时图标从 150° 转回 0、从 0.7 放大回 1（400 ms OutQuint）；悬停时放大到 1.2（300 ms OutQuint）、图标转到 −40°（500 ms OutQuint），离开 100 ms 回原样。点击只在未禁用时恢复缺省。
3. **同一个实现**：判定与点击只有一份，组件只写一个，带样式参数 `settings` / `player`，两种样式的几何与禁用行为照官方各一支。接上已并入的 `revertToDefault` 纯函数（它是判定与过渡的唯一出处）。
4. **精度**：数值设置判定「等于缺省」用官方声明的 `Precision`（本站现有 6 个数值设置都是 0.01）；精度只在设置定义里声明一处，按钮的判定读它。
5. **禁用联动**：被禁用的条目按上面各自的样式处理（设置页隐藏、右栏淡到 0.2）。实例：taiko「命中动画」关掉时「随倍速调整命中动画」被禁用（spec 故事 52），用 18b 加的那两个设置键验证。
6. **改键行与分类全部恢复**（官方 `KeyBindingRow`、`KeyBindingsSubsection`，补 spec 故事 323 的后半句「当前整个分类」）。每行的恢复按钮在整行等于缺省时隐藏；单行恢复时逐个槽位走与手动改键同一条持久化路径（官方 `RestoreDefaults`，带 restoringDefaults 标记）；分类「全部恢复」按钮在所有行都等于缺省时不可点，否则可点，点击直接按默认值写回、不触发冲突处理（官方注释明说不用逐行 `RestoreDefaults`，以免中途触发绑定冲突）。改键行换成同一个按钮组件。
7. 图标自绘（官方是字体图标名加码位，照素材边界不抄）。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `revertToDefault` 模块（已并入）：`settingsRevertFrame`、`playerRevertAlpha`、`playerHoverTransform`、等于缺省的判定；把精度当参数。
- 设置定义（`schema`）：数值设置新增精度字段，只在这里写一处。
- 共用的恢复默认按钮组件：样式参数 `settings` / `player`；设置页、右栏、改键行共用。
- 改键页的 `keybinds-reset-action` data-testid 与 `clearOverride`：改键行换成新组件后保留或迁移测试 id。
- 实现方式：用 /tdd；断言落在 spec「Testing Decisions」所说的契约上（纯函数输出、DOM 结构与计算样式），不戳内部状态；打开页面的用例收集 console error 与 pageerror 并断言为空。

**Acceptance criteria:**
- [ ] 设置页：改动一个条目的值，恢复按钮出现；点击后值回到缺省、按钮隐藏；值等于缺省时不显示。
- [ ] 数值设置：与缺省相差不到精度（0.01）时视为缺省，按钮不显示；精度只在设置定义里声明一处。
- [ ] 条目被禁用时，设置页的按钮隐藏，过渡屏右栏的按钮淡到 0.2 且点击无效（用 taiko 子项做端到端）。
- [ ] 设置页按钮显示与隐藏的位移、时长、缓动在过渡中段取样与官方一致；右栏按钮的淡入淡出、图标旋转与缩放、悬停放大与旋转与官方一致。
- [ ] 过渡屏右栏的滑条与开关使用同一个按钮组件与同一份判定；改动右栏的值，恢复按钮出现，点击后回到缺省。
- [ ] 既有的设置页、改键页、过渡屏用例仍通过；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图；界面部分用 impeccable。

**Out of scope:**
- 恢复按钮的悬停与点击音效：样本与播放归 44（D382；官方这个按钮挂的是 `HoverClickSounds`）；44 已并入时，本票落地时把按钮接上 44 的挂载接口，44 后并入则由 44 接。
- 设置页的分区与条目搭建、改键子面板的搭建（32d）；过渡屏右栏条目的搭建（16e）。
- 改键 UI 的「新增绑定」按钮（Q15：官方没有，只有 Cancel、Clear、Revert-to-default）。

承接 DEBTS：D379、D383

- 2026-11-11 leader 关票：并入集成分支 `5737609f`。impl/32f 9298d964（中途一次 API 499 后续跑收尾）；leader 在合并树上 npm run check 8295/8295。实现方：32f spec 12/12（--gpu，合并后重建）；视觉三轮（r1 图标太小、悬停看不出 → r2 修；r2 焦点环被底色层盖住（像素比对证实）→ r3 改画在 ::after）；impeccable detect --json 五文件 []。先红：判定、状态机、精度、planRowRestore 单测接缝取得；SettingsScreen / KeybindsPanel / LoaderSettingsGroups 接线只由端到端覆盖。右栏禁用路径无实例可测，只有单测。D382（悬停与点击音）留 44。范围外列入待开 needs-triage：25d 回放分析组未挂恢复钮；640 宽下滚动速度行数值被裁；一行多个槽位冲突只有第一个进对话框；按钮可 Tab（官方 Clickable 不进 Tab 序）。
