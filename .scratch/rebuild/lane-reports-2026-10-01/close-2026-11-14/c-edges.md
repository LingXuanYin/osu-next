# c-edges：185 关掉 MSAA 后仍是阶梯边的图元

分支 `impl/c-edges`；证据目录 `c-edges/`。合同是票 `185-msaa-off-remaining-aliased-edges.md` 文末的 Agent Brief。

## 结论

票面五项都已改成带抗锯齿的做法，先红 / 改后用同一个 spec（`tests/185-msaa-off-edges.spec.ts`，DPR 1 / 2）：旧代码远端 6 条全红，改后远端 6 条全绿。taiko 的 39d 基线按规定同一批重截。

| 项 | 改法 | 先红读数（旧代码，远端） | 改后 |
| --- | --- | --- | --- |
| taiko 鼓卷胶囊上下直边 | 九宫格贴图换成 `SmoothShapes.roundRect` 胶囊（官方 `DrawableDrumRoll` 是圆角容器，同样按距离抹边） | 上 / 下缘部分覆盖 0/380、0/759 | 过门槛（≥ 0.6） |
| taiko tick 字形（V 形）与首 tick 圆 | V 形 = `taiko-glyph-chevron` 白色贴图（不画 `Graphics` 路径，官方是 `SpriteIcon`）；首 tick 圆 = `SmoothShapes.disc` | 圆 0（轮廓长 168 / 337）；V 形 0（门槛 750 / 1500） | 过门槛 |
| taiko 摇铃中心星号 | `taiko-glyph-asterisk` 贴图 | 18（门槛 51）、25（门槛 102） | 过门槛 |
| taiko 中缝（鼓面外圈段） | 新增图元 `discRect`（圆与居中矩形的交，着色器算距离），内盘段 `roundRect` 半径 0；鼓面右半不再转 π（改用同一份渐变，转 0） | 竖边部分覆盖 0/36、0/144 | 过门槛（≥ 0.6） |
| osu Argon 转盘盘面圆边 | 去掉模板遮罩，改 `WorldCircleClip`：盘里每个元素（填充圆、刻度、环弧、进度弧、发光）在着色器里乘到圆边的覆盖率（官方 `CircularContainer` 的 `sh_Masking.h` 就是按距离抹边） | 52/86、44/86（0.60、0.51） | 0.72–0.84，门槛 0.66 |
| 回放分析层（光标路径、点击标记、逐帧标记） | 路径换 `SmoothPathView`，圆点 / 环 / 半环换 `SmoothShapes`（新增 `halfRing`） | 折线 58/622、281/2924；点击外环 0/119；逐帧标记 0/96、0/352 | 过门槛 |

## 要点与取舍

- 回放分析层的真实路径是 `src/modes/osu/replayAnalysisLayer.ts`（票面写的 `src/replay/replayAnalysisLayer.ts` 不存在）。
- taiko 轨道条 `bar`（纯 `Graphics` 矩形）没动：官方的 `Box` 不设 `EdgeSmoothness` 就没有抗锯齿，照官方保留。
- 盘面圆边的读数辨别力弱于其余几项：Argon 的进度弧外缘本来就压在盘面圆上，旧代码里弧自己有抗锯齿，所以旧读数 0.51–0.60 不是 0。度量只量左右进度弧两段（±22 度），门槛 0.66 夹在旧 0.60 与新 0.72 之间。真正被圆裁出边的是进度弧填充 / 发光、盘内填充圆，这些只有在转盘转起来时才有，本 spec 没有造转动的回放，只靠截图目视确认（见下）。
- 校准过程：先红的第一版门槛（tick 圆 / V 形 / 星号按占比）旧代码也能过，改成按轮廓长度算绝对门槛，V 形只取整个落在胶囊里的，星号区域收到墨迹框；中缝只量边位置落在像素中间（小数部分 0.15–0.85）的那一侧；转盘只量进度弧两段。每次校准都对旧代码重新读数（`c-edges/remote/red-*.log.txt`）。
- 新增文件：`src/skin/svg/taikoTextures.ts`（两个字形贴图，纯 ASCII、满白、可 tint；墨迹框常量由单测钉成 Pixi `GraphicsPath` 的包围盒）；`SmoothShapes` 的 `halfRing`、`discRect` 两种图元，`WorldCircleClip`、`ClippedSprite`（`engine/smoothShapesView.ts`）；着色器预热多了带 `#define CLIP` 的两个程序变体（`engine/shaderWarmup.ts`）。

## 字形贴图为什么不开 mipmap（远端发现）

- 第一版字形贴图开了 mipmap。本机 `--gpu`（Windows D3D11）重截的基线，远端（Linux + NVIDIA 的 ANGLE GL）跑 39d 红：t=4500 有 1398 个像素差 > 16（最大差 58），V 形边缘整体偏弱约 0.2 像素；t=7300 为 123 个（最大差 81），超过 K=100。胶囊、tick 圆、判定圈等图元（着色器按距离算覆盖）两边一致。
- 判别实验：同一份代码不开 mipmap，远端与本机的失败帧逐像素比，只差 5 / 8 个像素；开 mipmap 时差 1398 / 123 个。所以差异来自 mipmap 的取级 / 生成，不是光栅化或图元。
- 改法：字形贴图不开 mipmap，改按 720p 画布上显示尺寸（V 形约 53 px 高、星号约 25 px 高）的两倍烘（`TAIKO_GLYPHS.scale`：V 形 0.11、星号 0.034，`svgDataUri` 再 3 倍栅格），常见显示缩小 ≤ 2 倍、DPR 2 放大 ≤ 2 倍，双线性采样足够。重截基线后远端 39d 四帧超出 5 / 5 / 5 / 8 个（T=16 / K=100 不变）。
- 代价：窗口远大于 720p 时（如 4K 且 DPR 1）字形会略软（放大 ≤ 2 倍双线性）；要更锐需要按显示尺寸分档烘贴图，本票没做。
- 证据：`c-edges/remote/` 下 `39d-remote-mip-reading.txt`（开 mipmap 的远端读数）与 `39d-remote-after.txt`（不开之后）。

## 截图三轮（元件级，DPR 1 / DPR 2，亲眼看）

| 轮 | 看到的 | 证据 |
| --- | --- | --- |
| r1 | 远端 DPR 2 整帧：鼓卷胶囊、首 tick 圆、V 形、摇铃星号、转盘进度弧与刻度、点击标记全部平滑 | `c-edges/shots/after/*.png` |
| r2 | DPR 1 放大 6 倍：胶囊左端圆头、中缝竖边与盘面圆弧、点击标记半环的平切口（竖直，位置与改前一致）均为 1 像素坡度，无台阶 | `c-edges/shots/zoom/` |
| r3 | DPR 1 放大 14 倍的摇铃星号：改前（`star-before.png`）是整格阶梯，改后（`star-after.png`）是 1 像素坡度的抗锯齿辐条。转盘左进度弧外缘：改前（`before-spin-dpr1.png`）弧自带抗锯齿，目视已大体平滑，改后（`spin-dpr1.png`）略更均匀——这一项两版目视差别很小，判据靠读数（见上） | `c-edges/shots/zoom/` |

没有跑 impeccable `detect`：本票没有改 `.svelte` / CSS / 文案，只改了 Pixi 画布里的图元与贴图。

## 39d taiko 基线重截

- 本机 `--gpu`，T=16 / K=100 不变。
- 重截前不带 `OW_39D_RECAPTURE` 的读数：t=1500 为 0 个超出（最大差 6，判定圈与小节线没动）；t=2450 为 263 个、t=4500 为 2896 个、t=7300 为 189 个。逐帧放大对过：超出点包围盒落在鼓卷胶囊头 / 胶囊上下缘 / V 形 tick / 摇铃星号上，基线是阶梯边、新图是抗锯齿边，没有位置或颜色的差（`c-edges/shots/39d/`，读数在 `c-edges/remote/39d-before-recapture-readings.txt`）。
- 第一次重截（字形开 mipmap）后本机再跑四帧最大差 0，但远端红（见上节）；字形改不开 mipmap 后**第二次重截**（提交 `cc649fcf`），本机再跑四帧超出 0、最大差 0，远端 39d 四帧超出 5 / 5 / 5 / 8 个、全绿。
- 基线与代码在同一张票里提交（`a9ed237b` 第一次、`cc649fcf` 第二次，提交信息点名 185）；39d 头注释写了 185 重截的说明，失败帧同时写进 `OW_ARTIFACT_DIR`（远端队列拉得回）。

## 验证

| 项 | 结果 |
| --- | --- |
| 先红（旧 src + 终版 spec，远端） | `c-edges-185-red-4`：6 failed（`c-edges/remote/red-4-old-src-new-spec.log.txt`） |
| 改后（远端） | `c-edges-185-green-2`：6 passed（`c-edges/remote/green-2-new-src-new-spec.log.txt`，字形还开着 mipmap）；终版（不开 mipmap、V 形门槛 1.5 × 高）`c-edges-185-green-4`：185 spec ×3 共 18 条 + 18g T7 ×3，21 passed |
| 本机 `--gpu`：185 spec | `node tools/local/e2e.mjs c-edges 42921 --gpu tests/185-msaa-off-edges.spec.ts`：6 passed（1.9m） |
| 39d taiko | 本机 `--gpu` 重截后 1 passed，四帧最大差 0；远端 `c-edges-185-green-3` 超出 5 / 5 / 5 / 8 个，通过 |
| 远端回归（合并最新集成分支 `4095d531` 之后） | `c-edges-185-final-00 / 01 / 02`：57 个 spec 文件（19 / 36 / 39 / 47 全部像素类 spec + taiko / osu 转盘 / 回放分析层相关 + 185 本身），342 passed、4 skipped（存量跳过）、0 failed |
| `npm run check`（`set -o pipefail`） | exit 0，9778 / 9778（合并最新集成分支之后）（尾部 20 行在 `c-edges/check-tail.txt`） |

## 范围外 / 旁支

- 票面 `file:line` 里回放分析层的路径写错（见上），已按实际路径改。
- mipmap 的取级本机 D3D11 与远端 ANGLE GL 不一致（本票实测，同一帧字形边缘差到 58 / 255）：仓里另有开 mipmap 的纹理（catch Argon 图集 `modes/catch/argonAtlasTexture.ts`、mania `ManiaArgonStage.ts`），它们的像素类 spec 在远端绿，没发现问题，但换环境重标基线时是同一个风险点。
- 字形贴图在远大于 720p 的窗口（如 4K、DPR 1）会略软（放大 ≤ 2 倍双线性）；要更锐，按显示尺寸分档烘贴图或改成着色器里的解析形状，本票没做。
- 转盘转动时的圆形裁剪（进度弧填充 / 发光被盘面圆裁出的那一圈）没有像素度量覆盖，原因见上；如果要补，需要一个带真实转动输入的回放夹具，另开票。

## 回归

- 清单：`c-edges/remote/regression-list.txt`（57 个 spec）；三批结果摘要 `c-edges/remote/final-0{0,1,2}-summary.txt`。
- 中途出过的红，都已查清：
  - 39d taiko 在远端红：字形开 mipmap 所致，见「字形贴图为什么不开 mipmap」，已改并重截基线，远端绿。
  - 185 DPR 1 的 V 形门槛 2 × 高读 710 / 750：贴图改成 2 倍缩小后边上有一部分像素落在整值上，门槛改 1.5 × 高（旧代码仍是 0），远端 ×3 绿。
  - `27-3-watch-controls.spec.ts:100`（长按连发间隔，容差 15 ms，读到 32 ms）与 `18g` T7（判定后 100 ms 读 tick）各红过一次，都是按真实时间采样的用例；同一提交单跑 ×3 全绿（`c-edges-185-reg-3`、`c-edges-185-green-4`），终版回归里也绿。与本票无关，未改。
