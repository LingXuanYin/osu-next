# 28b：音乐滤波总线：弹层压低 + 失败音效（追加票）

**阻塞于**：**16b**（它要建进出场扫频，会先在音乐总线上建出滤波节点；本票复用，避免两套）。
**性质**：功能 parity（音频）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 340、379 从未开票，故事 338、377（音效部分）部分交付。

## 现象

- **失败演出已有三层、缺第四层**：`src/screens/gameplayFailSequence.ts:75` 的 `startFailAudioSequence` 已做频率补间（`clock.rampFrequencyTo(0, FAIL_ANIMATION_DURATION_MS)`）、低通/高通、音量砍半（注释自陈用「当前音量 × 0.5」近似官方那套分层 Bindable 音量聚合）。**缺官方的独立失败音效**（官方 `FailAnimationContainer.cs:80` 的 `failSample`）。
- **故事 377 的「自动重开类 mod 不触发整套演出」**：SD/PF 不在面板上（→ 22e），目前无从谈起。本票在 22e 落地后接这条。
- **弹层打开时背景音乐压低音色**（故事 340、379）：全仓没有为弹层加滤波的代码。官方的 `MusicController` 有一个 `audioDuckFilter`（plan.tsv 写 `:76-86,307-309`）与 `Duck()` 方法，`DialogOverlay.cs:118` 是弹层侧的触发点。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/MusicController.cs`：`audioDuckFilter` 的类型与参数（低通截止频率？Q 值？）、`Duck()` 与 `Unduck()` 的调用点、过渡时长与缓动。
   - `osu.Game/Overlays/DialogOverlay.cs:118`：弹层打开/关闭怎么触发 Duck/Unduck；**哪些弹层会 Duck**（所有确认对话框？还是只有特定几个？逐行核实）。
   - `osu.Game/Audio/Effects/AudioFilter.cs`：滤波器的实现（本仓要用 Web Audio 的 BiquadFilterNode 等价物，参数照抄）。
   - `osu.Game/Screens/Play/FailAnimationContainer.cs:80`：`failSample` 的播放时机、音量、与频率补间的相对顺序；**fail sample 在官方是不是受速率影响**（`Frequency` 补间会不会也作用在它身上）。
2. **音乐总线**：与 16b 一起建一个共享的滤波节点链（**不要在 16b 之外另建一套**——两套滤波会互相打架）。本票在它之上加：
   - `duck(ms)` / `unduck(ms)` 两个方法，参数照官方；
   - 弹层打开/关闭的接线。
3. **失败音效**：**原创合成**的一个失败音效（16-bit PCM WAV 或 Web Audio 现场合成），在失败演出的正确时刻播放。
   - ⛔ **不得抄官方 `osu-resources` 的 `failsound`**（素材边界）。
4. **故事 377 的联动**：22e 落地后，SD/PF 这类自动重开的 mod 触发时不跑整套演出（含本票的失败音效）。

## 验收条件

1. 规则表逐条带出处，含 Duck 的滤波参数与触发点清单。
2. 🔴 **端到端从真实入口**：
   - 打开一个确认对话框（例如删除谱面的确认），读音乐总线上滤波节点的**实际频率参数**被压低、关闭后恢复；拔线必须红。
   - 失败时读失败音效被播放（读播放器状态），且在正确的时序（频率补间开始的同时或之前）；拔线必须红。
3. 失败音效不叠加在静音期：seek / rewind 静音期不误触发（参照 28 号票的既有约束）。
4. 自动重开 mod（22e 落地后）：SD/PF 触发失败时不跑演出。
5. 回归：`tests/gameplay-pause-fail.spec.ts`、`tests/gameplay-hitsounds.spec.ts`、`tests/05b-confirm-dialog-stacking.spec.ts`（弹层面）；`npm run check` 退出 0。
6. 视觉循环：不适用（音频面），票面写明。

## 红线 / 约束

- port 块：**42540**。
- ⛔ **失败音效必须原创合成**，不得抄官方 `failsound` 或任何 `osu-resources` 音效；`src/skin/default/` 不得出现二进制。
- 音乐总线与 16b 共用一套滤波节点，开工前确认 16b 的产物形状。

## 范围追加（2026-10-15，leader）

- DEBTS **D170**：进入选歌页时音乐没在播，官方用 `DuckMomentarily` 让音量从 0 以 800 ms OutQuint 渐回（`osu.Game/Screens/Select/SongSelect.cs:721-732`，`OnEntering` 与 `OnResuming` 都走）。它与本票的 `Duck()` 是同一套 `MusicController` 机制。`DuckParameters` 的音量、低通两项都要逐项核实，写进规则表。
- 验收追加：从主菜单进入、从游玩回来，这两种进入方式下音乐没在播时，开播的增益曲线照官方；拔线必须红。关票核销 D170。
