# 待改：共享文件上的排队修正

这里放**已核实、但暂时不能改**的修正——目标文件正被别的会话实时编辑，
现在动就是后写覆盖先写。等那个会话解完票、`git status` 干净了，由 leader 依次施加并逐条划掉。

**规矩**：只记「改哪个文件的哪一行、改成什么、依据是什么」。不记讨论，不记待定项。

---

## ~~1. `decision-sheet.md:616` — kiai 光效的归属标错~~（已施加 2026-09-07）

**现文**：`| osu! 全屏 kiai 氛围光效是本项目自创 | 已被 **Q8** 覆盖，不重复立题 |`

**应为**：归 **Q28**（kiai 段落用什么视觉表现），该题**仍然开放**。

**依据**：
- Q8 的 backing 9 条是 `R-IMPORT-001`、`F-SKIN-029`、`R-SBVC-001`、`R-SHELL-001`、
  `R-SONGSELECT-001`、`R-TRANSITION-001`、`R-GAMEPLAY-001`、`R-GAMEPLAY-002`、`R-MANIA-002`
  —— **不含** `F-OSTD-011`、`R-GAMEPLAY-004`。
- Q28 的 backing 恰是 `F-OSTD-011`、`F-SKIN-031`、`R-GAMEPLAY-004`，其分叉原文正是
  「跨模式全屏渐变『洗光』（osu! 径向 / taiko 纵向 / mania 判定线两侧，三处共用签名蓝）」。
- Q8 实际讨论的是相近但不同的另一条：菜单侧翼光 / 喷泉（`R-GAMEPLAY-001`）。

**风险**：走中杠杆的会话若据此认为 kiai 已被答掉，会静默漏掉 Q28。**已当面告知所有者。**

---

## ~~2. `decision-sheet.md:620` — 数值 parity 的依据编号错~~（已施加 2026-09-07）

**现文**：`**不立题，降级为数值 parity 事实**：Q1 已定数值 parity 算数…`

**应为**：依据是 `map.md` `## Notes` **第 1 条**（三层 parity 全部算数），不是 Q1。
决策表的 Q1 是「触屏 / 手柄 / 触控笔要不要进目标平台」，与此无关。

**实质内容不受影响**：官方对滑条 tick 与 repeat 不做区分（同为 `LargeTickHit`，
见 `SliderTickJudgement.cs` / `SliderEndCircle.cs` 的 `MaxResult`），照官方即可，确实无可决策之处。

---

## 出处

两处都在 `## 补录说明（Q38–Q40 的来历）` 一节，由 `<pruned>` 引入 —— **是 leader 自己那一轮合并的笔误**，
不是任何工作会话造成的。恢复复核见 [recovered-empty-records.md](recovered-empty-records.md)。

---

## ~~3. `map.md` 的 Not yet specified 改写可能被覆盖~~（**已核对，未被覆盖**，2026-09-07）

走中杠杆的会话解票时会写 `map.md` 的 Decisions so far。若它采用整文件回写，
本轮对 **Not yet specified 第一条**的改写（设计系统内容那块雾 → 已切成两张票）会被冲掉。

**中杠杆解完之后核对一次**：Not yet specified 的第一条应当是
「逐屏静态稿的画面内容本身」，而**不是**旧的「设计系统的具体内容（色板 / 间距 / …）」。
若变回旧文，从本次提交重新施加即可。

**核对结果**：中杠杆解票方采用的是分节追加而非整文件回写，Not yet specified 第一条仍是
「逐屏静态稿的画面内容本身」，改写完好。三条全部结清，本文件当前无待办。

---

## 4. `21-walk-decisions-medium.md` 的 Q38 裁定 — 标签指错了对象

**现文**（裁定表）：`| Q38 光标对齐 | lazer 现代默认（`UI/Cursor/*`） | 同 |`

**应为**：分支选对了，但 `UI/Cursor/*` 这个标签**不指一套光标观感**。建议改成
「**裁掉 legacy 兼容支（`Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}`），走现代皮肤支；具体渲染出来的
那一件由内置外观决定** —— [24 号票](../issues/24-builtin-look-and-token-source.md) 已定 Argon ⇒
`ArgonCursor` + `ArgonCursorTrail`」。

**依据**（`$OW_REF_ROOT/osu`，`b11b274d`，只读）：

- `UI/Cursor/OsuCursor.cs` 是**宿主**不是观感：`OsuCursor : SkinReloadableDrawable`，`CreateCursorContent()` 里
  `Child = cursorSprite = new SkinnableDrawable(new OsuSkinComponentLookup(OsuSkinComponents.Cursor), _ => new DefaultCursor(), confineMode: ConfineMode.NoScaling)`
  —— 它向皮肤查询光标，查不到才落到自己的私有嵌套类 `DefaultCursor : SkinnableCursor`。
  `UI/Cursor/CursorTrail.cs` 同理是拖尾基类，`ArgonCursorTrail` 与 `LegacyCursorTrail` 都是它的子类。
- `OsuArgonSkinTransformer` 有 `case OsuSkinComponents.Cursor: return new ArgonCursor();` 与
  `case OsuSkinComponents.CursorTrail: return new ArgonCursorTrail();`。
- `ArgonCursor : SkinnableCursor` 是程序化的（`Circle` + `EdgeEffectType.Glow`）；`ArgonCursorTrail` 用
  `textures.Get("Cursor/cursortrail")`，**必须自绘**。

**风险**：按字面读「对齐 `UI/Cursor/*`」，实现方会去照 `DefaultCursor`（那是**兜底**，且它的阴影是
`Color4.Pink.Opacity(0.5f)`、正是被 SPEC §0 换掉的那个粉），而不是内置外观真正会渲染的 `ArgonCursor`。
两票的结论本身相容，只是标签会把人导向兜底实现。

**出处**：24 号票解票时核对到，参照树只读复核。**改别人已 `resolved` 的票是 leader 的活**，故只记不改。
