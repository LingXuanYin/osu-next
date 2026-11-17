# 179：经 loadImageTexture 自建、不属于任何一套的皮肤纹理，换皮肤时不销毁

**Status:** ready-for-agent

**类别**：bug（资源泄漏，根因） · **区域**：皮肤 / 各模式渲染器
**来源**：175（c-skintex，2026-11-17）的范围外发现，见 `close-2026-11-14/c-skintex.md`。

## 现象

175 让四个模式的纹理桥在换套后退役旧套（`src/modes/shared/textureSetRetirement.ts`），taiko 摇铃分数字体已归到套里。同根因的还有几处：经 `src/skin/loadImageTexture.ts` 加载、由渲染器或部件自己持有，不属于任何一套，换皮肤时不销毁，只靠 141 归还时的整体卸载兜底：

- osu 字体：`src/modes/osu/OsuPlayfieldRenderer.ts:263`
- osu 旧版转盘：`osuLegacySpinnerView.ts:87`
- osu 光标：`osuLegacyCursor.ts:65`
- osu 旧版皮肤部件：`osuLegacySkin.ts:85`
- catch 连击数字体：`src/modes/catch/CatchPlayfieldRenderer.ts:1249`
- taiko 旧版命中爆炸：`src/modes/taiko/TaikoPlayfieldRenderer.ts:365` 的 `loadLegacyExplosions`

官方纹理都归 `Skin` 的纹理仓，`Skin.Dispose` 统一释放（`osu.Game/Skinning/Skin.cs:350-361`）。

## Agent Brief

**Category:** bug
**Summary:** 先 `git grep loadImageTexture` 列全调用点（上面六处之外的也算）。照 175 的做法把这些纹理归到所属皮肤的那一套（经 `skinTexturesFor(skin)` 的懒取方法，同一套只解一次），随套退役；调用点不再自己持有跨皮肤的缓存。不改 141 的归还卸载与 175 的退役时机。
**Acceptance criteria:**
- [ ] 先红：每处一条单测，换皮肤并提交两帧后旧纹理与源图已销毁；同一套重复取是同一对象。退役改空操作时这些用例红。
- [ ] 远端：48u（对局中换皮肤）、39 系列旧版皮肤、141、18g、受影响的 osu / catch / taiko 旧版皮肤 spec 全绿；141 的「第 2、3 局纹理数」判据仍成立。
- [ ] `npm run check` 退出 0。
