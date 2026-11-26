# 43l 报告：选歌页搜索框常驻焦点（D104），Mods 浮层打开时焦点进它的搜索框（D180），全局快捷键在输入框里的判断（D181）

**状态**：✅ 2026-10-16 关闭，核销 D104、D180、D181；新登记 D190 → 42、D191 → 02h。实现用 sonnet xhigh，分两个阶段：
- 第一阶段：只读设计，起点 `<pruned>`。
- 第二阶段：实现与验证，起点 `b8c7516`。leader 审完后又补了一轮增量：程序放进 Mods 搜索框的焦点不画环。

**证据**：[`43l-evidence/`](43l-evidence/)。
- 第一阶段设计（规则表、输入表、方案比较）：`phase1-design.md`。
- P0 探针：`p0-probe-output.json`、`p0b-probe-output.json`。
- 红绿：`case-red-green-table.txt`；原始日志 `red-baseline-spec.log.txt`、`green-spec-x3.log.txt`。
- 变异：浏览器变异 `mutation-matrix.txt`，单测变异 `unit-mutation-summary.json`，增量变异 `inc-mutation-summary.txt`。
- 回归：`regression-per-file.txt`。
- 视觉：`visual/`，3 轮加 1 轮增量，每轮的预测与读图记录都在。
- leader 的复跑在 `leader/`。

**裁定**：见票面「裁定（2026-10-16，leader，审第一阶段报告后）」和「第 4 条补充」，本报告不重述。

## 结论

### 搜索框常驻焦点（D104）

官方选歌页的搜索框是 `HoldFocus`（`FilterControl.cs:132`，语义见 `FocusedTextBox.cs:39-61,103`）。本仓在 DOM 里分四处实现，都在 `src/screens/SongSelect.svelte`，判断写成纯函数，放在 `src/screens/songSelectSearchFocus.ts`：

- **T1 入口**：有曲库时，一进选歌页就聚焦搜索框。触屏不自动聚焦，见「偏离」第 4 条。
- **T2 点击之后**：点筛选栏控件、行以后，焦点收回搜索框。拖选文字产生的 click 不抢焦点。
- **T3 下拉**：下拉的 `change` 之后收回焦点。
- **T4 按键转发**：
  - 焦点停在非文本控件上时，可打印字符和 Backspace 会先把焦点移进搜索框，按键原样落进去（不 `preventDefault`）。折叠的光标先移到末尾。
  - 以下情况不转发：按着 Ctrl、Alt 或 Meta；输入法组合中；面板、对话框或壳层浮层开着；别的文本框有焦点。

其余行为：
- **焦点环**：程序放入的「静息」焦点不画环，Tab 到达时照常画环。依据是官方 `FocusedTextBox.OnFocus` 把边框设为 0（`FocusedTextBox.cs:63-67`）。
- **面板关闭后的焦点**（Q1）：用键盘激活页脚按钮打开的，回那个按钮；其他方式打开的，回搜索框。
- **确认框**：打开时焦点移进框内，落在「取消」钮上；关掉后回搜索框。
- **Delete**（Q2）：
  - Shift+Delete 在任何焦点下都打开删除确认框，并 `preventDefault`。
  - 无修饰 Delete 在搜索框里，只在光标折叠且在末尾（含空框）、并且不在输入法组合中时才打开。
- **mod 字母热键**：只在 Mods 浮层开着时生效；按住 Ctrl、Alt 或 Meta，或者按键重复时，都不处理（`ModColumn.cs:346-351`）。
- **43h 的一处注释已改正**：获得焦点的文本框先于 `GlobalActionContainer` 收到按键（`KeyBindingContainer.cs:87-99`、`InputManager.cs:616-625`）。F2 不是文本框处理的键，所以照常落到全局动作，行为不变。

### 全局快捷键在输入框里的判断（D181）

- `src/screens/textBoxKeys.ts` 的 `focusedControlHandlesKey` 判断焦点控件自己处理哪些键，其余的交给全局动作。文本框处理的键有：会产生文字的键、输入法组合中的键，以及框架 `TextBox` 实际处理的编辑动作。编辑动作按框架 `GameHost.cs:1454-1502` 的平台绑定换算成按键组合，由 74 条表驱动单测逐行对应。
- 两个搜索框用 `data-text-box-profile` 声明各自的例外：
  - 两个框都放过 Home、End 和 Delete（`SearchTextBox.cs:21-35`）；
  - 选歌页搜索框还放过左右方向键、Shift+左右和 Shift+Delete（`FilterControl.cs:390,400-411`）。
- 改用这个函数的地方：
  - `App.svelte` 的全局快捷键；
  - `MainMenu.svelte` 的 `isEditableEventTarget`；
  - 选歌页的 `handleLibraryHotkey`、`handleModHotkey`、`clearFocusedTextInput`。
- `MainMenu.svelte` 不在派活时给的写文件范围里，但它是裁定第 5 条点名的五处之一，leader 确认改动在范围内。同一文件 `:199` 的 `hasFocusedControl()` 给闲置计时器轮询用，不判断按键，没有改。
- 38f 的全局动作分发器要用同一个函数，38f 票面已追加。

### Mods 浮层打开时焦点进它的搜索框（D180）

- 条件：设置「默认展开搜索框」为真，并且搜索框在显示。满足时，打开浮层后焦点进 `mod-panel-search`。对应官方 `ModSelectOverlay.cs:536,677-689` 与 `OsuConfigManager.cs:57`。
- 程序放进去的焦点同样不画环。官方 Mods 搜索框是 `ShearedSearchTextBox`，内部是 `InnerSearchTextBox : SearchTextBox : FocusedTextBox`，所以同样适用 `FocusedTextBox.cs:63-67`。这一处是 leader 审第二阶段时查出的，在增量轮修好。
- 按 Tab 离开搜索框后，mod 热键照常生效。

## 改动文件

- 新增：
  - `src/screens/textBoxKeys.ts`、`src/screens/textBoxKeys.test.mts`；
  - `src/screens/songSelectSearchFocus.ts`、`src/screens/songSelectSearchFocus.test.mts`；
  - `tests/43l-songselect-search-hold-focus.spec.ts`（24 条）；
  - `tests/helpers/songSelect43l.ts`。
- 修改：
  - `src/screens/SongSelect.svelte`；
  - `src/App.svelte`，只换了 `handleGlobalKeydown` 的守卫；
  - `src/screens/menu/MainMenu.svelte`，只换了 `isEditableEventTarget`。
- 放行修改的既有 spec，每处都在文件里注明「原值 → 新值 + 理由」：
  - `43d` 的 `:86`、`:129`、`:298`：鼠标打开的面板关闭后，焦点断言改为 `search-input`（Q1）。
  - `43f` 第②段：真点击改成 `.focus()`。
  - `43f` 的两条面板用例：前提断言随 D180 与 Q1 改变（票面第 4 条补充）。
  - `43j` 的 `OPTIONS-KEYS-GATE`：断言 `5` 进了搜索框，再清空。

## 偏离

1. **无修饰 Delete**：在搜索框里按条件打开确认框，是本仓对故事 197 的延伸，官方没有（裁定第 3 条）。
2. **Mods 浮层里的 Tab**：本仓是 DOM 的顺序导航，官方是在「搜索框有焦点」和「没焦点」之间切换（`ModSelectOverlay.cs:664-675`；裁定第 6 条）。
3. **确认框的焦点落点**：落在「取消」钮上，不是对话框容器；裁定第 1 条的字面是「框内」。
   - 原因：用键盘触发（Shift+Delete）时，如果程序聚焦的是容器，浏览器会给整个框画一圈默认白环。这是视觉第 2 轮查出的。
   - 本票只改了落点，没有改 `ConfirmDialog.svelte`。按钮上的白环登记为 D190，转 42。
4. **触屏的判据**：官方在屏幕键盘会盖住窗口的宿主上关掉 `HoldFocus`（`FocusedTextBox.cs:22` 的 `allowImmediateFocus`）。浏览器拿不到这个量，本仓用 `(pointer: coarse)` 近似。

## 用例与红绿

- **新 spec 24 条**：HEAD 上 24 条全红，终稿 `--repeat-each 3` 共 72/72。逐条对照见 `case-red-green-table.txt`。
- **增量**：TC18 新增 4 处静息环断言。增量前的树上红在「鼠标打开 Mods：D180 程序放入的焦点不画环」（`inc-tc18-red-preincrement.log.txt`），改后 24/24。
- **单测**：新增 93 条，总数从 2519 到 2612。

## 变异（都在 `mut-copy` 副本里）

- **浏览器变异**：42 次，加上增量的 i35–i38。每条新用例至少被一个变异打红，用例到变异的对应表在 `mutation-matrix.txt` 末尾。
- **第一次没打红、补用例后才变红的两处**：
  - m05：TC10 改成焦点停在按钮上；
  - m30：新增 TC2b。
- **预期不红的 m06p**：只去掉面板判断、保留 `inert`。这说明两层防护各自独立。
- **单测变异 u01–u16**：全部打红。其中 u16 是补了单测之后才变红的。
- **43f 第②段的判别力**由 m32 证明：m32 只打红第②段，第①段仍绿（票面第 4 条补充）。

## 回归

- **45 份 331 条**：基线 331/331，终稿 329/331。
  - 那 2 条是 43f `:554` 的面板用例，前提断言被 D180 和 Q1 改变，已放行修改。改后 43f 16/16。
  - 其余 44 份逐文件一致。
- **增量之后**：增量只改了 Mods 搜索框的样式类和状态。实现方复跑了 6 份共 92 条，全绿。
- **leader 复跑**，详情见 `leader/README.md`：
  - 新构建上的 11 份 spec，180/180 通过。

## 视觉

- 3 轮加 1 轮增量，每轮都是 1280 和 1920 两档，预测在截图之前落盘。
- 第 2 轮查出：键盘触发时确认框整圈白环，改了落点。
- 增量轮：Mods 搜索框在程序放入焦点时无环，Tab 回来时有 2px 强调色环、随斜切完整闭合。
- leader 亲自看过 `r3-1280-08b-dialog-crop.png` 和四张 `inc-*.png`。

## 没有直接证明的

- **输入法首键**：搜索框已有焦点时，CDP 组合输入落进搜索框，TC11 直接验证过。焦点停在非可编辑元素上时，首键会是拉丁字母，这一点是推理；P0b 里 CDP 在这种焦点上验不了真实输入法。
- **触屏**：只用 `hasTouch + isMobile` 模拟了 `(pointer: coarse)`，没有真机。
- **macOS 与 AltGr**：Cmd 组合和 AltGr 只有单测。
- **F1、F3 打开的路径**：两个热键都还没接线（D106 → 43m），43m 票面已追加要求。

## 交出去的

- D182（Mods 浮层里 Backspace 清空 mod）、D183（Mods 搜索框语义）→ 43u。
- D184（确认框的数字键与 Enter）、D190（确认框按钮的焦点样式）→ 42。
- Ctrl+↑/↓ 微调速率 → 22i（D128）。
- F1、F3 接线时的焦点规则 → 43m（D106）。
- 38f 的全局动作分发器用 `focusedControlHandlesKey` → 38f 票面已追加。
- 不属于本票、复跑时查出的：`39c-catch-gameplay:2425` 的种子前提从 19c 起失效 → D191 → 02h。
