# 173：游玩画布照官方不开 MSAA，滑条体边缘改用官方的路径纹理抗锯齿

**Status:** done

**类别**：bug（观感 / 渲染 parity） · **区域**：游玩渲染器 / 滑条体
**来源**：159（c-frames，2026-11-17）的范围外发现，见 `close-2026-11-14/c-frames.md`。

## 背景

- 159 在远端（Linux NVIDIA、无头 ANGLE）读到偶发整帧黑和单个部件某帧没画出来。上下文 `antialias:false` 能在产品侧消掉这两种症状（黑帧 0/69806）。CLAUDE.md 不许把用户可见的问题归因于 GPU，所以产品侧要给出消掉它的做法。
- 官方主交换链不开多重采样（`osu.Framework/Platform/SDL2/SDL2GraphicsSurface.cs:35-40`、`osu.Framework/Graphics/Veldrid/VeldridDevice.cs:106-123`）。
- 本仓靠 MSAA 抹平滑条体圆头（`src/modes/osu/OsuPlayfieldRenderer.ts:1245-1246`）。官方的滑条体不靠 MSAA：`DrawableSliderPath` / `SliderBody` 把路径画进离屏缓冲，用一张按半径生成的渐变纹理着色，边缘的抗锯齿来自纹理的最外一圈（`osu.Game.Rulesets.Osu/Skinning/Default/DrawableSliderPath.cs`、framework 的 `Path` / `SmoothPath` 及其 `PathDrawNode`）。

## Agent Brief

**Category:** bug
**Summary:** 游玩画布改 `antialias:false`（照官方），同时把滑条体的边缘抗锯齿换成官方的做法：路径纹理最外圈的 alpha 渐变（`SmoothPath` 的抗锯齿带宽照 framework 源码）。其余 Graphics 图元（判定圈、接近圈、转盘等）的边缘逐类检查：官方用的是贴图或带抗锯齿的着色器，本仓凡是靠 MSAA 的，换成同等的做法。
**依赖：** 141（c-pixi）在改 `src/engine/PixiApp.ts`，等它并入后再开工。
**Acceptance criteria:**
- [ ] 元件级 DPR 1 / DPR 2 截图对照（改前 MSAA、改后），滑条体、判定圈、接近圈、转盘的边缘没有锯齿，三轮亲眼看。
- [ ] 远端用 159 的探针（证据目录里）跑 ≥ 20000 帧：整帧黑 0，部件漏画 0。
- [ ] 像素类 spec（19f、19h、36b、36c、39d、47s 等）在远端全绿，阈值不放宽；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `bcd07c31`。c-msaa 做完，并入 bcd07c31（合并后 check 9769/9769）。画布 antialias:false；滑条体照 SmoothPath 路径纹理最外 2% 渐变抗锯齿；其余靠 MSAA 的图元换 SmoothShapes（按距离覆盖率）。先红：只关 MSAA 圆头部分覆盖像素 0/722，改后 14.1%（门槛 5%）。159 探针 24464 帧黑 0、2000 周期漏画 0。像素类 spec 远端全绿未放宽；39d taiko 基线重截。剩余阶梯边 → 185；39c:1616 集成分支红 → 184（leader 二分中）。报告 close-2026-11-14/c-msaa.md；证据临时分支 tmp/c-msaa-{red,base,base2,probe} 暂留至收尾。
