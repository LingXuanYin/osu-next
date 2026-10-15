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

## 裁定（2026-10-16，leader，审第一阶段报告后）

第一阶段报告全文在 [`36c-evidence/phase1-design.md`](../lane-reports-2026-10-01/36c-evidence/phase1-design.md)，下文的 G0、R0–R7、P-A–P-C、M1–M7 都指那份报告。leader 回源头核过：`node_modules/pixi.js/lib/rendering/renderers/gl/state/mapWebGLBlendModesToPixi.mjs:6-7,12`（`add = [ONE, ONE]`，两元素走 `blendFunc`，RGB 与 alpha 同因子），`GlStateSystem.mjs:144-157`（未注册的名字静默退成 `normal`），`tests/19e-hit-lighting.spec.ts:110-116`（隐藏 DOM 背衬），框架 `Renderer.cs:268`（每帧 `Clear(Color4.Black)`，背景画进同一帧缓冲）。

1. **D20 与本票是同一个缺陷。**
   - D20（2026-09-26）是 leader 的永久裁定「不实现」，依据是规范对 RGB>A 的预乘像素合成未定义。这条依据仍然成立：报告 §3 证明，在透明画布上要对未知背衬精确相加，就必须输出 RGB>A。
   - 但 D20 当时没有考虑方案 (b)：把背景和故事板画进同一个帧缓冲。这样合法，也精确。
   - 此后有三条新情况：
     - D64 量化了偏差；
     - 37b 要接入 dim 设置（D155），低 dim 配亮背景时，发光会被背景吞掉。例：bg = 200、ΔC = 100、ΔA = 0.5，本站结果 200，就等于背景本身；
     - 官方 Argon 四个模式都大量用加法：osu 7 个文件、taiko 4 个、catch 3 个、mania 7 个（`git grep BlendingParameters.Additive` 在各 ruleset 的 `Skinning/Argon/` 下）。以后每个模式做 Argon 观感都会踩到。
   - 所以重新评估。D20 的裁定暂缓，本票关票时按最终方向改写 D20。

2. **方案 (b) 的否决理由不成立，要重新评估。**
   - 「36 号票不开第二个 WebGL 上下文」：(b) 是把背景和故事板画进现有的这一个上下文，不开第二个。这条不变量来自归档时期 `CLAUDE.md` 的架构记录（`archive/2026-09-06/restart-baseline:CLAUDE.md:97`），由 `drafts/13-storyboard-video-background.md` F 节继承，理由是「避免同一页面竞争两个 WebGL 上下文」。(b) 不违反这个理由。
   - 「Pixi 的 blur 核与 CSS blur 不同」：官方用的是 `BufferedContainer` 的高斯模糊（`osu.Game/Graphics/Backgrounds/Background.cs:50-91`），CSS 和 Pixi 都只是近似。要比的是哪一个离官方更近，以及差多少，在 1b 里量化。
   - 「视频要新建 VideoSource 并同步时钟」：这是要解决的障碍，不是否决理由。现有的漂移校正与显示方式无关。
   - 故事板的解析、求值、缓动、布局（`src/storyboard/parser.ts`、`evaluate.ts`、`easing.ts`、`layout.ts`）都与渲染无关。要换的只有 `StoryboardView.svelte`（263 行）和 `BackgroundLayer.svelte`（198 行）这一层。

3. **第一阶段补做 1b：只读，不开浏览器。** 给出方案 (b) 的完整设计和代价：
   - **渲染树**：在 Pixi 里依次放背景图或视频、dim、blur、故事板的五个图层、overlay 层，再加游玩内容。对照官方 `Player.cs:445,483`（`DimmableStoryboard` 与 overlay 代理）、`DrawableStoryboard`、`UserDimContainer`、`BackgroundScreenBeatmap` 的层次，带 `file:line`。还留在 DOM 的部分（HUD、暂停菜单）要说明合成仍然正确。
   - **模糊**：
     - 官方的 sigma 怎么来，从 dim、blur 设置一路推到 `BlurSigma`；
     - Pixi `BlurFilter` 怎么配到同一个 sigma，和现在的 CSS blur 相比，各自偏离官方多少；
     - 每帧的代价；背景静止时能不能缓存，缓存里不能有加法内容。
   - **视频**：`VideoSource` 每帧上传的代价，以及怎么接上现有的漂移校正。
   - **故事板**：
     - 精灵池和每帧更新；
     - 现在加法精灵用 `plus-lighter`，改成 `add` 后与 DOM 版的语义差；
     - 几千个精灵的大故事板，性能估计是多少；
     - 文字、动画帧序列、翻转、颜色这些逐项能不能等价。
   - **受影响的 spec 与 helpers**：逐个列出、写明怎么改。至少包括 `36b-storyboard-gameplay`、`05b-skin-menu-background`、19e 的隐藏方式，以及所有查询 `gameplay-background`、`storyboard-mount` 的测试。
   - **拆票建议**：工作量和浏览器运行时间的估计。
   - **(a) 是否还需要**：(b) 落地以后还要不要 (a)，预期是不需要。

4. **G0 照做，排在 43l 之后。**
   - 第二阶段的第一步只跑 G0，即 R0 的三档配置，DPR 取 1 和 2。
   - 本机如果已经装了 Playwright 的 Firefox 或 WebKit，各跑一遍；没装就不下载。
   - 只报原始读数和判定，不改产品代码。

5. **方向在 G0 和 1b 都交来之后由 leader 裁定。** 判据先写在这里：
   - G0 里 Chromium 任何一档不过（读数超出界，或 P3 下 RGB 丢失），就否决 (a)。
   - G0 全过时，(a) 只能作为过渡方案。(b) 合法、在所有浏览器上结果确定、保持层次交错，以后加滤镜或缓存也不会被非法的预乘值破坏，所以倾向 (b)。最终看 1b 给出的代价和风险再定。

6. **19e**：认可方案 A，保留隐藏，只改注释。如果最终选 (b)，隐藏方式跟着改，在 1b 里写清楚。

7. **低 dim 在产品里没有入口**（D155 → 37b）：视觉循环用 CSS 覆盖 `.dim-overlay` 来模拟，报告里照实标注。如果选 (b)，改为用测试钩子设置 Pixi 里的 dim。
