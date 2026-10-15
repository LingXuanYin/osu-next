# 36c：游玩画布透明 ⇒ 加法混合对 DOM 背景层不是加法（追加票）

**阻塞**：~~**19e**~~（2026-10-06 已关闭，`202881c`）→ ~~**19g**~~（2026-10-13 已关闭，[关票报告](../lane-reports-2026-10-01/19g-report.md)；同一文件 `src/modes/catch/CatchPlayfieldRenderer.ts`——全仓唯一使用 `blendMode = 'add'` 的地方；19g 决定像素测量是否可靠）；与 **19f** **串行**（同一文件，先后由 leader 排）。
**性质**：渲染语义 parity（跨模式基础设施的一处副作用）。**起因**：DEBTS **D64**（2026-10-05 19e 校准轮 r1 实测发现）。

## 现象（leader 已复核结构；数值来自 19e r1）

- 36b 为了让 `BackgroundLayer` / `StoryboardView`（DOM，z-index 更低）透出来，把游玩 canvas 设成透明：
  `src/screens/Gameplay.svelte:1281` `createPixiApp(el, { …, backgroundAlpha: 0 })`，理由见 `src/engine/PixiApp.ts:31-35`。
- Pixi 的 `add` 混合对 **alpha 也做加法** ⇒ 加法内容在 canvas 上累积 alpha；浏览器按 premultiplied 合成 canvas 与页面：
  `final = C + (1 − A)·bg`。官方（同一帧缓冲里画背景再加法叠加）是 `final = bg + ΔC`。
  ⇒ 我方加法内容对背景层是**部分遮盖**而非**叠加**：默认背衬约 10/255 时发光暗约 4–9%（19e r1：faint 单层斜率 0.944–0.950，逐通道 `1 − bg/C` 预测与之吻合）；
  **背景图亮、dim 低时偏差很大**（例：bg = 200、ΔC = 100、ΔA = 0.5 ⇒ 我方 200，官方 255）。
- 受影响：`CatchPlayfieldRenderer.ts` 里全部 `blendMode = 'add'`（HEAD 上 `:1695` / `:1729` / `:1749` / `:1888` / `:1890` / `:1923`——hyperdash 残影、接盘线、打击发光等）；将来任何模式引入 `add` 都会同样踩到。

## 要建什么

1. 先亲验上面的合成公式（Pixi 8 的 `add` 在 WebGL 下对 RGB 与 alpha 各用什么 blend factor——读 `node_modules/pixi.js` 源码，带 `file:line`；浏览器对 canvas 的合成按 premultiplied）。
2. 让加法内容对背景层真正是加法。方向（**仅提示，须自己论证与比较**）：加法内容**不写 alpha**（RGB `ONE, ONE`、alpha `ZERO, ONE` 一类的分离混合，canvas alpha 保持 0 ⇒ `final = C + bg`）；或把背景层画进同一 Pixi 帧缓冲。
   必须说明对**非**加法内容（普通混合的果实、接盘等）的遮盖语义不变。
3. 全仓扫一遍其它模式有没有等价的「加法 / screen 类」混合（`blendMode` 的所有取值），一并处理或登记。

## 验收条件

1. 🔴 端到端（云 GPU）：在**已知亮度的 DOM 背衬**（例：注入一块纯色背衬，灰阶 128 与 200 两档）上放一个已知强度的加法元素，
   实测 `final − bg` 等于预测的 ΔC（写算式与界）；**拔线**（恢复原混合）⇒ 断言红。
2. 回归：catch 相关 6 份（`19d-*`、`19b-*`、`39c-catch-gameplay`、`gameplay-real-input`、`gameplay-four-modes`、`gameplay-pause-fail`）+ 19e 的 `tests/19e-hit-lighting.spec.ts`
   （19e 若用「隐藏 DOM 背衬」或「合成项模型」规避了本偏差，本票须相应更新它：合成项模型在本票修复后应删除）。
3. 视觉 ≥3 轮（亮背景图 + 低 dim 的谱面，看发光是否叠加而非遮盖），预测先落盘。
4. `npm run check` 退出 0。

## 定序（2026-10-16，leader）

本票先于 19f。理由：官方 Argon 的 catch 外观大量使用加法混合，例如 `osu.Game.Rulesets.Catch/Skinning/Argon/ArgonFruitPiece.cs:51,62,72,84`、`ArgonDropletPiece.cs:56,66,81`、`ArgonBananaPiece.cs:45,53,63` 都是 `BlendingParameters.Additive`。19f 的视觉验证要建立在正确的加法合成上，否则就得在本票修好之后重做一遍。
