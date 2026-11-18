# 228：共享 logo 隐藏用 `visibility: hidden`，露面那一帧整组重光栅（官方 Hide 只是 Alpha=0）

**Status:** done

**类别**：bug（性能 / 观感 parity） · **区域**：共享 logo
**来源**：223（c-logo，2026-11-18）的范围外发现，见 `close-2026-11-14/c-logo.md`。

## 现象

`src/screens/sharedLogo/SharedLogo.svelte:404` 的 `.shared-logo.is-hidden:not(:focus-within) { visibility: hidden }` 让隐藏期间浏览器丢掉 logo 的合成分块，露面那一帧球、三角纹、频谱环全部重光栅。223 并入后 204 结算页用例远端 ×20 仍有 1/20 红（藏掉 logo 的变体 0/20），可疑处就是这一帧。官方 `Hide()` 只把 Alpha 置 0，选歌页恢复时 `SongSelect.cs:778-784`（`logo.Hide()` 后 `FadeIn`），纹理一直在。

## Agent Brief

**Category:** bug
**Summary:** 隐藏改为保留合成层的做法（透明度 0 一类），同时保住隐藏时的语义：不进 Tab 顺序、不进无障碍树、不接指针；49w 的焦点规则（持有焦点时不隐藏、焦点离开后照常隐藏，见该注释与 `.scratch/rebuild/issues/49w-logo-handoff-focus-diameter.md`）保持。先写先红：露面那一帧 logo 图层不重光栅（223 的光栅计数做法见 `tests/223-shared-logo-handoff-raster.spec.ts`）。
**Acceptance criteria:**
- [ ] 先红用例改前红、改后绿（远端 ×5）。
- [ ] 204 结算页用例远端 ×40 与「藏掉 logo」变体同一时段成对跑，读数写进报告。
- [ ] 49w、05e、05d、155、223、204、43j、05b-r11 远端全绿；impeccable detect 对改过的 `.svelte` 处理完；视觉三轮；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `acb06003`。c-logohide 核对，报告并入 acb06003。票面假设不成立：露面帧 logo 子树光栅只有 0.1 ms，改 inert 后 204 ×40 读数不变（3/40 对 3/40），没有产品改动。以 wontfix（假设被证伪）关；204 残余来自共享 logo 但不在光栅，转 231 用 trace 查。报告 close-2026-11-14/c-logohide.md。
