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
