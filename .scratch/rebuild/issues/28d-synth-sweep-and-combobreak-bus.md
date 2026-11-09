# 28d：合成音效的扫频与噪声、断连音的总线（追加票）

**Status:** done

**阻塞于**：**28b-1**（同改 `src/audio/SamplePlayer.ts`，等它并进集成分支）。**性质**：缺陷修复（默认皮肤的合成音效 + 一处数值 parity）。**起因**：28b-1 实现方查出，leader 审查时核实（2026-10-23，DEBTS **D265**、**D266**）。

## 现象

### 1. 扫频算错了（D265）

`src/skin/audio/wavSynth.ts:93-95` 先按进度把频率线性插值成 `f(p)`，再用 `phase = 2π·f(p)·t` 求相位。这样瞬时频率是 `f0 + 2(f1 − f0)·p`，实际扫到的终点是 `2f1 − f0`，不是 `f1`。

28b-1 用过零率量了现有的音（证据 [`28b-evidence/28b-1/wavsynth-sweep-readout.txt`](../lane-reports-2026-10-01/28b-evidence/28b-1/wavsynth-sweep-readout.txt)，头 / 中 / 尾三段）：

| 音 | 声明 | 实测 |
| --- | --- | --- |
| 断连音兜底 | 500 → 220 Hz | 475 / 225 / 25 Hz：先降到 0 附近，尾段又反弹 |
| `normal-hitwhistle` | 1200 → 1700 Hz | 1250 / 1700 / 2125 Hz |

所有带 `sweepToHz` 的层都受影响：
- 三组 `hitwhistle`、三组 `sliderwhistle`、`spinnerspin`；
- 断连音兜底；
- 失败音效兜底。28b-1 用 `sweepToHz = 261.5` 补偿了这个错，真实扫频才是 392 → 131 Hz，并有过零率单测钉住。

### 2. 噪声层不确定（D265）

`wavSynth.ts:85` 的噪声层用 `Math.random()`，同一份 `SoundSpec` 每次合成的字节都不同，只是被会话内的缓存挡住了。`hitSounds.ts` 头注释与 `wavSynth.ts` 都写着「同步、无副作用、纯函数」，两者对不上。

### 3. 断连音走错了总线（D266）

本仓的断连音经 `#startOneShotSource` → `#connectHitSoundDimBus`（`src/audio/SamplePlayer.ts`），开 MU 并且「影响打击音」时会被一起压低。

官方不压它：
- `ComboEffects` 挂在 `DrawableRuleset.FrameStableComponents` 下（`Player.cs:465-472`）；
- `FrameStableComponents` 与 `audioContainer` 是兄弟节点（`DrawableRuleset.cs:182-183`）；
- MU 只给 `drawableRuleset.Audio`（即 `audioContainer`，`DrawableRuleset.cs:77-79`）加音量调整（`ModMuted.cs:78-79`）。

## 要做

1. **扫频**：相位改成频率的积分，即逐样本累加相位，或用闭式 `2π(f0·t + (f1 − f0)·t² / 2T)`。
   - 修完把失败音效兜底的 `sweepToHz` 改回 131，并同步它的过零率单测。
2. **噪声**：换成带固定种子的伪随机数，同一份 `SoundSpec` 每次生成的字节相同。
3. **断连音**：直连音效总线，不经打击音的 dim 总线。保留现有的抑制语义：seek 期间不触发，照官方 `ComboEffects.cs:63-66`。
4. 修扫频会改变现有几款音的听感：哨声收在 1700 Hz，不再冲到 2200 Hz。这是回到它们注释里写明的设计，不是重新设计。音色本身原创，没有官方对照。

## 验收

1. **过零率单测**：每一个带 `sweepToHz` 的音，头段与尾段的实测频率都落在声明的起点与终点附近（容差写明依据）。拔线（改回旧相位公式）必须红。
2. **确定性单测**：每一个含噪声层的音，两次合成字节相同。拔线（换回 `Math.random()`）必须红。
3. **总线单测**：开 MU 并「影响打击音」时，打击音被压低，断连音的增益不变。拔线（断连音改回 dim 总线）必须红。
4. **回归**：
   - `src/audio/`、`src/skin/audio/`、`src/mods/` 下的单测；
   - 端到端 `tests/gameplay-hitsounds.spec.ts` 与 MU 相关的 spec（开工时按 testid 列全）；
   - `npm run check` 退出 0。
5. 视觉循环不适用（音频面），票面写明。

## 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/28d-evidence/28d-report.md)（实现方 haiku max 的返回文本，leader 原样落盘），证据在 [28d/](../lane-reports-2026-10-01/28d-evidence/28d/)。代码 `51d7440`，并进集成分支 `ed51e55`。

**结论：接受。端到端回归（验收第 4 条）随下一次全量门禁跑，过了就关票，核销 D265、D266。**

**leader 复核**：
- **单测**：逐文件重跑三份，通过数与报告一致：`wavSynth` 12/12、`hitSounds` 10/10、`SamplePlayer` 111/111。
- **拔线**：在自建副本里复现 m1（相位改回旧公式），4 条红，与报告的拔线表一致：
  - `wavSynth` 中段读到 1600 Hz（应为 1000）；
  - `normal-hitwhistle` 中段读到 1700 Hz（应为 1450）；
  - 失败音效兜底起点读到 370 Hz（应为 392）；
  - 断连音兜底中点读到 225 Hz（应为 360）。
- **集成态检查链**（并进 28d 与 21d-1 之后）：退出 0，svelte-check 1180 个文件 0 错误，单测 3977/3977。
- 读数在 `28d/leader/`。

**读 diff**：
- 无扫频的层仍是 `2π·f0·t`，字节不变。报告列了 14 个音，改前改后哈希相同。
- 失败音效兜底：`sweepToHz` 261.5 配旧公式、131 配新公式，两者的相位表达式代数上相同，字节也相同，所以听感不变。
- 断连音：新的起播路径与旧的只差最后一跳，不再经过 dim 总线。
  - 旧路径调用 `#startOneShotSource` 时没传 `key`，断连音本来就没登记进 `#activeByKey`。所以换谱面时不停它，前后一致。
  - `#hitSoundBusConnectCount` 不再计入断连音。`tests/24bc-muted-hitsound-orphan-up.spec.ts` 只要求局内有命中、计数大于 0，不受影响。

**听感变化**（照「要做」第 4 条）：
- 三组 `hitwhistle`、三组 `sliderwhistle`、`spinnerspin`、断连音兜底，现在都扫到声明的终点。
- 这是回到注释写明的设计，不是重新设计，所以没有交所有者试听。

**审查中登记**：
- **D268 → 27-2**：`tests/39c-catch-gameplay.spec.ts:2660-2667` 的注释说预热断连音会消耗 `Math.random`，引用的行号也漂移了。28d 之后噪声不再走 `Math.random`。这条用例在第一次 seek 前重新播种，不依赖这条前提，只是注释过时。
- **D269 → 28b-2**：失败音效直连 `effectGain`，没经过 pan 0 的 `StereoPanner`。打击音与断连音都经过它：单声道输入在 pan 0 时左右各乘 cos(π/4)。所以失败音效相对它们约响 3 dB。这是按规范推算的，没在浏览器里量。

## 全量门禁与关票（2026-10-23，leader）

[门禁记录](../lane-reports-2026-10-01/gate-2026-10-23/README.md)：受测代码含 28d（`51d7440`，集成 `ed51e55`）。

- 验收第 4 条的端到端回归全绿：`tests/gameplay-hitsounds.spec.ts`、`tests/gameplay-hitsound-loops.spec.ts`、`tests/24bc-muted-hitsound-orphan-up.spec.ts`。
- 门禁里有两条红，都与 28d 无关：
  - 43f 的 Options 竞态，见 DEBTS D275；
  - 46d 的字体路径，见 D276。
- 门禁跑的时候没有字体文件，见 D276。音频面不受影响。

**结论：关票，核销 D265、D266。**
