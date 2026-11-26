# 43f 关票报告（2026-10-14）：选歌页筛选栏改成官方 `FilterControl` 的控件语言并随 u 缩放；搜索框补匹配数状态行；空闲态 Esc

> 票面：[`issues/43f-songselect-filter-control-look.md`](../issues/43f-songselect-filter-control-look.md)（DEBTS **D69**、**D76**、**D103**）。
> 实现：sonnet 子 agent。2026-10-13 18:46 派出，起点 `<pruned>`；会话重启后在 `<pruned>` 上续跑，两者之间 `src/`、`tests/` 零差异。首轮之后，leader 审查四次、发回四个追加轮。审查、复核、报告：leader。证据在 [`43f-evidence/`](43f-evidence/)。

## 结论

- **字号逐行一致**：搜索框键入 20；占位 21，由 0.5 × (54 − 12) 推出；第 2、3 行 16；状态行 12。
- **匹配数状态行（D103）**：搜索框框内底部补上官方的状态行「N 个匹配」，数的是通过筛选的难度行数，不含分组标题。
- **空闲态 Esc（D76）**：
  - 搜索框有字时先清空，不看 DOM 焦点；没字时走页脚返回。
  - 按住不放的自动重复忽略。
  - 页脚面板打开时先关面板。
  - 输入法组合中的 Esc 交给输入法。

## 官方规则（`pinned-b11b274d`；正本在 `src/screens/SongSelect.svelte` 筛选栏样式块的头注释，这里只列关键出处）

| 项 | 出处 | 值 |
| --- | --- | --- |
| 搜索框高 | `osu.Game/Graphics/UserInterface/ShearedSearchTextBox.cs:54` + `ShearedFilterTextBox.cs:13,23` | 42 + 12 = 54 |
| 键入字号 | `ShearedSearchTextBox.cs:144-147`（`InnerFilterTextBox` 不覆写） | 20 |
| 占位字号 | `ShearedSearchTextBox.cs:118` `size: FontSize`；框架 `osu.Framework/Graphics/UserInterface/TextBox.cs:917-920,643`（`pinned-framework-2026.629.0`）；`OsuTextBox.cs:76`；`ShearedFilterTextBox.cs:49` | 0.5 × (54 − 12) = 21 |
| 状态行 | `ShearedFilterTextBox.cs:35-51`；内容 `osu.Game/Screens/Select/SongSelect.cs:887-896`、`BeatmapCarousel.cs:64`、`SongSelectStrings.cs:275` | 12；通过筛选的难度数，`#,0` |
| 控件高 | `osu.Game/Screens/Select/FilterControl.cs:164`；`osu.Game/Graphics/UserInterfaceV2/ShearedDropdown.cs:152-154`（注释原话：高度特意与 `ShearedToggleButton` 的 30 对齐） | 30 |
| 字号（第 2、3 行） | `ShearedDropdown.cs:156,176` 为 16；`ShearedButton.cs:115` 为 17 | 统一 16（裁定 1） |
| 斜切、圆角 | `ShearedButton.cs:20,86,88,112`、`ShearedDropdown.cs:116-117` | 0.2；7 |
| 行距、列间距 | `FilterControl.cs:121`、`:178,180` | 5 |
| Esc | `FocusedTextBox.cs:79-96`；`FilterControl.cs:132` `HoldFocus = true`；`osu.Game/Screens/Footer/ScreenFooter.cs:381-390` | 见裁定 5 |

## leader 裁定（依据都写进了票面）

1. **字号按行统一**：官方第 2、3 行本身就混着 16 和 17。取 16（`OsuFont.DEFAULT_FONT_SIZE`），按钮正文比官方小 1px，属于像素层面。
2. **占位 21**：我第一次裁成 16，依据是首轮规则表把 `:118` 误读成常数。实现方第二轮从源码查出它是推导值，leader 逐行复核四处出处后改裁为 21。
3. **匹配数状态行是范围追加（D103）**：官方搜索框比 `ShearedSearchTextBox` 高 12，就是为了放这一行。首轮照抄了 54 的高度，框底却是空白。
4. **随 u 缩放属于本票**：DEBTS D74 原文写的是「筛选栏控件字号不在本行，已属 D69→43f」。实现方两次把它推给 43g，与台账矛盾。首轮写死 px，等于按 u = 1 实现，1920 下比官方比例小 25%，2560 下小 44%。
5. **Esc 不看 DOM 焦点**：官方选歌页的搜索框常驻焦点（`FilterControl.cs:132`），所以 `FocusedTextBox.cs:84` 的 `!HasFocus` 出口在选歌页走不到，玩家看到的是「有字就先清空」。本仓不常驻焦点，照抄焦点条件会让「打字 → 点排序 → Esc」直接回主菜单。

## 改了什么

- **`src/screens/SongSelect.svelte`**
  - 筛选栏的标记：`<input>`、`<select>` 各包一层宿主，因为替换元素不生成 `::before`。
  - 样式：一个令牌块写全所有长度；斜切做成 `::before` 形状层（宿主 `z-index: 0`、形状层 `z-index: -1`），控件自身的盒模型不动，43c 的 W / C4 几何断言因此不受影响。
  - 状态行标记与 `aria-describedby`。
  - `clearSearchTextOnBack()` 与空闲态 Esc 分支：同步读写 DOM 值，避免 `bind:value` 异步回写让自动重复绕开守卫；先判输入法组合，再走两条 Esc 分支。
  - 文件头第 22 行的缺口清单删掉「筛选栏」。
- **`src/screens/songSelectMatchCount.ts`（新）**：状态行文案，千分位固定用 `en-US`，并配 4 条单测（`.test.mts`）。
- **`tests/43f-songselect-filter-controls.spec.ts`（新）**：16 条正期望用例，见下节。
- **改动的既有断言**：

  | 位置 | 原值 → 新值 | 理由 |
  | --- | --- | --- |
  | `tests/43c-layout-seams.spec.ts:39` | `toHaveCount(extras ? 14 : 12)` → `(extras ? 13 : 12)` | 挂载行数 = min(总行数, ceil(H/64) + 1 + 4)（scrollTop 为 0）。筛选栏变高后，1280×720 下 H 从 520 变为 510（随 u 缩放后的终稿值），所以 14 → 13。HEAD 副本跑原文件是绿的。这个常数离阈值只差 2px，登记 D105 → 43g |
  | `tests/05b-r11-d28-arms.spec.ts:332` | 向上找不透明祖先的步数上限 6 → 8 | 采样点从 `div.ss-list` 落到了列表尾留白的 div 上，不透明的 `body` 变成第 7 个祖先。判据不变，像素底仍是 `body` 的 rgb(14,14,17)。HEAD 副本跑原文件是绿的 |

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 官方出处 | leader 在参照树里逐行抽查规则表与各轮裁定引用的行，全部对得上；实现方报告文字里两处路径和行号写错，代码注释里的是对的 | 直接（读源码） |
| 比例：搜索框高 ÷ 左列标题字号，应恒为 54/32 = 1.6875 | 7 档视口（800×600 到 2560×1440）实测 1.6872–1.6875；随 u 缩放之前，1920 下 1.27，2560 下 0.95 | 直接 |
| 新 spec（实现方）×3 | 48/48 | 直接 |
| 新 spec（leader）×1 | 16/16（[`leader-spec-x1.txt`](43f-evidence/leader-spec-x1.txt)） | 直接 |
| 拔线（实现方，全部只在副本里做） | 共 30 组（日志在 [`runs/`](43f-evidence/runs/) 的 `mut*`），其中 29 组红在对应断言上：控件字号（M1、M1c）、Esc 清空与自动重复（M2、M3）、斜切方向（M4）、文字斜体（M5）、键入字号、计数 +1、计数不随筛选、数谱面集、占位 16、状态行抄官方色、文字区占满（n1–n7）、高度、字号、状态行不缩放、计数含分组标题、圆角、三角、内边距、字形上抬、状态行左偏移、全部写死 px（u1–u11）、Esc 恢复焦点条件、面板分支顺序、去掉输入法守卫、两个输入法判据各自必要（v1–v5）。剩下 1 组 5 绿：统一后正文本来就是 16px，是空变异，所以换成了能复现缺陷的 M1、M1c | 直接 |
| 拔线（leader，量敏感度）LM1：占位 21u → 20u，1280 下只差 0.889px | 2 红 14 绿，两档视口都红在占位字号断言：1280 下应 18.662px、实测 17.773px，1920 下应 27.993px、实测 26.660px，容差 0.03125px（[`leader-lm1.txt`](43f-evidence/leader-lm1.txt)） | 直接 |
| 回归，随 u 缩放的字节：r1–r7 全量（05b 组、kiai / blend / d28-arms、选歌页 12 份、点唱机、Esc 各 spec、catch 与 mania 皮肤、39c-catch + 24d） | 46 + 27 + 65 + 30 + 37 + 62 + 29，全绿；`19b:488`（D102）没红 | 直接 |
| 回归，此后两轮只动 Esc（终稿字节） | 43f ×3 48/48、43d 19/19、Esc 各 spec 37/37 | 直接 |
| `npm run check` | 实现方：退出 0，单测 2120/2120；leader：退出 0，单测 2120/2120（[`leader-check-summary.txt`](43f-evidence/leader-check-summary.txt)） | 直接 |

### leader 看过的图（入 [`43f-evidence/png/`](43f-evidence/png/)）

- 控件语言阶段第 4 轮（随 u 缩放之前）：
  - `zoom2x-controls-with-wedge`：所有竖边都是「/」，与左列楔形同向；第 2 行字号一致。
  - `v1920-library`：筛选栏明显比左列小一号。这张图让我回头查 u，引出了裁定 4。
  - `v1024-controls`：1024 下三行紧凑，没有重叠。
- 状态行阶段：
  - `zoom2x-search-typed`：键入文字 20，「8 个匹配」琥珀色贴在框内左下，焦点环跟着斜切。
  - `v1024-2-empty-search-full`：占位在 1024 下被截断。另外第 8 行有一半压在 osu! 球下面，列表可以滚出来，属于静止几何，归 43g（D70），已写进 43g 的 brief。
- 随 u 缩放阶段：
  - `v2560-2-empty-search-full`：筛选栏与左列同比；轮播行仍是固定字号，明显偏小（D74 剩下的部分，43g）。
  - `v1280-2-empty-search-full`：u ≈ 0.889，筛选栏现在比固定 16px 的轮播行文字还小（同属 D74）。
  - `v1920-4-few-matches-controls`：`title:"43f counts beta"`，「1 个匹配」。

## 残留与新登记

- **D104 → 43l（新开）**：搜索框常驻焦点，随处打字即筛选。官方是 `HoldFocus = true`。在 DOM 里实现它，要处理 Tab 导航、焦点环、面板与其他输入框，单独成票，排在选歌页串行链末尾。
- **D105 → 43g**：`43c-layout-seams:39` 写死的挂载行数，43g 加首部留白时必然要动它，要求改成用实测 H 推出。
- **D74 剩下的部分 → 43g / 43j**：轮播行、Mods 面板内部仍写死 px。现在筛选栏已随 u 缩放，1280 下它比轮播行文字小，2560 下轮播行显得偏小。
- **下拉三角那条断言依赖 Chromium 的行为**：Chromium 把 `border-*-width` 向下取整到整数设备像素，换浏览器版本可能要重新核对。
- **800×600 下状态行只有 8.9px**（12u，u ≈ 0.741），勉强可读，没改。
- **实现方开头跑过一次 `npm run build`**，覆盖了 `dist/`（已 gitignore，没有验收实例依赖它）。此后都只用槽位构建。

### 过程上的教训

- **首轮之后发回了四次，问题都出在台账与官方出处上，不在写代码**：
  - 状态行漏了；
  - 缩放推给了别的票，与台账原文矛盾；
  - leader 自己的占位 16 裁定依据错了；
  - Esc 照抄焦点条件，漏看 `HoldFocus`。
- **43g 的 brief 已据此加了一条**：要把活推给别的票，先找到写明归属的那一行台账并引用原文。
