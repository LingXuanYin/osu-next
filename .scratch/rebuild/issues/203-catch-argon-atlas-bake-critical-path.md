# 203：catch argon 图集烘焙压在每个会话首局的载入关键路径上

**Status:** ready-for-agent

**类别**：enhancement（载入性能） · **区域**：catch 渲染器 / argon 图集
**来源**：198（c-boot，2026-11-18）的范围外发现，见 `close-2026-11-14/c-boot.md`。

## 现象

`CatchPlayfieldRenderer.create()` 会 `await startArgonAtlasBake()`（`src/modes/catch/CatchPlayfieldRenderer.ts:1631` 附近），每个页面会话的第一局 catch 都要等这次烘焙：空闲时 1.1–1.9 s，CPU 争用时 6.3–9.0 s（198 的 100 次样本）。图集与谱面、皮肤、CS 无关且确定（`argonAtlasBake.ts:7`），没有失效条件。官方的部件纹理从资源里直接载入，进游玩时没有对应的现算等待。

## Agent Brief

**Category:** enhancement
**Summary:** 先量：首局 catch 从按下开始到可游玩，烘焙占多少、是否单独拉长了载入（与谱面解码、音频解码等其他载入项并行时谁是最长的那条）。烘焙确实拉长载入的，让它不再压在关键路径上，做法按效果选，并写明理由：(a) 提前起步（应用空闲时，或选歌页选中 catch 谱面时）；(b) 把烘好的 RGBA 存进 IndexedDB，键带烘焙代码的版本指纹，之后的会话直接读；(c) 两者都做。产物逐字节不变（`argonAtlasBake.test.mts` 的钉子保留）。不在 `src/skin/` 下放二进制资源。
**Acceptance criteria:**
- [ ] 改前 / 改后首局 catch 载入时长（本机 --gpu，各 ≥ 10 次）对照写进报告；烘焙不再是最长的那条，或冷会话之外不再付烘焙。
- [ ] 19f、19f-b、39c 远端全绿；`npm run check` 退出 0。
