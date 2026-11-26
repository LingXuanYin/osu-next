# 349：故事板贴图第一次出现时卡一下（游玩中同步解码加上传）

**Status:** done

**类别**：性能 · **区域**：游玩 / 故事板 / 过渡屏
**来源**：所有者 2026-11-26 原话：「带故事板的好像会在画面切换的时候突然卡一下掉帧，我不确定官方会不会，但是我们不该有。」leader 派诊断（`diag/d-hitch`，远端 4090 合成谱复现）。

## 现象（实测，远端 RTX 4090 D，1920×1080，60 Hz）

- 故事板里新贴图第一次画到的那一帧卡：
  - 一张 1080p PNG：45–55 ms。
  - 12 张同帧出现：500–750 ms。
  - 一张 4096² 的图：280–410 ms。
  - 换背景（2560×1440 JPEG）：50–67 ms。
- 每一局都会卡，暖局也一样：贴图随场景销毁，下一局重新上传。
- 谱面背景在过渡屏第一帧上传，也卡 27–41 ms。

## 原因（已查实）

- 预载只做到 `img.decode()` 与 `Texture.from(img)` 这一步（`src/engine/backdrop/imageTexture.ts:28-49`、`GameplayScene.ts:254-262`），加载期没有触发任何 GPU 上传。
- 贴图第一次被画到时，Pixi 在主线程调 `gl.texImage2D(..., HTMLImageElement)`（`StoryboardStage.ts:465-474` → `GlTextureSystem.onSourceUpdate`）。这一步会同步把整张图重新解码一遍。
- 证据：
  - trace：这一帧里有 `Decode Image 21ms`；CPU 采样中 `texImage2D` 的 self 时间是 48 ms。
  - 微基准：同一个 img 第二次上传仍然要付全价，`img.decode()` 的结果用不上；换成 ImageBitmap 后，1080p 的上传只要 5–13 ms。
- 官方的做法（`latest-20261126`）：
  - 故事板随 Player 在后台加载，图在加载线程上解码（`PlayerLoader.cs:554-559`、`DrawableStoryboardSprite.cs:109-130`）。
  - `SetData` 后即排进上传队列（osu-framework `GLTexture.cs:247-259`）。
  - 每帧开头按预算上传：至少 1 张，累计超过 2 MP 或满 32 张就停（`Renderer.cs:53-54`、`:273-297`）。
  - 所以游玩中不会再上传。

## Agent Brief（2026-11-26 leader 分诊）

诊断全文 `<leader-scratch>/hitch-diag.md`，看「(a) 故事板」一节，修法建议照它的第 1、2、3 条。探针在分支 `diag/d-hitch` 的 `tests/zz-hitch.spec.ts`（WebGL 包装读上传次数与 MP、各实验臂），拷进你的分支改，不并那个分支。

**做什么**（两步要一起做，只做一步不够）：
1. **解码换成 `createImageBitmap`**：故事板图片和谱面背景都换。
   - 用 `createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })` 解码，纹理源的 `alphaMode` 设为 `'premultiplied-alpha'`。
   - 先补一条像素对照用例，先红：半透明 PNG 走旧路径和新路径各画一次，逐像素比较。色彩空间转换（`colorSpaceConversion`）保持和旧路径同样的结果，用这条用例定下来。
   - `imageTexture.ts` 文件头注释里写着当初没换的原因，读它，改完把注释更新掉。
2. **上传挪到加载期，按官方预算分帧做**：
   - 每解完一张就排进上传队列。
   - 过渡屏期间每个 rAF 照 `Renderer.cs:278-297` 的规则调 `renderer.texture.initSource(texture.source)`：至少 1 张，累计超过 2 MP 或满 32 张就停。
   - 起播前等队列排空（并进现有的起播等待）。
3. **边界**：
   - 上下文丢失、`purgeTextures` 卸载之后要能重传：留住能重建的来源（原始字节或 bitmap）。不要上传完就 `close()` 掉唯一的来源。
   - 显存照官方整份常驻。

**验收**（对原因的检查，不是「多跑几次不卡」）：
- 用 zz-hitch 的 WebGL 包装读 `summary.uploads`。
  - 修前：`playing` 段 59–63 次、86–95 MP。
  - 修后：故事板与背景的上传全部落在加载段，`playing` 段的 image / bitmap 上传为 0。
  - 加载段每个 rAF 间隔内，要么只传了 1 张，要么累计 ≤ 2 MP 再加最后 1 张。
- 各实验臂最长帧 ≤ 2 个周期（≤ 33.4 ms）。
- trace 里游玩段主线程没有 `Decode Image`。
- 像素对照用例绿。
- 受影响 spec 全跑：`timeout 30 git grep -l -i "storyboard\|backdrop\|imageTexture" -- tests` 机械列出。
- 加载时长：报告修前修后过渡屏的时长（合成故事板那一臂），说明多出来的时间花在哪。

**不动的**：故事板解析与时间轴、判定、计分。视频没有覆盖（合成不了），报告里写一句。

## Comments

- 2026-11-26 leader 关票：并入集成分支 `701fb3fbc`。故事板与谱面背景改用 `createImageBitmap(premultiply)` 解码（SVG 留在 img 路径），上传挪到过渡屏期间按官方 `Renderer.cs:273-297` 的预算分帧（至少 1 张，超 2 MP 或满 32 张停），起播前等队列排空；上下文丢失与 purge 后可重传（bitmap 留到 dispose 才 close）。验收：游玩段 img/bitmap 上传基线 23 遍共 630 次 → 改后 79 遍全 0；加载段 2136 个 rAF 间隔预算违规 0；游玩主线程 Decode Image 0；像素对照（预乘、iCCP 色彩空间反例能分出差别）先红后绿。加载耗时：冷 sb-cc 2676 → 2903 ms，其余三格差 16 ms 以内。**偏离**：实验臂 ≤ 33.4 ms 未全达成，故事板臂 31 遍里 10 遍超标（基线 15/15）；超标帧 15 个里 14 个同帧没有上传，臂内外无上传长帧密度相当（0.119/s 对 0.134/s），1449.9 ms 那帧在 GPU 进程光栅化，按「本票原因已消除、残留另开」收。已知：prefetch 并发槽要等上传入队，冷 sb-cc 起播晚 227 ms（原因未隔离）；ImageBitmap 在 CPU 侧常驻（4096² 一张 64 MB）。探针 `tests/zz-hitch.spec.ts` 门控 `OW_HITCH_PROBE`。sonnet 审查小改后通过。合并后 `npm run check` 0 失败。
