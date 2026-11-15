# 108：故事板 `UseSkinSprites` 精灵名撞上内置素材名时不画

**Status:** needs-triage

**类别建议**：bug · **区域**：故事板 / 皮肤
**来源**：收尾批次段 c-skin3（48u，2026-11-16）实现方回报

## 现象

故事板开了 `UseSkinSprites`，精灵名又恰好和内置素材同名（如 `hitcircle`）时，这个精灵画不出来。37c 起就有这个问题，48u 只是让它在游玩中切开关时也会触发。

- 现象：截图实测。
- 机理：读代码推断，没有单独证实。

推断的机理（行号以 16cbf132 为准）：
1. 内置层答应提供这个名字（`src/storyboard/skinSpriteSource.ts:24`），给出 SVG data URI。
2. 纹理缓存按缓存键猜 MIME（`src/engine/storyboardStage/textureCache.ts:168` → `src/engine/backdrop/imageTexture.ts:19-26`）。键没有扩展名时猜成 `image/png`，SVG 于是解码失败，精灵不画。

官方依据：pinned-b11b274d `DrawableStoryboardSprite.cs:108-131` 写的是 `skin.GetTexture(path) ?? textureStore.Get(path)`，精灵不会因为取不到图而不画。

## 建议做法

解码 data URI 时用它自带的 MIME，不按键名猜。先做一份含同名精灵的合成故事板，确认现象与机理。

## 证据

- c-skin3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-skin3.md`「范围外发现」2。
