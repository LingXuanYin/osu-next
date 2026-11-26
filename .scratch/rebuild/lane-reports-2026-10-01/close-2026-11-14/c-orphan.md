# c-orphan 报告：179 经 loadImageTexture 自建的孤儿纹理换皮肤时不销毁

分支 `impl/c-orphan`（基于集成分支 `0f07f726`，集成分支至交付时未动），实现提交 `4bfbaa2b`。证据在 `c-orphan/`。

## 核对

- 官方：纹理归 `Skin` 的纹理仓，`Skin.Dispose` 统一释放（`osu.Game/Skinning/Skin.cs:350-361`）；`SkinManager` 换皮肤不立即释放（`SkinManager.cs:123-132`）。与 175 的结论一致，brief 说法成立。
- 代码：`git grep loadImageTexture` 列出的调用点比票面六处多三类，逐一核过：
  - 票面六处（osu 命中圈字体 `OsuPlayfieldRenderer.ts:263`、转盘 `osuLegacySpinnerView.ts:87`、光标 `osuLegacyCursor.ts:65`、旧版反馈 `osuLegacySkin.ts:85`、catch 连击字体 `CatchPlayfieldRenderer.ts:1249`、taiko 爆炸 `loadLegacyExplosions`）：行号全部对得上。其中 `osuLegacySkin.ts` 是**模块级** `textureCache`，只在 `onSkinChanged` 清表、从不销毁（跨皮肤共享缓存，与票面「调用点自己持有跨皮肤的缓存」一致）；taiko 爆炸借用 osu 的 `loadLayerAnimation`，所以它的纹理实际落在 osu 那个模块级缓存里。
  - 票面之外：`legacyHudKit.ts`（HUD 的数字字体 3 处、`loadSized` 量位图尺寸）、`SkinnableSprite.svelte`（量尺寸）、`KiaiGameplayFountains.ts`（喷泉粒子）。
  - `Texture.from(img)` 以 `img` 为键登记进 Pixi 的全局 `Cache`（`resourceToTexture`，`texture.on('destroy')` 才移除），不销毁就永远留着：这是泄漏的实锤，不只是「GPU 那份由 141 兜底」。
- 141 的归还卸载（`purgeTextures`）只 `unload()`、不销毁，所以套里缓存的纹理跨局复用是安全的（和 175 之前 `live` 里缓存的逐名纹理同理）。

## 处置

- **归到套里（六处 + 转盘取的三个 key）**：每个模式的 `*SkinTextures` 加 `lazy(key, load)`（osu、taiko、catch；mania 没有这类调用点，没加）。`TextureOwner` 增加 `once`（同 key 只加载一次，失败不缓存）、`loadImage`（解码并登记）、`trackCrop`（登记裁切纹理，已登记的原图不重复登记）。纹理与源图登记在这一套名下，随 175 的退役时机（换套、过两帧）销毁。175 的 `retireTextureSet` 与 141 的归还卸载没动。
  - 字体：共用件 `src/modes/shared/ownedFontKit.ts`（`loadOwnedFontKit(textures, skin, kind)`，key `font:<kind>`；字形里按 320 上限裁出的那份也登记）。osu 命中圈字体、osu 转盘分数字体、catch 连击字体经它取。
  - osu 光标：`loadLegacyCursorSkin(skin)` 成了 `skinTexturesFor(skin).lazy('legacyCursor', …)` 的薄封装，调用点不变。
  - osu 反馈部件：`loadLegacyFeedbackSkin(skin)` 同样（key `legacyFeedback`）；模块级 `textureCache` 删掉，逐图缓存（按 URL + 裁切上限）改成套里的 `frame:…` key；`loadLayerAnimation` 第一个参数改成「哪一套」，taiko 传自己的那一套。
  - taiko 爆炸：`loadLegacyExplosions(skin)` 经 taiko 那一套的 `lazy('legacyExplosions', …)`。
- **不建 Pixi 纹理（HUD 两处）**：HUD 是 DOM（字形、位图都用 `url` 铺 `<img>`），`LegacyGlyphTexture.texture` 在 `src/screens/hud` 里没有任何读者（`git grep texture -- src/screens/hud` 只剩血条的逻辑名同名字段）。所以不归到哪一套，而是源头不留：`loadSized` 与 `SkinnableSprite` 改用新的 `loadImageSize(url)`（只解码、读 `naturalWidth/Height`，不建纹理）；HUD 的三个数字字体装完立刻销毁本次建的全部纹理，字形里的 `texture` 换成 `Texture.EMPTY`。`legacyDisplaySize` 的参数类型放宽为 `Pick<Texture,'width'|'height'>`。
- **喷泉粒子（`KiaiGameplayFountains.ts`）不动**：它自己的 `#install` / `dispose` 已经销毁旧粒子纹理（含晚到的旧结果），归属明确，不属于「没有主人」。
- 渲染器 `loadOsuSkinParts` / `loadCatchSkinParts` / `loadTaikoSkinParts` 及其返回类型导出，只为单测（走生产的装配入口，换皮肤走生产 `currentSkin`）。

## 先红 / 改后

新增 9 条单测，每条断言：同一套重复取是同一对象；换的那一帧旧纹理未销毁；过 1 帧仍未销毁（osu / taiko / catch 的用例）；过 2 帧纹理与源图销毁；新一套取到的是自己的。

- 红 A（`retireTextureSet` 改空操作）：6 红（osu 4、taiko 1、catch 1），3 绿（`once` 两条与 HUD，与退役无关）：`c-orphan/red-A-retire-noop.txt`。
- 红 B（`loadImage` 不登记，等价于改前各调用点自建不登记）：6 红：`red-B-unowned-loadImage.txt`。
- 红 C（HUD 装完不销毁、位图仍建纹理）：1 红：`red-C-hud-leaks.txt`。
- 改后 9 条全绿：`green-unit.txt`。所有变异都已还原，提交树无残留。
- 没有拿旧代码直接跑新用例：旧代码里 `loadOsuSkinParts` 等没有导出，用例导入不了；红 A、B 是等价的变异证明。

## 回归

- `npm run check`：退出 0，**9746/9746**（基线 9737 + 新增 9）。末 20 行：`c-orphan/check-tail20.txt`。
- 远端 `c-orphan-regress-1`（提交 `4bfbaa2b`，19 个 spec：48u、141、18g、39e/f/g/i/m、48e、48j、39b、39c-catch-gameplay、39d 的 osu / taiko / default-skin、39j、39l、39c-skin-manage、05c）：第 1 块 81 passed、4 skipped，rc=0；第 2 块 75 passed，rc=0。48u、141（含「第 2、3 局纹理数」判据）全绿；4 skipped 与 175 报告里同样的既有取图块跳过。证据 `c-orphan/remote-regress-1.txt`、`remote-list.txt`。
- impeccable `detect --json src/screens/hud/SkinnableSprite.svelte`：`[]`（只改了脚本里的取尺寸函数，无版式改动，无需截图三轮）。

## 范围外 / 旁支

- taiko 的摇铃分数字体（175）用的是它自己的 `#scoreFont` 槽与 `loadScoreFont`，和这次的 `lazy` 是两套机制；可以并成 `lazy('scoreFont', …)`，纯整理，不影响行为。
- catch 渲染器 `loadCatchSkinParts` 里 `cropTextureToMaxDisplaySize(raw, …)`（`CatchPlayfieldRenderer.ts:1232` 附近）建的裁切纹理不登记：它们只是借用 source 的外壳，source 随套销毁后外壳不再有 GPU 资源，不构成泄漏，只是没有 `destroyed` 标记。
