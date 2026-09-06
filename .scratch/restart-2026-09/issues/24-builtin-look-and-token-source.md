# 内置外观对齐官方哪一套,token 怎么在版权边界内导出

Type: grilling
Status: claimed

## Question
[走决策表 · 高杠杆(Q1–Q8)](20-walk-decisions-high.md) 的 Q8 已经定了两件事:
**内置外观做一套**(接缝按多套设计),以及设计阶段的默认立场是
**官方有的先做到,官方没有的不做**、归档不再作为观感来源。

那么下一个问题就锐利了:**这一套对着官方的哪一套,以及 token 怎么从它导出而不越过版权线。**

要答的:

1. **对齐哪一套**。官方有 5 套 Protected 内置皮肤,默认选中 `ArgonSkin`,
   固定顺序 Argon → ArgonPro → Triangles → Classic(2013) → Retro(2008)
   (见 [research/20-round2-facts.md](../research/20-round2-facts.md) §G)。
   对 Argon(官方当前默认、也是唯一在 `GetDrawableComponent` 里硬编码组装 HUD 清单的那套)?
   还是 Triangles(lazer 早期默认)?还是不绑定单一套、只取「官方通用结构」?
2. **token 从哪来**。`src/app.css` 现有 201 行 token 是**归档实现**的。地图 Notes 第 4 条:
   允许从归档搬运,但**每次搬运都必须是写进 spec 的显式决定**。
   三端:整体沿用归档 token / 只沿用结构性 token(间距、字阶、圆角)而色板重定 / 全部重定。
   注意 Q8 只裁了「观感元素」不作为归档来源,**没有裁 token 数值**——这条要单独答。
3. **版权边界怎么落到 token 上**。SPEC §0 的硬约束是
   「**照搬官方皮肤的轮廓也算照搬**,不只是照搬文件」,且 `src/skin/default/` 下不得有任何
   二进制资源(纹理是运行期生成的 SVG data URI,`svgDataUri()` 用 `btoa()` 所以 SVG 必须纯 ASCII)。
   那么:**间距 / 圆角 / 字阶 / 动效时长这类数值算不算「轮廓」?**
   官方的 `ComboColourNormalisationAmount = 0.2`、`UIHoldActivationDelay = 200ms`、
   `KiaiFlash` 的 `flash_opacity = 0.25f` / `fade_length = 80` 这类常数,
   照抄是「数值 parity」还是「照搬轮廓」?这条线画在哪,决定了后面每个组件能抄到什么程度。
4. **会被 ruleset `.tint` 的元素必须画成无彩色**——这条已有的硬约束要不要升成 token 层的规则
   (即色板里显式区分「可 tint 的无彩色底」与「成品色」)。

答案要记录:对齐的那一套及理由、token 的来源逐类(色板 / 间距 / 字阶 / 圆角 / 动效曲线)、
以及一条可执行的版权判据——**下一个人拿着它就能判断某个具体数值能不能抄**。

## Round 1 · 所有者原话（2026-09-07）

> Q1 A Q2 a Q3 b Q4 c Q5 我不确定，这不是我应该决定的

事实底稿 [research/24-look-and-token-facts.md](../research/24-look-and-token-facts.md)（12 路扇出 + 每条 claim
一路对抗核实，118 条），选项表 [prep/24-builtin-look-options.md](../prep/24-builtin-look-options.md)。

初步归位（未定稿，Round 2 后再写 `## Answer`）：

- **Q1 = (A) 只留法律层**，**与推荐不同**（推荐 (B)）。`CLAUDE.md:10` 那句「照搬官方皮肤的轮廓也算照搬」作废——
  它本来就不在 `docs/SPEC.md` 里（全 `docs/` 无「轮廓」二字），且与地图 Notes 第 2 条「间距、动效时序、缓动曲线
  照官方」互相禁止。版权判据自此只有一层，且是机械的。
- **Q2 = (a) Argon**（同推荐）。连带接受三条事实：Argon 的 3 处纹理例外（全在 osu! ruleset，封闭可穷举）、
  HUD 数字字形是位图（`Gameplay/Fonts/argon-counter-*`，必须独立设计）、5 个 piece 用 FontAwesome（第三类外部资产）。
- **Q3 = (b) 机制照搬、色相自选**（同推荐）。`OverlayColourProvider` 的「一个色相 → 25 个 HSL 具名色槽」推导
  照搬，「逐屏换相」这个结构保留，色相值自选。
- **Q4 = (c) 功能色全部自定**，**与推荐不同**（推荐 (a) 逐字照抄）。SPEC §0 那条「具体色值原创选取，不精确复制
  官方任何已知蓝色系 hex 值」维持原样。
  **由此产生一次重新归类（Round 2 待确认）**：Q1=(A) 之后版权判据只剩法律层，那么 SPEC §0 这条配色条款
  **不再是版权规则，而是设计规则**——它约束的不是「能不能抄」，是「我们要不要长成那样」。这个区分必须写进
  判据，否则「一条可执行的版权判据」会自相矛盾（法律层说 `OsuColour` 的 hex 可抄，配色条款说不抄，两句话
  必须分属不同的规则族才能同时成立）。
  连带交付物：星级光谱（13 档）、rank 字母色（9 档）、判定色（Great/Ok/Meh/Miss/ComboBreak）三套表**由设计
  系统自行定义**，进 25 号票的第一批交付清单。
- **Q5 = 所有者明示不由他决定**（原话「我不确定，这不是我应该决定的」）。归位为**技术裁定**：这题问的是
  令牌层的组织方式，理由是本项目的 Pixi 单 draw call 批处理，与产品观感无关——所有者的判断是对的，这不是
  他的决定。裁定与理由写在 `## Answer`，并标明是技术裁定而非所有者裁定，**不冒充所有者同意**。
