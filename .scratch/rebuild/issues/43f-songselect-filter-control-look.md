# 43f：选歌页筛选栏外观 → 官方 `FilterControl`（追加票）

**Status:** done

**阻塞**：**43d**（同一文件 `src/screens/SongSelect.svelte`，必须串行；43d 改详情列与页脚，本票只动右列顶部的筛选栏）。
**状态**：✅ 2026-10-14 关票（[关票报告](../lane-reports-2026-10-01/43f-report.md)）。
**性质**：观感 parity（外观层）。**起因**：DEBTS **D69**（2026-10-06 43c 看图发现，leader 核实）。

## 现象

43c 把筛选栏移进右列、固定为三行（结构照官方），但**控件本身仍是浏览器默认样式**：
- 外观：原生下拉框、普通按钮，没有斜切，也没有统一的控件高度。

## 官方（实现方开工时先亲读并列规则表）

`osu.Game/Screens/Select/FilterControl.cs:108-201`（`pinned-b11b274d`）：
- `WedgeBackground`（水平镜像）上的竖向 `FillFlow`，行距 5；
- 第 1 行：`SongSelectSearchTextBox`（`Shear = -OsuGame.SHEAR`）；
- 第 2 行：`DifficultyRangeSlider` + `ShearedToggleButton`（显示转谱），高 30；
- 第 3 行：`ShearedDropdown<SortMode>` / `GroupModeDropdown` / `CollectionDropdown`，列宽 `maxSize: 180`、间距 5，高 30。

## 要建什么

1. 官方规则表：控件种类、高度、间距、字号、斜切，逐行带 `file:line`。
2. 把本仓控件统一成官方的**控件语言**：同一字号、同一控件高度、斜切。每个控件写明对应的官方控件，或「无官方对应，理由」。
3. 素材边界照 `CLAUDE.md`：不引用 `ppy.osu.Game.Resources` 的任何名字；色值本仓自选。
4. 不改筛选逻辑；固定行成员以**43d 完成后的已验收基线**为准。43d 会按 D66 把随机入口移到页脚，因此不得照抄 43c 的第三行随机按钮，也不得把旧 W 当成当前基线。开工先列 43d 后的行成员表，保持其归属；若为控件外观必须改成员，先列原值 → 新值与官方出处交 leader 裁定。43c 的历史成员是：1 = 搜索；2 = 排序、方向、分组。

## 验收条件

1. 规则表逐行带出处；每个「无官方对应」的控件写明理由。
2. 视觉循环 ≥ 3 轮，预测先落盘，PNG 留在 `.tmp/<槽位>-shots/`，看图记录与文本证据入 `.scratch/rebuild/lane-reports-2026-10-01/43f-*`（2026-10-13 leader 改：`/<agent-pool>/shared` 已随云端停用），每轮写看图记录。
3. 新 spec：同一行内所有控件的字号与高度一致（正期望断言）；拔线必须红。
4. 以 43d 完成后重定的 W / C4 断言为回归基线并保持绿；回归至少同 43c 的 20 份清单，开工核对 43d 新增接缝；改动的既有断言列「原值 → 新值 + 理由」。
5. `npm run check` 退出 0。

## 2026-10-06 接续订正（leader，Codex advisor 只读审查）

原要求把随机按钮固定在第三行，与本票阻塞方43d把random移入页脚相冲突。上文已改成以43d交付后的固定行与W/C4为准；此订正不要求43c提前做43d，也不改变当前43c的云端被测字节。

## 范围追加（2026-10-07，DEBTS D76，由 43d 对抗性核实转来）

选歌页的 Esc 照官方 `GlobalAction.Back`：搜索框有焦点且有文字时先清空文字（`osu.Game/Graphics/UserInterface/FocusedTextBox.cs:79-97`），否则退出选歌页（与页脚返回同一路径，`SongSelect.svelte` 的 `handleFooterBack`；页脚面板打开时的 Esc 已由 43d 处理，不要改）。动手前先列出所有在游玩里按 Esc 的 spec（`grep -rln Escape tests/`），确认退出游玩回到选歌页后不会被同一次按键或按键重复连带退出到主菜单；端到端：搜索框有字时 Esc 只清空、空时 Esc 回主菜单，拔线必红。

## 裁定（2026-10-13，leader）：字号

「同一字号」按验收第 3 条理解为**同一行内**一致（高度同样按行分：搜索框 54，其余 30）。依据官方值（`pinned-b11b274d`）：

- **第 1 行（搜索框）照官方**：
  - 输入字符 20（`osu.Game/Graphics/UserInterface/ShearedSearchTextBox.cs:144-147`；`ShearedFilterTextBox` 的 `InnerFilterTextBox` 没有覆写它）。
  - 占位文字 21，是推出来的值，不是常数：`:118` 写的是 `size: FontSize`；框架 `osu.Framework/Graphics/UserInterface/TextBox.cs:917-920`（`pinned-framework-2026.629.0`）里 `FontSize = TextContainer.DrawSize.Y`，`:643` 每次布局都把占位文字重设成它；`OsuTextBox.cs:76` 设 `TextContainer.Height = 0.5f`，`ShearedFilterTextBox.cs:49` 再乘 42/54。所以占位字号 = 0.5 × (54 − 12) = 21。
  - 本仓的提示文案比官方长，1024 宽下会被输入框截断（用 16 时就已经在截）；文案不归本票，不改。
  - （当天先裁定过「占位 16」，依据是第一版规则表把 `:118` 误读成常数 16；实现方第二轮从源码查出，leader 复核后改为 21。）
- **第 2、3 行统一 16**：官方这一行本身就混着下拉值文字 16（`osu.Game/Graphics/UserInterfaceV2/ShearedDropdown.cs:156,176`）与按钮正文 17（`osu.Game/Graphics/UserInterface/ShearedButton.cs:115`）。取 16 = `OsuFont.DEFAULT_FONT_SIZE`，按钮正文比官方小 1px，属像素层面（「照结构不照像素」）。

## 范围追加（2026-10-13，leader；DEBTS D103）：搜索框的匹配数状态行

官方选歌页的搜索框是 `ShearedFilterTextBox`。它比 `ShearedSearchTextBox` 高 12，是为了在框内底部放一行 12px 的状态文字：文本区缩到上面 `DrawHeight − 12`（`ShearedFilterTextBox.cs:45-51`），状态文字贴左下（`:35-42`）。选歌页把它设成匹配数（`osu.Game/Screens/Select/SongSelect.cs:896`；`BeatmapCarousel.cs:64` `MatchedBeatmapsCount` = 通过筛选的难度数）。本票第一版照抄了 54 的高度却没有这行字，框底只是空白。

- 计数口径：通过当前筛选的难度行数，用 `SongSelect.svelte` 里已有的派生值，不改筛选逻辑。
- 文案中文、本仓自拟，数字分组照官方格式串；颜色取本仓自己的色板（SPEC §0），不抄官方 hex。
- 追加验收：正期望断言计数正确、随筛选更新、位于框内文本区下方；拔线（少计一个 / 不随筛选更新）必红；视觉循环 ≥ 3 轮。

## 裁定（2026-10-14，leader）：Esc 不看 DOM 焦点

上面「范围追加（2026-10-07）」写的是「搜索框有焦点且有文字时先清空」，照抄了 `FocusedTextBox.OnPressed` 的 `!HasFocus` 出口（`osu.Game/Graphics/UserInterface/FocusedTextBox.cs:84`），漏看了官方选歌页的搜索框常驻焦点：`osu.Game/Screens/Select/FilterControl.cs:132` `HoldFocus = true`，`FocusedTextBox.cs:103` `RequestsFocus => HoldFocus`。所以那个出口在选歌页走不到，玩家看到的官方行为是「搜索框有字，Esc 就先清空」。

- 本仓的搜索框不常驻焦点，照抄焦点条件的结果是：打字 → 点排序下拉 → Esc，直接回主菜单，与官方不同。
- ⇒ 空闲态（没有页脚面板）Esc：搜索框有字就清空并留在选歌页，**不论 DOM 焦点在哪**；没字才走页脚返回。按住不放的自动重复照旧忽略，两处依据：`FocusedTextBox.cs:81-82`、`osu.Game/Screens/Footer/ScreenFooter.cs:383-384`。
- 搜索框真正常驻焦点（随处打字即搜索）不在本票，另开 43l（DEBTS D104）。

## 关票（2026-10-14，leader）

验收逐条满足，数字与证据见 [`43f-report.md`](../lane-reports-2026-10-01/43f-report.md)：

1. **规则表**：逐行带出处，正本在 `SongSelect.svelte` 筛选栏样式块的头注释。
2. **视觉循环**：三个阶段各 ≥ 3 轮，每轮先落预测、PNG 逐张打开：控件语言 4 轮；状态行 2 轮加终稿确认（中间一轮只量像素、没逐张看图，不计入）；随 u 缩放 3 轮。leader 亲看 8 张，入 `43f-evidence/png/`。
3. **新 spec**：`tests/43f-songselect-filter-controls.spec.ts`，16 条正期望用例。
   - 字号、高度两档视口按 u 推出；票面字面的拔线是空变异（统一后正文本来就是 16px，16 == 16），已换成能复现缺陷的等价变异（label 13.33px、控件回 UA 字号），必红。
   - 状态行、分组计数、Esc（含面板顺序与输入法）各有拔线对照，必红。
4. **回归**：r1–r7 全量在随 u 缩放的字节上全绿；之后两轮只动 Esc，重跑 43f ×3、43d、Esc 各 spec 全绿。改动的既有断言 2 处，原值 → 新值 + 理由见报告。
5. `npm run check` 退出 0。

新登记：D104 → 43l（搜索框常驻焦点）、D105 → 43g（`43c-layout-seams:39` 的挂载行数常数）。

## 门禁复查（2026-10-23，leader）

2026-10-23 全量门禁 B 段红了一条：`tests/43f-songselect-filter-controls.spec.ts:623`（IME 组合中的 Esc），点开 Options 之后面板没出现。

- **定性**：测试同步缺陷，产品行为与官方一致（DEBTS D275）。
- **机制**：43m-c 之后，全局选中要经 150 ms 防抖才落定，Options 在全局选中一变时就关。本票的用例在搜索之后、全局落定之前点开 Options，所以会撞上。
- **证据**：探针，见[门禁记录](../lane-reports-2026-10-01/gate-2026-10-23/README.md)第 1 条。
- **修复**：打开 Options 之前先等全局选中落定，43h 一并改。[brief](../lane-reports-2026-10-01/43f-evidence/gate-2026-10-23-options-settle-brief.md)，haiku max，分支 `lane/43f-settle`。
