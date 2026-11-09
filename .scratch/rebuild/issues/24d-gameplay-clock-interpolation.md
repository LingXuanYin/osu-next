# 24d：游戏时钟没有插值——音频时钟粒度一粗，MU 节拍器漏拍、判定时刻量化（追加票）

**Status:** done

**阻塞于**：无（24b / 24bc 已关闭）。
**性质**：parity 修复（数值 / 时序层）。**起因**：02b 终态核实（opus，2026-09-23）在追查 24bc 节拍器
偶发红时实测到的**嫌疑产品缺陷**，02b 本身只修测试地基，把它转到这里。欠账登记见 `.scratch/DEBTS.md`。

## 现状（核实方实测，开工第一步对着当前树复核）

- `src/engine/AudioClock.ts` 的谱面时间直接由 `AudioContext.currentTime` 外推（文件头注释与 `:321` 附近），
  **没有逐帧插值**。
- 云端 headless Chromium 上实测 `AudioContext.currentTime` **约 20ms 一步**量化；而节拍器的触发门槛是
  `MISTIMED_ALLOWANCE = 16ms`（`src/mods/metronome.ts:32`，对应官方 `BeatSyncedContainer`）。
  ⇒ 一帧读到的时间可能直接跨过整个 ±16ms 窗口，那一拍就不响。
- 实测：`beatLength = 500` 的**未改动**树上，节拍器有 3/11、6/11 拍才响的局；24bc 的接线用例在
  `beatLength = 500` 下 12 次红 1 次（约 8%）。24bc 现用 `beatLength = 40` 只是用每秒 25 次尝试稀释漏拍——
  它验证的是**接线**，**不覆盖逐拍精度**（注释已写明，指向本票）。
- 同一根源也会让**判定时刻**被量化到音频时钟的步长（判定窗口 OD10 的 300 窗口只有 ±20 左右，量级相当）。
  这一条是推断，**开工先实测**再下结论。

## 官方怎么做（参照树逐行复核后再动手）

| 事实 | 出处 |
| --- | --- |
| 谱面时钟链：`DecouplingFramedClock` → **`InterpolatingFramedClock`** → 偏移校正 | `pinned-b11b274d:osu.Game/Beatmaps/FramedBeatmapClock.cs:41-42, 74-88` |
| 插值：按真实经过时间在帧间推进，偏差超过 `AllowableErrorMilliseconds`（默认 `1000/60*2`）才硬对齐回源时钟 | `pinned-framework-2026.629.0:osu.Framework/Timing/InterpolatingFramedClock.cs:22, 55-58, 96-137` |
| 节拍器门槛 | `BeatSyncedContainer.MISTIMED_ALLOWANCE`（`src/mods/metronome.ts` 头注释已引行号） |

## 要建什么

1. 先实测：真实桌面 Chrome（GPU 机上跑）与云端 headless 各自的 `AudioContext.currentTime` 步长分布；判定时刻
   是否被量化。**两边数字都写进报告**——如果真实浏览器的步长远小于 16ms，就如实写「只在 headless 下显著」，
   但官方的插值结构仍然要照搬（parity 不以「真机上碰巧没事」为豁免）。
2. 照 `InterpolatingFramedClock` 给 `AudioClock` 加帧间插值（`performance.now()` 推进 + 偏差超限硬对齐），
   seek / 暂停 / 变速 / 重开四条路径的锚点语义保持不变。
3. 节拍器逐拍精度的回归用例：`beatLength = 500`、固定拍数，断言**每一拍都响**（绝对计数）；拔掉插值必须红。
4. 24bc 的接线用例可以保持 `beatLength = 40`，也可以在本票修好后改回 500——由实测决定，写清依据。

## 验收条件

1. 🔴 逐拍精度用例从真实入口出发，**修复前在云端必红**（服务器副本上用修复前代码证明），修复后绿，拔线红。
2. 判定时刻：若第 1 步实测证实被量化，补一条判定偏移的数值断言；未证实则写明实测数据并不补。
3. 既有时序相关 spec（24b、24bc、32b、36b、39b 以及 02b 的地基 helper）全量异构并发 ≥5 批零红。
4. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为；插值参数只认源码。
- 不许为了让测试变绿放宽 `MISTIMED_ALLOWANCE` 或节拍器断言。
