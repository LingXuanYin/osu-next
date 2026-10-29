# 39j：taiko 导入皮肤的鼓面、判定圈、轨道条、小节线与摇铃（追加票）

**阻塞**：18e、18g（同改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`，串行）。**性质**：功能 parity（玩家自备 `.osk` 是「原味出口」，见 `CLAUDE.md`「项目定位」）。**起因**：18e 第一段实现方「没做的」第 4 条，leader 2026-10-19 回源核实，DEBTS **D247**。

## 现象与官方（leader 已核，`pinned-b11b274d`）

- **本仓**：导入皮肤只接了打击音符（`taikohitcircle` 与 overlay、`taikobigcircle`）、鼓卷（`taiko-roll-middle`、`taiko-roll-end`）与摇铃的一张图（`src/skin/import/legacyNames.ts:58-79`）。鼓面、判定圈、轨道条、小节线导入皮肤后仍画内置外观。
- **官方** `TaikoLegacySkinTransformer.cs:121-167`：
  - 鼓面 `LegacyInputDrum`（门 `taiko-bar-left`，`:121-123`）；
  - 判定圈 `TaikoLegacyHitTarget`（门 `taikobigcircle`，`:146-148`）；
  - 轨道条 `TaikoLegacyPlayfieldBackgroundRight` / `Left`（门 `taiko-bar-right`，`:152-160`）；
  - 小节线 `LegacyBarLine`（门 `taiko-barline`，`:165-167`）；
  - 摇铃 `LegacySwell`（门 `spinner-circle`，`:140-142`）。
  - 这些组件用贴图自身尺寸，不走 `DEFAULT_SIZE`。

## 要做的

1. 开工时把上面五个组件逐个读全：贴图名、锚点、缩放、相对哪一层容器、缺图时怎么回落（官方的门是「有这张图才用旧版组件，否则回落 Argon」）。写成规则表，每行带 `file:line`。
2. `legacyNames.ts` 补映射，渲染器照表接；贴图尺寸规则复用 39d 的既有实现（先 grep，写明复用了哪个函数）。
3. 内置皮肤路径一个像素都不变（`39d-default-skin-unaffected` 的同类断言补 taiko 这几项）。

## 验收

1. 端到端：用自造的合成 `.osk`（纯色 PNG，纯 ASCII 命名，不用社区皮肤），每个组件「有图时画贴图、尺寸照官方」「缺图时回落内置」各一条；拔线必须红。
2. 视觉循环三轮（导入皮肤的 taiko 整屏、缺一部分贴图的皮肤）。
3. 回归：39d 两个 spec、`18c`、`18d`、`18e`、`gameplay-four-modes`；`npm run check` 退出 0。

档位 sonnet xhigh；开浏览器。关票时核销 D247。

## 交接（2026-10-28，leader，来自 18g 修复轮）

- 18g 把内置皮肤的摇铃中心圆照官方 Argon 重画了。导入皮肤的摇铃保留 18g 之前的画法：`taiko-swell` 经 `src/skin/import/legacyNames.ts:79` 映射到导入的 `spinner-osu`，渲染器预加载它（`TaikoPlayfieldRenderer.ts` 的 `getSkinTexture('taiko-swell')`），尺寸上限见 `src/modes/taiko/skinTextureBridge.ts:19`。
- 官方导入皮肤的摇铃是 `LegacySwell`，皮肤里有 `spinner-circle` 时才用它（`osu.Game.Rulesets.Taiko/Skinning/Legacy/TaikoLegacySkinTransformer.cs:140-144`），用的是 `spinner-*` 一组贴图。本票照它做时，连同上面的映射和预加载一起改；`tests/39d-taiko-legacy-texture-sizes.spec.ts` 那条摇铃用例跟着改。

## 第一阶段派发（2026-10-29，leader）

- 只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/39j-evidence/seg1-brief.md)。工作树 `.claude/worktrees/39j`，分支 `lane/39j`，起于 `lane/21e` 的 `d60f4795`（taiko 渲染器已含 18g 与 21e 1b-B1）。`TaikoPlayfieldRenderer.ts` 现在归 21e，本票写代码要等 21e 并进集成分支；先把规则表与设计做出来。
- 要实现方另做一张「组件覆盖表」：`TaikoLegacySkinTransformer.cs` 的每个 `case`、本仓接没接、归哪张票，找不到承接票的列出来，leader 登记。
- **小节线的依赖**：本仓现在不画小节线（`convert.ts` 生成了 `barLines`，没有渲染方），内置小节线在 18b。旧版小节线 `LegacyBarLine` 要依赖它，设计里写明本票能不能先做。
