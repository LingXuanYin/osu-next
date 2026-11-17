# 175：各模式纹理桥换套时不销毁旧纹理

**Status:** done

**类别**：bug（资源泄漏，根因） · **区域**：皮肤 / 各模式纹理桥
**来源**：141（c-pixi，2026-11-17）的范围外发现，见 `close-2026-11-14/c-pixi.md`。

## 现象

`src/modes/osu/skinTextureBridge.ts` 的 `onSkinChanged(() => { live = new OsuSkinTextures(currentSkin) })` 换套时只丢旧套的引用，不销毁；taiko / catch / mania 同构。141 之前旧纹理随每局销毁的 WebGL 上下文一起释放；141 复用应用之后，GPU 那份由归还时的整体卸载兜住，但旧套的 JS 对象与源图仍挂在 Pixi 的内部表里，直到卸载那一刻。对局中途换皮肤时，旧套在新套生效前仍在屏幕上，不能立即销毁。

官方纹理归 `Skin` 所有，`Skin.Dispose` 释放它（`osu.Game/Skinning/Skin.cs:350-361`）。

## Agent Brief

**Category:** bug
**Summary:** 先核对官方换皮肤时由谁、在什么时机调用 `Skin.Dispose`（`SkinManager` 的当前皮肤切换路径）。照官方给纹理桥加上旧套的释放：在新套已经被渲染器提交、旧套不再被任何显示对象引用之后销毁旧套（下一帧或下一次提交之后）。不改 141 归还时的整体卸载（它仍是兜底）。
**Acceptance criteria:**
- [ ] 先红：单测断言换套之后（提交一帧后）旧套纹理已销毁，对局中途换皮肤那一帧旧套仍可画。
- [ ] 48u（对局中换皮肤）、107、141 的 spec 在远端全绿；141 的「第 2、3 局纹理数」判据仍成立。
- [ ] `npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `9597b18d`。c-skintex 做完，并入 9597b18d（合并后 check 9737/9737）。四个模式纹理桥换套后旧套过两个 rAF 销毁（Skin.cs:350-361；SkinManager.cs:123-132 换皮肤不立即释放），作废的换层预载同样处理；taiko 摇铃分数字体归入套随之退役。先红 osu 2、taiko 2；退役改空操作 5 条红。远端 20 spec 178/178（141 纹理数判据仍成立）、taiko 10 spec 70/70。其余经 loadImageTexture 自建的孤儿纹理 → 179。报告 close-2026-11-14/c-skintex.md。
