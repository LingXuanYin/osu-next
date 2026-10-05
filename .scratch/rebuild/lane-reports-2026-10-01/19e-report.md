<!-- 2026-10-06 leader 归档：19e 实现方（opus）最终回复原文，未改动；harness 拒绝子 agent 写 .md 报告，故由 leader 代存。末尾「附录」为 leader 从实现方工具调用记录提取的看图清单。 -->

19e is done. Every planned cloud run is green, and slot `19e`:42190 is released. Before the release, two results went outside expectations and I reported both to you:

- **r3 A-combo300-t16 went red** because the screenshot was missing the whole additive glow layer. The 3 consistency probes could not see that glow at t16, so the frame was accepted. You approved a 4th probe, and I reran everything on the new instrument.
- **r3b caught one incomplete in-page readback** (A-combo10-t50): screenshot complete, readback missing every normal-blend Graphic. This undermines the earlier "(b) capture chain" classification. You have since withdrawn it as D68 → 19g.

Following your instructions, I then made two comment-level edits after the runs:
- **19e spec:** the "(b) / 截图链 / 产品画了" wording is now "成因未定性，见 DEBTS D68 / 19g". One annotation string changed with it; that annotation only appears when the readback has no glow, which never happened.
- **Renderer :1186:** `bakeGlowTexture` is corrected to `createHitLightingTextures` / `bakeGlowAlpha`.

Neither edit changes any code path. Both diffs are saved, and `npm run check` passes after them (EXIT 0, 2093/2093).

## Delivery
- **Worktree:** `<remote-workdir>`, branch `rebuild/19e-hit-lighting`, base `<pruned>`, no rebase. The lanes HEAD moved on with changes only under `.scratch/` and to `SongSelect.svelte` / `logoVisualiser.ts`, none of which overlap my files.
- **Staged one file at a time, not committed (13 files):**
  - Product: `src/modes/catch/CatchPlayfieldRenderer.ts`, `CatchRuleset.ts`, `src/skin/legacyTextureSize.ts`.
  - Unit tests: `CatchPlayfieldRenderer.hitLighting.test.mts`, `CatchPlayfieldRenderer.plateStack.test.mts`, `CatchRuleset.comboAtJudgement.test.mts`, `legacyTextureSize.test.mts`.
  - e2e: `tests/19e-hit-lighting.spec.ts`, `tests/19d-catch-plate-stack.spec.ts`, `tests/19b-catch-dash-afterimage.spec.ts`.
  - Helpers: `tests/helpers/catch19e-analysis.ts`, `catch19e-fixtures.ts`, `catch19e-glow-footprint.ts` (new).
- **Bytes that ran vs final:**

  | File | Ran (sha prefix) | Final | Change |
  |---|---|---|---|
  | Renderer | `82497527` | `bec02b40` | comment only |
  | 19e spec | `1c438360` | `dc68815b` | wording only |
  | 19b spec | `47447144` | unchanged | — |
  | Footprint helper | `02266670` | unchanged | — |
  | Analysis | `5d8d89b0` | unchanged | — |

- **Evidence:** `<shared-evidence>`, 46 files, `sha256sum -c SHA256SUMS` passes. Earlier rounds are in `19e-r1b/`, `19e-r2/` and `19e-r3/`.

## Official rule table
The full table, with line references, is in the renderer comment at `CatchPlayfieldRenderer.ts:481-506` and the constant comment at :509-522. All references are to `pinned-b11b274d` and `pinned-framework-2026.629.0`. The key rules:
- **Box:** 20 units, BottomCentre (`ArgonHitExplosion.cs:30-32`). It sits on the catcher top (`Catcher.cs:161-165`), so the box centre is 10 local units above the catcher line.
- **tall layer:** 2×20 box, Glow R15, Roundness 15 (`:40-53`, `:71-78`).
- **largeFaint layer:** 20×20 box, Glow R50. Its colour is `ValueAt(0.2, accent, White)` (`:54-66`, `:80-86`; `Interpolation.cs:258-278`).
- **Blending:** Glow is always additive (`CompositeDrawable.DrawNode.cs:142`). The alpha field follows `DrawNode.cs:118-164` and `sh_Masking.h`.
- **Envelope:** `FadeOutFromOne(400)` (`:98`). Lifetime 401 (`HitExplosion.cs:51`, `Transformable.cs:59-79`); the visible window is [0, 400).
- **tall scale:** OutQuint 200 ms to (1.1, 20·clamp(combo/200, .35, 1.125)), then In 600 ms to (1.1, 1) (`:100-108`). Droplet and TinyDroplet get no tall scaling.
- **Scale chain:** S (`:93`) × 2S (`Catcher.cs:318/495`); X = Position·2S. The glow follows the catcher (`Catcher.cs:147/161/224/402-403`).
- **AccentColour:** taken from `Catcher.cs:224`. Banana overrides it (`Banana.cs:33-48`).

## Old → new
| Item | Old | New |
|---|---|---|
| Hit lighting | Default-style Graphics disc, 18 px, peak alpha 0.3, 450 ms window with 50 ms fade-in | Argon two-layer glow as in the table above; no fade-in; 400 ms window |
| Banana glow colour | combo colour (`fallbackKindColour`) | `bananaColour(o.time)`, the same as the banana itself |
| `comboAtJudgement` | did not exist | new field on CatchRuleset, cleared to null when a seek rewinds the judgement |
| D37 | catch had its own copy of `cropTextureToMaxDisplaySize` | catch calls the shared `legacyTextureSize.ts`; an oracle test on the old function body checks they match |
| D38 | per-frame `filter` plus a full scan | in-place compaction, sorted insert, suffix pop, binary-search window, return of visuals via the assigned map; equivalence checked against an oracle on random seek/advance sequences |
| 19d spec | sample at 3401, expect 3 entries | sample at 3450, expect 2 (window 450 → 400; 3401 was exactly on the expiry edge) |
| plateStack unit test | `hitLightingAlpha` checked for 50 ms fade-in; asserts PEAK=0.3 and window 450 | checked for 1 − t/400; PEAK constant deleted; window 400 |

**19b :479 (now :488), the change you authorised:**
- **Old measurement:** sample every afterimage that overlaps nothing. With the Argon glow in place this went red on G: `pixel=[55,25,10] bg=[5,5,6]`, difference 20. Turning glow alpha to 0 made it 8/8 again, so the glow was the cause.
- **New measurement:** additionally skip any afterimage where the independent model predicts glow > 1 LSB at the sampled pixel (maximum over the pixel centre and its 4 corners). The background point (5,5) gets the same check. Thresholds are unchanged: G/B < 20, |aRed − pred| ≤ 0.03, checked ≥ 3.
- **Footprint formula:**
  - glow = α(t)·(tall·tallF(u/sx, v/sy) + faint·faintF(u, v)), where u = (x − cx)/k.
  - cx = catcherX + localOffsetX·2S at the snapshot moment, because the glow follows the catcher. k = S·2S·ts.
  - faint stays ≤ 1 LSB once |u| ≥ 56.9 local units, which is about 55.5 CSS px or 37 osu px at CS4.
  - Source: the 19e independent model, plus a check that the model's box centre matches the hook's `render` centre to within 1e-6.
- **New result:** checked 4, skipped 1 (x = 432.7, predicted 23.08 LSB). Predicted glow is 0.00 at every checked point; glowAtBg is 0; worst is 0.0130.
- **Mutation replays on the slot copy:**
  - "tint 改黄": red on G, `[37,36,8]` against bg `[5,5,6]`, difference 31. The original 19b report had `[37,36,8]`, difference 28.
  - Black colour: red on worst = 0.323 (10.8× TOL).
- The black run also shows that the 0.013 comes from the backdrop being +2/+1/+2 brighter at the sample point than in the corner, not from glow.
- The full 19b spec passed 8/8 twice.

## TOL: pre-registered vs final
| TOL | Pre-registered | Final | Basis |
|---|---|---|---|
| zeroDiff / saturation / centreToLine | 1 / 250 / 1 | unchanged; centre becomes max(1, noise) | your rulings |
| calibrationSlope / intercept / residualMax | 0.04 / 1.5 / 4 | unchanged | observed 0.989–0.997, \|intercept\| < 0.07, far-field residual 1.30–1.75 |
| crossing | max(0.75, 2%·pred) | max(0.75, 2%·pred, noiseTol) | N = 1 LSB, noiseTol = N/(α·C)/\|dpred/dpos\|, applied uniformly; only t300 gets wider; worst ③ −2.07 px vs 6.14 |
| ratioRel / hookGeometry / backdropMax / catcherBarMin | 0.025 / 1e-6 / 1 / 240 | unchanged | |
| `DEQUANT_WINDOW_LSB` | — | 2 | ±1 left fewer than 4 samples on steep profiles; windows of 2 and 3 agree |
| rim (MSAA) | — | −tol ≤ D ≤ pred + tol; absorbed ≤ 654 / 574 / 494 | your condition 2; observed max absorbed 180 / 72 / 24, 0 violations; S scaling only errs wide |
| Capture precondition | — | 4 probes agree within zeroDiff; up to 3 re-captures, then red | |
| `GLOW_PROBE_MIN_LSB` 6 / `GLOW_DEFICIT_TOL_LSB` 2 | — | new | used only to classify and annotate, never asserted |

**Probe 4 (your item 2).** This is the predicted "with glow minus without glow" at probe 4, max channel, in LSB:

| t | Delta (LSB) |
|---|---|
| 0 | 36.9 – 37.9 |
| 16 | 35.4 – 36.4 |
| 50 | 32.3 – 33.1 |
| 200 | 17.4 – 20.5 |
| 300 | 9.2 – 9.5 (weakest, 9.2× zeroDiff) |

None of these is clamped: base plus prediction is at most 245.

## E1–E6 on the final instrument (multiples of TOL)
- **E1:** ③ 30–59×, slope 13–16× (B CS6 29×), residual 28×; ① and ② are saturated or null; B is all red.
- **E2:** ① 14–16×, ③ 9.6–26×, slope 6.4–8×.
- **E3:** combo ratios 26× / 27.6× / 4.4×; ③ for combo 10 at 61–93×.
- **E4:** easing 25×; ③ at t50 31×.
- **E5:** 16 structural violations; sy up to 20.01 against an expected 1.
- **E6:** hook α(0) = 0; t16 L0.15 at 20.4×.

All match r2.

## r3b (19e spec)
- 6/6 passed.
- 7 frames needed one re-capture each, all consistent afterwards. `readbackHasGlow` was never false, so no frame was missing glow on both sides.
- Readings match r2: ① 34.03–34.19; ② 9.75 / 7.50 / 5.57; ratios 1.751 / 1.300 / 1.347; combo ratios 2.855 / 3.213 / 1.125; easing 0.776 / 0.970.
- I looked at all 5 full-screen PNGs and each matches `predictions-r3.txt`:
  - the pillar extends below the catcher;
  - combo 300 is taller than combo 200;
  - the banana pillar is orange-yellow and offset about 29 px right;
  - droplets have no pillar;
  - no hard-edged disc.

## Notes you asked for
- **D64:** backdrop layers are hidden and backdropMax is measured each frame (observed 0).
- **D65:** t < 200 frames only use the pillar column ≥ 62 units above the box centre; calibration and ① use t200 and t300.
- **In segment:** cannot be told apart from other easings; only the Quad envelope is pinned.
- **tinyDroplet:** structural evidence only.
- **Texture resolution:** the glow is a pre-baked texture stretched with bilinear filtering; the far-field residual is ≤ 1.75 LSB.
- **Colour space:** `ValueAt` interpolates per component on sRGB bytes, and blending happens in 8-bit space, both as in the official code.
- **Pixi alpha truncation** (`updateRenderGroupTransforms.mjs:100`) is not registered. It explains the −0.05 / −0.22 / −0.33 LSB bias.
- **MSAA is not registered**, for three reasons:
  - the official framework has no MSAA; there is only a comment at `GLRenderBuffer.cs:48`;
  - the difference is confined to quad edges one device pixel wide, and the project rule is 照结构不照像素;
  - turning antialias off would alias the `Graphics` shapes.
- **#4 counts by round:**
  - r1: 2 empty canvases.
  - r1b: 4 of 46 frames.
  - diag4a: 0 of 39.
  - diag4b: 4 of 39.
  - r2: 5.
  - r3: 2 caught, plus 1 missed (combo300 t16, which went red).
  - E rerun: 33 rejected attempts in total; the only one that stayed red was E1 A-combo200-t0, 4 identical attempts over 35 rAFs.
  - r3b: 7, one of them the incomplete readback.
- **Red condition:** a frame is still inconsistent after 3 re-captures. Cause unclassified (D68 / 19g).
- **Raw material for 19g:** `19e-r3b/D68-raw-incomplete-frames.tsv`. It lists each event by run, frame, missing batch, which side was incomplete, rAF count, and re-capture outcome, plus:
  - the paths of the 4 E1 screenshots;
  - diag4a/4b conclusions and scripts (`.tmp/19e-e2e/diag-run.tmp.sh`, `diag4/`, `diag4b/`);
  - the load anomaly: on 2026-10-06 at 01:29:54 and 01:30:24, vite reported `Port 42190 is already in use` although `/proc/net/tcp` showed nothing listening; load average was 38.24 at 01:32:48.

## DEBTS text, ready to paste (I did not touch DEBTS.md)
- **D37, status column:** ✅ 已关闭（19e，2026-10-06）：catch 删除本地 `cropTextureToMaxDisplaySize` 副本，`create()` 改为调用 `src/skin/legacyTextureSize.ts`（上限 160 作参数传入）；全仓唯一实现。等价性由 `src/skin/legacyTextureSize.test.mts` 以旧 catch 函数体作 oracle 对拍钉住。
- **D38, status column:** ✅ 已关闭（19e，2026-10-06），附 2 条残留：条目数组按 `startTimeMs` 稳定有序插入（`insertByStartTime`）；第 1 步 `filter` 改原地压缩（零分配）；第 3 步改尾部弹出；渲染段改二分窗口下界（`hitLightingWindowStart`）并按 `hitLightingAssigned` 归还出窗视觉（O(活着的)）。可见集合不变：`CatchPlayfieldRenderer.hitLighting.test.mts` 以 <pruned> 旧算法作 oracle，随机 seek/advance 逐帧对拍条目集合、可见集合、钩子顺序（含同帧 ulp 乱序自检）。**残留 ①**：第 1 步「未判定」谓词不是 `startTimeMs` 的函数，仍是每帧一次 O(n) 扫描（零分配），不是官方 `LifetimeEntryManager` 的 O(alive)。**残留 ②**：乱序插入（只在一次向前 seek 同帧判定 `o.time < t/2` 的早期物件、出现 ulp 乱序时）右移尾部，O(n)，罕见。
- **D40, append to the end of the row:** 19e 追加（2026-10-06）：目标由 Default 改为 Argon（`ArgonHitExplosion.cs`），本行的圆盘（半径 18px、`HIT_LIGHTING_PEAK_ALPHA = 0.3`、450ms 窗口）整体被两层 EdgeEffect Glow 取代；`HIT_LIGHTING_PEAK_ALPHA` 已删除（Argon 两层颜色 alpha 为 1，无 `.Opacity`），窗口 450→400（`:98` + `HitExplosion.cs:51` + `Transformable.cs:59-79`）。本行记的「半宽残留」随 Default 目标一并失效。19d spec 与 plateStack 单测的旧值→新值见 19e 终报。

---

## 附录（leader）：实现方实际读过的 PNG（按时间，UTC；来源 = 子 agent 记录中的 Read 工具调用）

| 时间 | 文件 |
| --- | --- |
| 2026-10-05T13:53:34Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-A___CS4-______--34a39-_/A-combo200-t0.png` |
| 2026-10-05T13:53:34Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-A___CS4-______--34a39-_/A-combo200-t200.png` |
| 2026-10-05T13:54:10Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-A___CS4-______--34a39-_/A-combo200-t50.png` |
| 2026-10-05T13:54:10Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-A___CS4-______--34a39-_/A-combo200-t200-full.png` |
| 2026-10-05T13:57:00Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-B___CS-____________-002/B-cs4-t200.png` |
| 2026-10-05T13:57:00Z | `<remote-workdir>/.tmp/cloud-19e-r1/extract/19e-hit-lighting-B___CS-____________-b50/B-cs5-t200.png` |
| 2026-10-05T15:24:13Z | `<remote-workdir>/.tmp/cloud-19e-r1b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t300.png` |
| 2026-10-05T15:24:13Z | `<remote-workdir>/.tmp/cloud-19e-r1b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t200.png` |
| 2026-10-05T15:35:20Z | `<remote-workdir>/.tmp/cloud-19e-r1b/test-results/19e-hit-lighting-C：香蕉判定发光带-f9215-；droplet-tinyDroplet-的发光无竖条-chromium/C-banana-t200-full.png` |
| 2026-10-05T15:35:21Z | `<remote-workdir>/.tmp/cloud-19e-r1b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t16.png` |
| 2026-10-05T15:35:22Z | `<remote-workdir>/.tmp/cloud-19e-r1b/test-results/19e-hit-lighting-C：香蕉判定发光带-f9215-；droplet-tinyDroplet-的发光无竖条-chromium/C-droplets-t14200-full.png` |
| 2026-10-05T16:07:01Z | `<remote-workdir>/.tmp/cloud-19e-diag4b-1/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t200.png` |
| 2026-10-05T16:07:01Z | `<remote-workdir>/.tmp/cloud-19e-diag4b-1/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t200-shot2.png` |
| 2026-10-05T16:23:53Z | `<remote-workdir>/.tmp/cloud-19e-r2/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo10-t16-capture-reject-1.png` |
| 2026-10-05T16:23:53Z | `<remote-workdir>/.tmp/cloud-19e-r2/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo300-t200-full.png` |
| 2026-10-05T16:51:55Z | `<remote-workdir>/.tmp/cloud-19e-r3/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo300-t16.png` |
| 2026-10-05T17:22:32Z | `<remote-workdir>/.tmp/cloud-19e-mut-E1/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t0-capture-reject-1.png` |
| 2026-10-05T17:39:31Z | `<remote-workdir>/.tmp/cloud-19e-r3b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo10-t200-full.png` |
| 2026-10-05T17:39:31Z | `<remote-workdir>/.tmp/cloud-19e-r3b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo200-t200-full.png` |
| 2026-10-05T17:39:31Z | `<remote-workdir>/.tmp/cloud-19e-r3b/test-results/19e-hit-lighting-A：CS4-连击--34a39-接盘线②、竖条③、无淡入、OutQuint、连击判别轴-chromium/A-combo300-t200-full.png` |
| 2026-10-05T17:39:45Z | `<remote-workdir>/.tmp/cloud-19e-r3b/test-results/19e-hit-lighting-C：香蕉判定发光带-f9215-；droplet-tinyDroplet-的发光无竖条-chromium/C-banana-t200-full.png` |
| 2026-10-05T17:39:45Z | `<remote-workdir>/.tmp/cloud-19e-r3b/test-results/19e-hit-lighting-C：香蕉判定发光带-f9215-；droplet-tinyDroplet-的发光无竖条-chromium/C-droplets-t14200-full.png` |

共 22 张。按轮：r1 6、r1b 5、diag4b 2、r2 2、r3 1、E1 1、r3b 5。leader 另看 r3b `A-combo300-t200-full.png`、`C-banana-t200-full.png`（2026-10-06）。
