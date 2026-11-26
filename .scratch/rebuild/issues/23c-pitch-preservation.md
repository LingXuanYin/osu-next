# 23c：变速不变调：DT / HT 的 AdjustPitch（追加票，研究型）

**Status:** done

**阻塞于**：**22i**（`AdjustPitch` 的开关数据模型归 22i 建）。
**性质**：功能 parity（数值/观感——听感）+ 研究型攻关。**起因**：45 号对账（2026-10-14）复开了故事 155、156、381；**45 号裁定 3**（`45-spec-coverage-audit.md`「裁定（2026-10-14）」第 3 条）已把它们从「裁定不做」改判为**部分交付**。

## 现象

- 官方 DT / HT **默认不变调**（走 Tempo 通道），可手动切到变调（Frequency 通道）。我们是**恒变调**：`src/mods/pitchPreservation.ts:1` 的头注释、`:110`、`:114` 自陈。
- 23 号票按票面允许的降级关了票；降级原因是「本轮没有可用的合规实现」，不是架构上做不到。
- 故事 381 的 spec 原文自带「**注意默认档正是缺少现成 Web Audio 实现的那一档**」。

## 要建什么

1. **研究阶段（本票必须自己做，不外包给另一个 agent 的结论）**：
   - 在 Web Audio 下做时间伸缩的可行路径：`AudioWorklet` 自写相位声码器 / WSOLA 一类；或利用 `AudioBufferSourceNode` 的 `detune` + `playbackRate` 组合（**注意**：这条只改音高不改速，或只改速不改音高，两者不可兼得，要写清楚）；或 `OfflineAudioContext` 预渲染。
   - 逐个候选核实**许可证**，把结果写进规则表。⚠️ **`CLAUDE.md` 硬约束：禁止 GPL / LGPL / AGPL / SSPL**——SoundTouch 系（LGPL）与 Rubber Band（GPL）**不可用**。`src/mods/pitchPreservation.ts:114` 已经记了 `soundtouchjs` 被挡这一条。
   - 对**判定读时钟**这条不变量的影响：时间伸缩后 `AudioClock` 报给判定层的时间必须仍是「谱面时间」，不是「解码时间」。这是本票最关键的约束，先写出不变量再设计实现。
   - CPU 代价：在本机测（RTX 4060 机器，浏览器侧），写明测法与结果；**不得宣称性能而不给数字**。
2. **实现**：
   - 默认档（不变调）真的走时间伸缩；变调档（勾选 AdjustPitch）走简单变速。
   - 开关归 22i 的数据模型；本票接上消费。
   - 给不出合规实现时，**在票面与关票记录里如实写「本版仍为退化实现 + 原因」**，不假装做到。这是 23 号票降级路径的延续，不是新的降级。

## 验收条件

1. 规则表逐条带出处 + 每个候选库的许可证核实结果。
2. **不变量先写**：时间伸缩下的判定时间语义，写成可测的断言。
3. 单测/端到端：DT 下听感不变调的客观判据（例如输出音频的基频与 1.0x 时的基频在容差内；用 `OfflineAudioContext` 或 `AnalyserNode` 采样，**不要用「听起来对」这种判据**）。
4. 🔴 端到端：开 DT 打一局，判定结果与不开时间伸缩时逐条相同（时间伸缩不得改判定）。拔线必须红。
5. 变调档：勾选 AdjustPitch 后基频随速率改变。
6. 回归：`tests/gameplay-rate-wiring.spec.ts`、音频相关 spec；`npm run check` 退出 0。
7. 关票时核销 45 号裁定 3 与该票的 DEBTS 条目（DEBTS 由 leader 登记）。

## 红线 / 约束

- port 块：**42280**。
- ⛔ **禁止任何 copyleft 依赖（GPL / LGPL / AGPL / SSPL）**。加依赖前先看 `license` 字段。这不是偏好：本项目是 PolyForm Strict 1.0.0（source-available、禁止再分发），与 copyleft 的再分发要求直接矛盾。
- 「本机 GPU 与视觉验证循环」不适用于本票（不是视觉面）；但 CPU 代价要在本机真测。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `4a474e04`。实现方 impl/23c <pruned>：npm run check 7671/7671；23c spec 8/8（--gpu）；DT 440.01 Hz、HT 440.03 Hz（不开 440.00），开 Adjust pitch 660.01 / 330.01 Hz；判定时钟与可听位置差 ≤ 官方 ALLOWABLE_ERROR_MS；视觉三轮；impeccable detect 三文件 []；无新依赖，copyleft 候选逐个排除。leader 并入后 check 7879/7879。45 号裁定 3（故事 155、156、381 部分交付）由本票兑现。范围外记 needs-triage：NC / DC 非默认速度时官方 tempo 与 frequency 分开调（ModNightcore.cs:41-58）；选歌预览不跟速度 mod；WU / WD / AS 的保持音高未做；重开不缓存伸缩结果。
