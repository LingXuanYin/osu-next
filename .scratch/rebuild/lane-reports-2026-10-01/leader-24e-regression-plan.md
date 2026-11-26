# 24e 验收条件 3 的回归面（leader 自跑，串行，排在 39d 之后）

**为什么由 leader 跑**：票 24e 的验收条件 3 要求「全部 `tests/24*.spec.ts`、`tests/gameplay-*.spec.ts`、
`tests/local-scores.spec.ts` 绿」，这 19 份从未跑过。核实方建议折进 05b 的全量回归，leader 2026-10-01
驳回（05b 是主菜单实现票，验收面是 `tests/05*`，塞进无关票的验收里正是 DEBTS 要防的交接丢失）。

## 规格
- **19 份**，逐份整份跑（不 `--grep`），一次云端只跑一份：
  - `tests/24b-challenge-mods.spec.ts`
  - `tests/24bc-muted-hitsound-orphan-up.spec.ts`
  - `tests/24c-blocked-press-held-state.spec.ts`
  - `tests/24c-interleave-held-state.spec.ts`
  - `tests/24c-replay-fidelity.spec.ts`
  - `tests/24d-clock-interpolation.spec.ts`
  - `tests/24e-replay-fidelity.spec.ts`
  - `tests/24e-slider-head-key-rule.spec.ts`
  - `tests/gameplay-{four-modes,hitsound-loops,hitsounds,osu-pooling,osu-slider-spinner-pooling,osu-tracer,pause-fail,rate-wiring,real-input,results-delay-focus}.spec.ts`（10）
  - `tests/local-scores.spec.ts`
- **树**：远端同步（钉 HEAD `2505859`）+ **24e 的四个文件** overlay：
  `src/modes/osu/OsuRuleset.ts`、`src/modes/osu/cursorTrack.ts`、`src/engine/InputCapture.ts`、
  `src/screens/Gameplay.svelte`（对 HEAD 的真实 diff：309 增 / 42 删）。
  两个 24e spec 是 `??` 未跟踪，随整树同步带过去。
- **`OW_E2E_GPU=1`**，槽位 `24e-reg`，端口自选（42000-42999 且不与他人冲突）。
- 每份记 pre/post `uptime`。
- 已知的**预期偶发红**：`tests/24d-clock-interpolation.spec.ts:139` 的节拍器漏拍（DEBT D27，已诊断、
  裁定排在 24e 之后修）——若它红，按 D27 归类，不当作 24e 的回归失败，但要在日志里注明并给出该用例
  在本轮的实际现象。

## 可归因性（advisor 2026-10-01 复核补，必须做）
远端同步**只钉 `src/`**；spec 与 helper 是从**工作树**同步过去的，没被钉。工作树里
`tests/local-scores.spec.ts` 与 `tests/helpers/navigation.ts` 都是 `M`（别人/其它 lane 的在制改动），
它们会原样进云端。⇒ 每份 spec 跑之前，把这三样的工作树内容哈希记进日志：
```
sha256sum tests/local-scores.spec.ts tests/helpers/navigation.ts tests/helpers/*.ts | grep -v myown
```
（按实际被该 spec import 的 helper 点名即可）。**目的**：这 19 份里任何一份红了，能立刻区分
「24e 回归了」与「某个半改的 helper 混进来了」——没有哈希，这两种情况在日志里长得一模一样。
同时把槽位的 `.pinned-manifest` 一并粘进日志（钉的 HEAD + overlay 列表 + overlayFiles 数）。

## D33 复测（并入本轮，同一夹具同一负载）
跑 `tests/24e-slider-head-key-rule.spec.ts` 那一份时，顺手在本机（云端槽位）**采样 N≥10 次**
seek→keydown 延迟，记下最大值与离散度、以及采样时的 `uptime` 负载。裁决按**最大值**（不看单点）：
若最大值落在 200 ms 的 ~2× 以内，当场按分布重新推导夹具余量，不留手工挑的 200.5。
数字回写 `.scratch/DEBTS.md` 的 D33 行（**数字写进行里**，不是只留指向本文件的指针）。
