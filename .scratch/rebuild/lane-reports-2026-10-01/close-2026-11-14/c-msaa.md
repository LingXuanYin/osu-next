# c-msaa：173 游玩画布照官方不开 MSAA，滑条体与其余图元的边缘改用官方式的抗锯齿

分支 `impl/c-msaa`；交付时最后一个提交见文末「交付」。证据目录 `c-msaa/`。

## 结论

- 游玩画布 `antialias: false`（`src/engine/PixiApp.ts`），照官方主交换链不开多重采样（`SDL2GraphicsSurface.cs:35-40`、`VeldridDevice.cs:106-123`）。
- 滑条体改成官方 `SmoothPath` 的做法（`src/engine/smoothPath.ts`、`smoothPathView.ts`）：预备趟把每段路径画成「到边缘的归一化距离」（MAX 混合、RGBA 编码），着色趟解码后去采一张 1 × 2·trunc(R) 的路径纹理，纹理最外 2%（`aa_portion = 0.02`）是 alpha 渐变——边缘的抗锯齿来自纹理，不靠 MSAA。Argon 与旧版两套颜色函数照官方 `ColourAt`。
- 其余靠 MSAA 抹边的 Graphics 换成带抗锯齿的图元 `SmoothShapes` / `SmoothShapeMesh`（`src/engine/smoothShapes.ts`、`smoothShapesView.ts`）：每个图元一个包围四边形，片元算到边缘的有符号距离，按一个设备像素宽的坡度给覆盖率（官方圆 / 圆角矩形是 `Masking` 着色器、圆弧是 `CircularProgress`，同样是按距离抹边）。换掉的：
  - osu：滑条 tick 圈、Argon 转盘的环弧 / 进度弧 / 发光 / 中心环；
  - mania：判定环；
  - catch：Argon 接盘五块形状（共享几何，接盘与残影仍共用一份）；
  - taiko：鼓面底色与亮色圆盘（两色渐变）、音符闪、爆炸三层、鼓卷闪、摇铃各环与圆、判定圈的圆与一端平切的短条、环爆的环、小节线与锚条（官方三个 Box 设了 `EdgeSmoothness = 0.3`，`ArgonBarLine.cs:30-31`）。
- **没换的**（见「范围外」）：taiko 的 tick 字形与摇铃星号（`drawGlyphFitted` 的 Graphics 路径，官方是 `SpriteIcon` 贴图）、鼓卷胶囊的上下直边（满幅九宫格贴图的四边形边）、几处模板遮罩的圆边、回放分析层。它们在 `antialias:false` 下是锯齿边。

## 159 的两种症状（远端探针，产品 `antialias:false`）

| 探针 | 读数 | 证据 |
| --- | --- | --- |
| 整帧黑（159 探针，14 轮） | 24464 帧，黑帧 0；注入的黑帧全部抓到；对照差 0 | `c-msaa/probe-159-black-frames-remote.log.txt` |
| 部件漏画（159f 中心白点，10 轮） | 2000 个周期，截图异常 0、读数异常 0 | `c-msaa/probe-159f-centre-dot-remote.log.txt` |

## 先红

- 单测 `src/engine/PixiApp.test.mts`「173：游玩画布不开 MSAA」：改前 `antialias` 实得 `true`。
- e2e `tests/173-slider-edge-aa.spec.ts`（DPR 1 / 2，滑条尾端圆头 [0.95R−2, R+2] 环带里部分覆盖像素的占比 ≥ 5%，边框 / 体心颜色照官方，页面错误算红）：
  - 先红（只关 MSAA、滑条体仍是旧 Graphics，临时提交 `<pruned>`）：远端 ×3 全红，部分覆盖 0/722（0.000）—— `c-msaa/173-red-remote.log.txt`；
  - 对照（改前 MSAA 开着）：0.133 —— `c-msaa/173-base-msaa-remote.log.txt`；
  - 改后（`8b00c5f0`）：远端 ×3 全绿，0.141 —— `c-msaa/173-green-remote.log.txt`。本机 `--gpu` 读 0.115。
- 门槛 5% 的依据：先红 0%，官方做法本机 11.5% / 远端 14.1%（纹理 2% 渐变 × 2R 格，在 DPR 1 只有一两个像素宽）。

## 截图三轮（元件级，DPR 1 / DPR 2，亲眼看）

| 轮 | 看到的 | 证据 |
| --- | --- | --- |
| 改前（MSAA） | 滑条圆头、边框平滑 | `before-msaa-*.png` |
| r1 | 滑条体平滑；转盘环弧整批没画——SmoothShapes 着色器按 ES 1.00 编，`fwidth` 编不过（远端 17b / 17c 同因全红）。修：显式 `#version 300 es`，173 spec 把页面错误算红 | `r1-spinner-dpr1-fwidth-broken.png`、`173-reg2-fwidth-compile-fail-remote.log.txt` |
| r2 | 转盘弧、tick 圈平滑；DPR 2 尾端圆头的环带取样在半径以内（官方渐变在半径内侧）→ spec 环带改 [0.95R−2, R+2]；DPR 1 颜色取样压着 tick → 挪到尾端点左侧 1.3 R | `after-*.png` |
| r3 | 滑条、tick、转盘边缘平滑，边框 / 体心颜色与官方一致 | `r3-after-*.png` |
| 终轮 | 见「交付」节的本机 `--gpu` 截图 | `final-*.png` |

taiko 的改动在 39d 的玩法带上看（下节）：环与圆、判定圈短条、小节线边缘平滑；tick 字形与星号仍是锯齿（范围外第 1 条）。

## 回归与读数差异

- 17f E1（滑条体剖面）：外缘以内 0.04 R 是官方纹理的抗锯齿带，不判（`3fc16967`）；边框 / 体心的分界也在纹理里——第 i 格是 `ColourAt(i/(W−1))`、格心在 `(i+0.5)/W`，线性采样的过渡带落在 pathD ≈ 43.4–44.4（CS5、W = 54），不正好在 44.14。远端 reg4 在 43.0 读到 87,32,24（纹理插值色，约 22% 边框色）。spec 改为按格心位置算过渡带、两侧 1.5 设备像素不判（容差 2 不变）。
- 19f-argon-catcher（CS4 列厚度）：Graphics 无 MSAA 时列厚度取整 → 接盘改 SmoothShapeMesh 后远端绿（reg4）。
- 39d taiko 内置外观：基线是 MSAA 开着截的。本机 `--gpu` 不带重截读数（`c-msaa/39d-r4-local-gpu-before-recapture.txt`）四帧超出点全在图元边缘一像素：判定圈短条两侧列、鼓卷胶囊上下缘与 tick 字形、摇铃环与星号、小节线列；没有成块的差（`39d-recapture-*-old-new-diff.png` 第三行红 = 差 > 16）。按 spec 头注释的流程（`OW_39D_RECAPTURE=1`，同机 `--gpu`）重截四张基线，与代码同一提交 `5e987aa0`，T = 16 / K = 100 不变。
- 本机 vs 远端：173 部分覆盖占比本机 11.5% / 远端 14.1%；其余读数一致。

### 远端整批（32 个 spec，清单 `c-msaa/final-remote-list.txt`）

| 提交 | 结果 | 证据 |
| --- | --- | --- |
| `fce9e239`（reg4，7 个 spec） | 34 passed，1 failed = 17f E1 在 43.0 读到纹理插值色（已修，见上） | `c-msaa/reg4-remote-b5be9a86.log.txt` |
| `5cbbbeb6`（并入 `eda14dd4` 后） | 213 passed，1 failed = 39c:1616（见下） | `c-msaa/final-remote-summary.txt`、`final-remote.log.txt` |
| `c19d288d`（并入 `d7905405` 后，交付版本） | 213 passed，1 failed = 39c:1616（同上） | `c-msaa/final2-remote-summary.txt`、`final2-remote.log.txt` |

**39c:1616 不是本票造成的**：失败点在导航与清库（`gotoSongSelect` 等主菜单 10 s 不出现、`clearLibrary` 确认框不消失），不在像素读数。成对 ×6 对照（同一远端、相邻时段）：
本分支 `5cbbbeb6` 6/6 红、集成分支 `eda14dd4` 6/6 红，失败位置与耗时分布一样（`c-msaa/39c-1616-x6-mine.log.txt`、`39c-1616-x6-base.log.txt`）。并入 `eda14dd4` 之前的 `fce9e239` 上它绿过（29.7 s，贴着 30 s 上限）。

### 本机 `--gpu`

`node tools/local/e2e.mjs c-msaa 42831 --gpu tests/173-slider-edge-aa.spec.ts tests/17f-osu-argon-spinner.spec.ts tests/39d-default-skin-unaffected.spec.ts`：
12 passed；39d taiko 四帧对重截的基线差 0（`c-msaa/final-local-gpu.txt`）。终轮截图 `final-*.png`：滑条尾端圆头、边框、tick 圈、转盘弧与刻度边缘平滑。

## impeccable

没有改 `.svelte` / CSS / 文案，不适用。

## 范围外（交 leader 分诊）

1. **字形没有抗锯齿**：taiko 鼓卷 tick 的 angle-left 字形与首 tick 实心圆（`src/modes/taiko/TaikoPlayfieldRenderer.ts:2235,2239`）、摇铃星号（`:2333`），都是 `drawGlyphFitted`（`:451`）画的 Graphics 路径。官方是 `SpriteIcon`（字体贴图，自带抗锯齿；`ArgonTickPiece.cs:45-63`、`ArgonSwellCirclePiece.cs:23-31`）。关 MSAA 后成了阶梯边（`c-msaa/39d-recapture-swell-old-vs-new-x4.png` 右半的星号）。建议：建渲染器时（`create` 已是 async）用 Canvas2D `Path2D` 把字形烘成带 mipmap 的贴图，换 Sprite；39d 基线随之再重截一次。
2. **鼓卷胶囊的上下直边**：`taiko-rollbody` 是满幅胶囊贴图（`TaikoPlayfieldRenderer.ts:2696` 的九宫格），上下缘就是四边形的边，没有 MSAA 时落在半像素上会整行亮 / 灭（`c-msaa/39d-r4-drumroll-before-recapture-x5.png`）。官方 `ArgonElongatedCirclePiece` 继承 `ArgonCirclePiece`，底是 `Circle`（`ArgonCirclePiece.cs:59`，Masking 圆角容器），边缘抹过。建议：贴图上下各留 1–2 px 透明边、九宫格按内容高定尺寸，或改成 SmoothShapes 的圆角矩形（tint 照常生效）。
3. **模板遮罩的圆边**：Argon 转盘盘面遮罩（`src/modes/osu/osuArgonSpinnerView.ts:202-205`）是 Graphics 圆做 stencil，关 MSAA 后被它裁的发光边是锯齿；官方 `CircularContainer` 的遮罩着色器抹边。taiko 中缝外圈段（`TaikoPlayfieldRenderer.ts:1661` 起的竖条 ∩ 圆路径）同类。
4. **回放分析层**（`src/modes/osu/replayAnalysisLayer.ts:254-255,304-305,350`）的路径、点、环、圆盘仍是 Graphics，关 MSAA 后是锯齿；官方光标路径 `CursorPathContainer : SmoothPath`（`ReplayAnalysis/CursorPathContainer.cs:14`），点击标记是 `Circle`（`ClickMarker.cs:28`）——本票的 `SmoothPathView` 与 `SmoothShapes` 可以直接接上。
5. **39c:1616 在集成分支上稳定红**（`eda14dd4` 远端 ×6 全红，主菜单 / 选歌页导航超时与清库确认框不消失），在 129（选歌页留在屏幕栈）并入前后出现；证据 `c-msaa/39c-1616-x6-base.log.txt`。
6. 右半鼓图形整体转 π（`TaikoPlayfieldRenderer.ts:1684`）是当初为了让 Graphics 圆的接缝落到被裁一侧；SmoothShapes 没有接缝，这一转可以去掉（连同右半的反向渐变），属清理项，外观不变。

## 交付

- 分支 `impl/c-msaa`，并入集成分支 `d7905405` 后的 `c19d288d`（之后只加本报告与证据的提交）；未推送，票面 Status 未动。
- `npm run check`（`c19d288d`）：退出 0，9769/9769（`c-msaa/check-tail-final.txt`）。
- 本机 `--gpu`（`c19d288d`）：173 / 17f / 39d 共 12 passed，39d taiko 四帧差 0。
- 远端 32 个 spec（`c19d288d`）：213 passed，唯一的红是集成分支上同样红的 39c:1616。
