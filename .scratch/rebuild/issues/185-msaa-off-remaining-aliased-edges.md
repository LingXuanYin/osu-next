# 185：关掉 MSAA 后仍是阶梯边的图元（taiko 字形与鼓卷胶囊、模板遮罩圆边、回放分析层）

**Status:** done

**类别**：bug（观感 parity） · **区域**：taiko 渲染、osu Argon 转盘、回放分析层
**来源**：173（c-msaa，2026-11-18）的范围外发现，见 `close-2026-11-14/c-msaa.md`（各条官方依据与截图在里面）。

## 现象

173 照官方关掉 MSAA，并把滑条体与大部分 Graphics 图元换成 `SmoothPathView` / `SmoothShapes`（按距离算覆盖率）。仍是阶梯边的：

1. taiko 鼓卷 tick 字形、首 tick 实心圆、摇铃星号（`src/modes/taiko/TaikoPlayfieldRenderer.ts:2235,2239,2333`，经 `drawGlyphFitted` `:451`）。官方是 `SpriteIcon` 贴图。
2. taiko 鼓卷胶囊上下直边是满幅九宫格贴图的四边形边（`:2696`）；官方底是 `Circle`（`ArgonCirclePiece.cs:59`）。
3. 模板遮罩的圆边：Argon 转盘盘面（`src/modes/osu/osuArgonSpinnerView.ts:202-205`）、taiko 中缝外圈段（`:1661`）；官方 `CircularContainer` 遮罩带抹边。
4. 回放分析层（`src/replay/replayAnalysisLayer.ts:254,304-305,350`）仍是 Graphics；官方光标路径是 `SmoothPath`（`CursorPathContainer.cs:14`），点击标记是 `Circle`。
5. 整理：右半鼓整体转 π（`TaikoPlayfieldRenderer.ts:1684`）原为避开 Graphics 圆接缝，现已无接缝，可去掉（外观不变）。

## Agent Brief

**Category:** bug
**Summary:** 逐项照官方的做法换：字形烘成无彩色贴图（会被 tint，按 CLAUDE.md 画成无彩色、纯 ASCII SVG）；胶囊底用 SmoothShapes 的圆角形；遮罩圆边改按距离覆盖率的遮罩（或 SmoothShapes 画形状后 alpha 遮罩）；回放分析层接 `SmoothPathView` / `SmoothShapes`。第 5 项顺手去掉。
**Acceptance criteria:**
- [ ] 元件级 DPR 1 / DPR 2 截图三轮亲眼看，每项边缘无阶梯；173 spec 的「部分覆盖像素比例」做法每项一条先红（改前 ≈0%）。
- [ ] 39d taiko 基线按 spec 头注释流程重截（与代码同提交）；19 / 36 / 39 / 47 像素类 spec 远端全绿、阈值不放宽。
- [ ] `npm run check` 退出 0；impeccable detect（若动到 .svelte）。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `446d4e82`。c-edges 做完，并入 446d4e82（合并后 check 9785/9785）。taiko 胶囊 / tick / 星号 / 中缝、Argon 转盘盘面、回放分析层的阶梯边照官方做法换掉（SmoothShapes / 白色贴图 / 着色器圆距抹边 / SmoothPathView）；右半鼓去掉转 π。先红 185 spec 旧代码远端 6 条全红；39d taiko 基线重截；视觉三轮；远端 57 spec 全绿。字形贴图不开 mipmap（mipmap 取级本机与远端不一致），代价是远大于 720p 时字形略软。转盘转动时进度弧的圆裁切暂无像素度量覆盖。报告 close-2026-11-14/c-edges.md。
