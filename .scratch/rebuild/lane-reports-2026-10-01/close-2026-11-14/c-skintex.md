# c-skintex 报告：175 各模式纹理桥换套时销毁旧套

分支 `impl/c-skintex`，实现提交 `0e6153c5`（基于 `76306b46`）。

## 核对

- 官方：`Skin.Dispose` 释放 `Textures` / `Samples` / `FallbackStore`（`osu.Game/Skinning/Skin.cs:350-361`），另有终结器兜底（`:335-339`）。`SkinManager` 换当前皮肤只触发 `SourceChanged`（`SkinManager.cs:123-132`），没有任何一处在换的那一刻调用旧皮肤的 `Dispose`；旧 `Skin` 是没人引用之后才被释放。票面「在新套已被渲染器提交、旧套不再被引用之后销毁」与官方一致，brief 说法成立。
- 代码：四个桥的 `onSkinChanged` 都是 `live = new XxxSkinTextures(currentSkin)`，换层提交 `live = skinTexturesFor(skin)`，旧套只丢引用。成立。
- 一个票面没写到的点：换层提交时 `onSkinChanged` 先把 `live` 换成一套空的新套，之后 commit 才换上预载好的那一套——真正的旧套是在 `onSkinChanged` 那一步被丢掉的，所以销毁必须挂在「`live` 被替换」这一处（`replaceLive`），而不是只挂在 commit 上。
- 作废的换层预载（`abort`）：渲染器的预载也可能拿着它的纹理，同样过帧再销毁（`discardStaged`）。

## 实现

- `src/modes/shared/textureSetRetirement.ts`：`retireTextureSet`（过 2 个 `requestAnimationFrame` 后调 `dispose`；无帧时钟时 `setTimeout 0`）与 `TextureOwner`（登记一套创建的全部纹理，区分「拥有 source」与「借用 source 的裁切纹理」）。数两帧的理由：提交在两帧之间的同步段里完成，第一个 rAF 回调可能排在那一帧渲染之前。
- 四个桥：每套持有一个 `TextureOwner`，`dispose()` 销毁全部（osu / taiko 含裁切与灰阶转换出来的、catch 含接盘帧组、mania 含判定帧组）。销毁之后才解完的纹理（发起方还拿着）不登记也不销毁，避免把已销毁的纹理交给调用方；它的 GPU 那份仍由 141 归还时的整体卸载放掉。
- 不改 141 的整体卸载。

## 先红 / 改后

- 先红：`src/modes/osu/skinTextureBridge.disposal.test.mts` 在改动前 2 红（整套换皮肤、游玩中换层各一条，断言「过帧后旧纹理与源图 destroyed」）。另一条「换层作废后在用的不被销毁」是防过度销毁的护栏，改动前后都绿。
- 其余三个模式的用例在实现之后补写；用把 `retireTextureSet` 临时改成空操作的方式验证：四份 disposal 用例 5 红 1 绿（护栏那条）。已还原，`textureSetRetirement.ts` 与提交一致。
- 断言内容：换的那一帧旧纹理与源图未销毁；过 1 帧仍未销毁（osu 换层用例）；过 2 帧销毁，含裁切纹理共用的 source；在用的新套未销毁。

## 回归

- `npm run check`：退出 0，9731/9731。
- 本机单测：`src/modes/*/skinTextureBridge*.test.mts` 全绿。
- 远端：见下。

## 追加：taiko 摇铃分数字体（leader 2026-11-17 追加条目）

- 核对：`loadSkinScoreFont`（`src/modes/taiko/skinTextureBridge.ts`）在模块函数里 `Texture.from(await decodeImage(url))` 自建字形纹理，不属于任何一套；渲染器 `loadTaikoSkinParts` 每局、每次换层都重新取一份，旧的从不销毁。成立。
- 处置：字体归「它所属皮肤对应的那一套纹理」：`loadSkinScoreFont(skin)` 现在是 `skinTexturesFor(skin).scoreFont()`；同一套里只解一次（失败不缓存），字形纹理登记在这一套的 `TextureOwner` 名下，随这一套过两帧退役（`dispose` 一并销毁字形与源图）。渲染器调用点不用改。
- 先红：新增 2 条用例（`taiko/skinTextureBridge.disposal.test.mts`）。改前：换皮肤后字形纹理 / 源图未销毁（红）、同一套里两次取到不同对象（红）。改后绿。临时把 `retireTextureSet` 改成空操作：taiko 的两条销毁用例红，「只加载一次」用例仍绿（它与退役无关），已还原。
- 同根因、不在本票范围的剩余：用 `loadImageTexture`（`src/skin/loadImageTexture.ts`）自建纹理、不属于桥里任何一套的几处——osu 的字体 / 旧版转盘 / 光标 / 旧版皮肤部件（`OsuPlayfieldRenderer.ts:263`、`osuLegacySpinnerView.ts:87`、`osuLegacyCursor.ts:65`、`osuLegacySkin.ts:85`）、catch 的连击数字体（`CatchPlayfieldRenderer.ts:1249`）、taiko 的旧版命中爆炸（`TaikoPlayfieldRenderer.ts:365` 的 `loadLegacyExplosions`）。

## 合并与检查

- 已并入集成分支 `0f7e4e65`（`776f8252`，无冲突）。合并后 `npm run check` 退出 0，9737/9737。

## 远端结果

- `c-skintex-regress-1`（提交 `0e6153c5`，20 个 spec，含 48u、141、39b、39c-mania-skin、39c-catch-gameplay、39j、39l、39c-skin-manage、39d 三份、39h、39e、39f、39g、39i、39m、37c、05c、36c）：第 1 块（前 10 个，含 48u 与 141）72 passed，rc=0；第 2 块 106 passed、4 skipped（既有的取图块跳过，非本票引入），rc=0。48u、141（含「第 2、3 局纹理数」判据）全绿。证据：`c-skintex/`。
- `c-skintex-regress-2`（合并后 `776f8252`，taiko 相关 10 个：18b、18d、18e-object-size、18g-swell、39j、39d-taiko、39d-default-skin-unaffected、48e、48f、21e）：70 passed，rc=0。
