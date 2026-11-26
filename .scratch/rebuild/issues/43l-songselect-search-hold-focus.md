# 43l：选歌页搜索框常驻焦点（随处打字即筛选）（追加票）

**Status:** done

**阻塞**：**43j**（同一文件 `src/screens/SongSelect.svelte`，必须串行；排在选歌页串行链末尾）。
**性质**：功能 parity（键盘交互）。**起因**：DEBTS **D104**（2026-10-14 leader 审 43f 的 Esc 时查出）。

## 现象

官方选歌页的搜索框始终占着焦点，玩家在选歌页任何时候直接打字就是在搜索。本仓的搜索框是普通 `<input>`：点过排序、分组之后焦点就留在那个控件上，再打字不会进搜索框。全仓没有任何地方把焦点交还给搜索框（`src/screens/SongSelect.svelte` 里只有页脚面板相关的 `focus()` 调用）。

## 官方（`pinned-b11b274d`；实现方开工时逐行亲验）

- `osu.Game/Screens/Select/FilterControl.cs:132`：选歌页的搜索框 `HoldFocus = true`。
- `osu.Game/Graphics/UserInterface/FocusedTextBox.cs:39-61`：`HoldFocus` 的语义（含 `:61` `HandleNonPositionalInput => HoldFocus || …`）；`:103` `RequestsFocus => HoldFocus`。
- 后果之一已由 43f 落地：官方的 `!HasFocus` 出口（`FocusedTextBox.cs:84`）在选歌页不会走到，所以本仓空闲态 Esc 不看 DOM 焦点，搜索框有字就先清空（43f 票面「裁定（2026-10-14，leader）：Esc」）。

## 要建什么

1. 官方规则表：`HoldFocus` 何时让出焦点（页脚面板、Mods 浮层、对话框、其他文本框），何时收回；逐条带 `file:line`。
2. 本仓等价物：选歌页空闲时，可打印字符（含输入法组合输入）进入搜索框并筛选，Backspace 同理。要考虑 DOM 与官方焦点模型的不同：
   - Tab 键盘导航与焦点环必须保留（43f 已在筛选栏控件上验证过 Tab 顺序与焦点环）；
   - 页脚面板、Mods 浮层、对话框、其他文本框打开或获得焦点时，不得抢它们的按键；
   - 快捷键（页脚 F1–F3 一类）不得被吞掉。
   先列「按键 × 焦点所在 × 打开的面板」的输入表，再定行为。
3. 不改筛选逻辑；Esc 行为以 43f 的裁定为准，不得回退。

## 验收条件

1. 规则表逐条带出处；输入表覆盖非目标情形（面板打开、其他输入框、输入法组合中、修饰键组合）。
2. 新 spec：焦点在筛选栏控件上时直接打字，进入搜索框并筛选；面板打开、焦点在其他文本框时不进；Tab 导航不受影响。每条都有拔线对照，必须红。
3. 回归：43f 的 spec、43d（页脚面板）、全部按 Esc 的选歌页 spec；`npm run check` 退出 0。

## 裁定（2026-10-16，leader，审第一阶段报告后）

第一阶段报告全文在 [`43l-evidence/phase1-design.md`](../lane-reports-2026-10-01/43l-evidence/phase1-design.md)，下文的 O、T、D-、TC、M 编号都指那份报告。leader 回源头核过：
- 框架：`FocusedOverlayContainer.cs:23-26`、`InputManager.cs:506-507,616-625,1085-1096`、`GameHost.cs:1454` 起的平台按键绑定；
- 游戏：`FocusedTextBox.cs:39-61,103`、`SearchTextBox.cs:21-35,37-49,67-74`、`SongSelect.cs:1047-1051,1061-1079`、`ModSelectOverlay.cs:189-193,262-280,536,601-610,612-631,664-675,677-689`、`ModColumn.cs:346-351`、`PopupDialog.cs:282-301`、`DialogOverlay.cs:136-153`、`OsuConfigManager.cs:57`、`GlobalActionContainer.cs:102,216-218`。

1. **认可设计 (c)。**
   - 包括 T1 入口聚焦、T2 点击落定、T3 `<select>` 的 `change`、T4 keydown 转发。
   - 静息焦点不画焦点环（D-9），这条要走三轮视觉验证。
   - 确认框打开时焦点移进框内。
   - 壳层浮层探针只是 D109 落地前的权宜。
   - 第二阶段先跑 P0 探针。如果在 Playwright 的键盘注入下，T4 的首字符落不进新焦点，就改用报告里的退路：`preventDefault`，再 `setRangeText` 并派发 `input`。报告里写明最后用的是哪条，附上探针的原始输出。

2. **Q1：面板关闭后焦点去哪，看打开方式，不看关闭方式。**
   - **在页脚按钮上用键盘激活打开**（焦点在按钮上时按 Enter 或 Space）：关闭后焦点回这个按钮。
     - 怎么判断键盘激活（例如 `click` 的 `pointerType` 为空），以 P0 实测为准。
     - 依据：WAI-ARIA APG 的对话框模式，关闭后焦点回到调起它的元素。这就是 D-4，只为 Tab 导航这条 DOM 独有的到达方式保留。
     - 如果触发按钮已经不在页面上，就回打开这个面板的页脚按钮。
   - **其余打开方式**（鼠标或笔点击、F1–F3 热键、程序打开）：关闭后焦点回搜索框。
     - 依据：官方面板隐藏时调 `ChangeFocus(null)`（框架 `FocusedOverlayContainer.cs:23-26`）。下一帧 `InputManager.cs:506-507` 把焦点交给最上层 `RequestsFocus` 的 drawable，也就是 `HoldFocus` 的搜索框（`FocusedTextBox.cs:103`）。
   - 关闭方式（Esc、再按一次按钮、页脚返回、点面板外）不影响去向。
   - 理由：
     - 官方只有指针和热键两种打开方式，这两种照官方，关闭后输入法的首键不会漏。D-6 只剩键盘激活这一条路径。
     - 键盘用户也不会丢掉 Tab 的位置。
   - 后果：
     - 43d 的 `:86`、`:129`、`:298` 三处都是用鼠标打开的，改为断言搜索框是焦点。
     - TC13 拆成两条：鼠标打开回搜索框，键盘打开回触发按钮。
     - 变异把两个分支互换，两条都要变红。

3. **Q2：Delete 照报告的建议。**
   - **Shift+Delete** 在任何焦点下都打开删除谱面集的确认框，搜索框里也一样。
     - 依据：官方 `SongSelect.cs:1061-1079`；`SearchTextBox.cs:67-74` 让 Shift+Delete 穿过搜索框；官方测试 `osu.Game.Tests/Visual/SongSelect/TestSceneSongSelect.cs:150-170`（`TestDeleteHotkey`）在搜索框持焦的选歌页按 Shift+Delete，断言弹出删除框。
     - 框架同时把 Shift+Delete 绑成了 `PlatformAction.Cut`（`GameHost.cs:1459`）。在 Windows 桌面上，搜索框里有选区时，官方先剪切还是先删，读码定不了。本仓以官方测试为准：一律打开删除框，并且 `preventDefault`，免得原生的剪切同时改动搜索框。
   - **无修饰 Delete**：
     - 目标不是输入框时，照旧打开确认框（故事 197，`spec.md:901`）。
     - 在搜索框里，必须同时满足三条才打开确认框，否则走原生：选区折叠、光标在末尾（含空框）、不在输入法组合中。这是本仓对故事 197 的延伸，官方没有，报告里列为偏离。
     - 在其他文本框里一律走原生。

4. **Q3：放行修改以下既有 spec。** 每处都按「原值 → 新值 + 理由」写进文件注释和报告。
   - `tests/43f-songselect-filter-controls.spec.ts` 第②段：真点击改成 `.focus()`。
   - `tests/43j-songselect-mods-panel.spec.ts` 的 `OPTIONS-KEYS-GATE`：断言 `5` 进了搜索框，然后清空。
   - `tests/43d-songselect-details.spec.ts` 的 `:86`、`:129`、`:298`：见第 2 条。

   回归里如果出现别的翻转，先停下来回报 leader，不要自己改。

5. **Q4：全局快捷键在输入框里失效（D181，并入本票）。**
   - 问题：`App.svelte` 的 `handleGlobalKeydown` 遇到 INPUT、TEXTAREA、SELECT 目标就整体返回。搜索框常驻焦点以后，选歌页上的 Ctrl+T 等全局动作就会失效。这条回归是本票引入的，所以由本票修。
   - 规则照官方：文本框只截下它自己处理的键，其余的交给全局动作（O13、O15）。文本框处理的键：
     - 会产生文字的键，即无修饰或只按 Shift 的键；
     - 输入法组合中的键；
     - 框架 `TextBox` 的 `OnPressed(PlatformAction)` 实际处理的那些编辑动作。要逐条列出来，并按 `GameHost.cs:1454` 起的绑定换算成按键组合。
   - Ctrl+T 在框架里绑的是 `TabNew`，`TextBox` 不处理，所以它照常进 `ToggleToolbar`（`GlobalActionContainer.cs:102`）。
   - 写成纯函数，配表驱动的单测。选歌页自己的屏幕级热键也用这个函数判断。报告列出的五处判断各写各的（`App.svelte:236`、`SongSelect.svelte:1336,1612,1836`、`MainMenu.svelte:236-244`），都统一到它。
   - 第二阶段在 38g 关票后开工，那时 `App.svelte` 已经不归 38g。
   - 端到端：搜索框是焦点时，Ctrl+T 能切换工具栏。变异恢复原来的整体守卫，这条必须变红。
   - 38f 票面已追加：全局动作分发器不得照抄整体守卫，要用 D181 的这个函数。

6. **Mods 浮层打开时，焦点进它自己的搜索框（D180，并入本票）。**
   - 官方：打开浮层时调 `setTextBoxFocus(textSearchStartsActive.Value)`（`ModSelectOverlay.cs:536,677-689`），这个设置默认为 `true`（`OsuConfigManager.cs:57`）。这就是故事 182 说的「一进面板……可以直接打字筛选」。
   - 本仓：只显示搜索框，焦点放在关闭钮上（第一阶段时在 `SongSelect.svelte:1744-1754`），打的字被 mod 热键吃掉。
   - 本票要做：设置为真并且搜索框在显示时，打开 Mods 浮层后焦点进 `mod-panel-search`。
   - 按 Tab 离开搜索框后，热键照常生效。官方的 Tab 是在「搜索框有焦点」和「搜索框没焦点」之间切换（`:664-675`）；DOM 里 Tab 是顺序导航，效果同样是离开搜索框。报告里记为偏离。
   - 后果：本票 TC10「Mods 开时仍切 mod」要先让焦点离开 Mods 搜索框，再按热键。
   - 新用例：
     - 用鼠标和 F1 各打开一次：`mod-panel-search` 是焦点，打字能筛选 mod。
     - 把「默认展开搜索框」关掉再打开：焦点不进搜索框。
     - 变异去掉打开时的聚焦，必须变红。
   - 搜索框常显和 Enter 的语义不在本票，见第 8 条的 D183。

7. **认可收窄 `handleModHotkey`。**
   - 只在 `footerPanel === 'mods'` 时生效（`ModColumn.cs:346-351`，mod 热键只存在于浮层里）。
   - 同时补上官方 `:348-349` 的条件：按住 Ctrl、Alt、Meta，或者是按键重复，都不处理。
   - leader 查过，既有 spec 里按 mod 热键的用例都是在 Mods 打开以后按的，收窄不影响它们。

8. **以下转给别的票，本票不做。**
   - **D182**：`deselectAllMods`（Backspace，`GlobalActionContainer.cs:216`、`ModSelectOverlay.cs:601-610`），转 43u。
   - **`increaseModSpeed` / `decreaseModSpeed`**（Ctrl+↑/↓，`SongSelect.cs:1047-1051`）：已经由 D128 交给 22i。
     - D128 写了「选歌页也没有微调 DT/HT 速率的快捷键」，22i 的票面也列了故事 209，只是没点这两个动作的名字。报告按动作名去查，所以没查到。
     - 不另登记，只在 22i 票面补了指向改键表登记的指针。
   - **D183**：Mods 搜索框的官方语义，转 43u。
     - 官方：搜索框常显（`:189-193`），设置只决定打开时聚不聚焦。有搜索词时预选第一个匹配项（`:262-280`）。按 Enter：有搜索词就切换预选的那个 mod 并全选搜索词，没有搜索词就关闭浮层（`:612-631`）。
     - 本仓：把这个设置做成了显示开关，Enter 也没有处理。
   - **D184**：确认框的数字键 1–9 与 Enter（`PopupDialog.cs:282-301`、`DialogOverlay.cs:136-153`），转 42。

9. **其他。**
   - **43h 的一条注释**写着「`GlobalActionContainer` 先于获得焦点的文本框处理按键」。第二阶段先核框架 `KeyBindingContainer` 的 `Prioritised` 和 `InputManager.cs:616-625`，确认这句有误再改。核实不了就不改，在报告里列出来。
   - **第一阶段的临时副本**：放在系统 `/tmp` 的 12 个提取副本（`im.cs mbem.cs tb.cs kbc.cs cd.cs dr.cs dd.cs ss.cs mso.cs car.cs sfb.cs sf.cs`），第二阶段一开始就按完整路径逐个删掉。
   - **写文件范围**：在派活时给的范围之外，再加上：
     - `src/App.svelte`，只动这条守卫；
     - 第 5 条的新纯函数模块及其单测；
     - 第 4 条点名的那几处既有 spec。
   - **回归清单**是三部分的并集：
     - 43j 终稿的 40 份；
     - 报告 R4 最小清单里不在这 40 份中的文件；
     - 所有按了全局快捷键的 spec（grep `Control+`、`Meta+`）。

     基线取第二阶段开工时的 HEAD，撤掉本票的文件。
   - **运行计划**：报告 §6 的 R1–R6 照做。超过约 9 分钟的运行放后台任务，用有界轮询看日志。
   - **开工时间**：第二阶段等 38g 关票后放行。

### 第 4 条补充（2026-10-16，leader，审第二阶段回归时）

43l 的终稿回归里，`tests/43f-songselect-filter-controls.spec.ts` 约 `:554` 的「Mods / Options 面板打开 + 搜索框有文字」两条用例翻转了。这两处都不在第 4 条的放行清单里，现放行修改它们的前提断言。补丁见 `43l-evidence/43f-proposed-edit.diff.txt`。

- **Mods**：打开后焦点在 `mod-panel-search`，并且框是空的。原因是第 6 条（D180）。空框不会被 `clearFocusedTextInput` 清掉，所以第一发 Esc 仍然只关面板。
- **Options**：鼠标打开的面板关闭后，焦点回搜索框。原因是第 2 条（Q1）。
- 两条用例的 Esc 语义都不变：面板先关，文字不动；第二发清文字；第三发回主菜单。
- **判别力有一处损失，记在这里**：第二发 Esc 时焦点已经在搜索框里，而这个框是 `type="search"`，浏览器原生的 Esc 也会清空它。所以这一发 Esc 区分不了「本仓的空闲态清空」和「原生清空」。
  - D76-1b「Esc 不看 DOM 焦点」改由 43f 第②段守住：焦点用 `.focus()` 停在 `sort-direction` 上。
  - 第二阶段的变异里，必须有一组去掉空闲态清空，并且打红第②段。

## 关票（2026-10-16）

[报告](../lane-reports-2026-10-01/43l-report.md)、[证据](../lane-reports-2026-10-01/43l-evidence/)。D104、D180、D181 核销；新登记 D190 → 42。

- 验收 1：规则表与输入表在第一阶段报告 `43l-evidence/phase1-design.md`。
- 验收 2：新 spec 24 条，在 HEAD 上全红，终稿 `--repeat-each 3` 共 72/72。每条至少被一组浏览器变异打红，见 `mutation-matrix.txt`。
- 验收 3：回归 45 份 331 条，基线 331/331。终稿除放行修改的 43f 两条外逐文件一致，43f 改后 16/16。`npm run check` 退出 0。
- 裁定第 1–9 条的落地情况见报告。偏离 4 条见报告「偏离」：搜索框里无修饰 Delete、Mods 浮层里的 Tab、确认框的焦点落点、触屏判据。
- `MainMenu.svelte` 不在派活时的写文件范围里，但它是第 5 条点名的五处之一，leader 确认在范围内。
- leader 在新构建上复跑 11 份 spec，180/180；补跑查出的 `39c-catch-gameplay:2425` 与本票无关（D191 → 02h）。见 `43l-evidence/leader/README.md`。
