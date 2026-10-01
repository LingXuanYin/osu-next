# 诊断：19c（首次判定帧停顿）+ 24f（节拍器漏拍）（sonnet diag-timing，分 4 段发来，leader 2026-09-27 落盘）

证据：`.tmp/diag-timing/`（19c-profile.tmp.mjs、19c-results2/*.json、24f-diag-load.tmp.spec.ts、metronome.instrumented.ts、run-a.log、notes.txt）。槽位 diag-tm-19c、diag-tm-24f-a/b/c 已删；本机零改动。

## 19c：真实产品缺陷，四模式通用，非 catch 独有

方法：服务器真实 GPU Chromium，CDP Profiler 逐样本 CPU 采样（200us）+ rAF 帧间隔，6 组受控对照：
- C1 catch、8kHz 静音 WAV、1 个自动接住的果实：首次判定后 rAF 长间隔 96.4 / 64.9ms。
- C2 同结构换 44.1kHz 正弦：无 hitch（最大 18.2–20.6ms）⇒ 音轨采样率是关键变量。
- C3 catch 连续 3 次判定（2000/2500/3000ms，8kHz）：唯一大间隔（93.8–96.7ms）精确落在第一次判定之后，第二、三次正常 ⇒ 只在本局首次判定。
- C4 同 C1，addInitScript 把 AudioContext.prototype.decodeAudioData 换成按 WAV 头直接造静音 buffer 秒回：hitch 消失（16.9–18.2ms）⇒ 解码 / 起播是根因。
- O1 osu 单圆圈真实指针命中：84.7ms；T1 taiko 真实键盘 don：85.1ms ⇒ 跨模式复现。
（曾怀疑 catch 默认无贴图走 Graphics 回落是根因——结构差异属实，但被跨模式实测推翻。）
停顿窗口 85–95% 落在 (idle) / (program) 伪帧，具名 JS 自身耗时个位数 ms ⇒ 不是重计算，是主线程在等音频子系统的原生重采样 / 解码，rAF 没被按时投递。T1 里 measureFont / _renderTextToCanvas / texImage2D 合计 <5ms，次要。
修法方向：`src/audio/SamplePlayer.ts` 解码链（#resolve / #cachedDecode / #decodeDataUri / #decodeBytes、playHitSamples / #playOneShot）——装配阶段预热本局会用到的采样；另一方向（统一音轨采样率）影响面大、未验证。

## 24f：真实产品缺陷，机制已定位（因果观测），原始窗口内的漏拍本轮未复现

方法：复制 24d spec :139 夹具与观测点写独立探针；服务器副本 metronome.ts 的 advanceMetronome 埋点（call / immediateFire / lookaheadConfirmed / silentLoss / lookaheadSchedule，含 wallGapMs）；三槽并发（探针 --repeat-each=30 + 另两槽 136 条、80 条 spec 各 --repeat-each=8）制造真实并发负载。
- A→B 窗口（beatIndex 4→40）30 次全部 lostBeats=0（本轮负载没复现「7/36」）。
- **30/30 次在歌曲开局（beatIndex −1→0，t≈0–100ms）触发 silentLoss**，每次记录到触发它的墙钟帧间隔（93.7 / 89.5 / 79.5ms …）——一因一果的直接观测。
- 4/30 次 A–B 窗口内出现过 >100ms 单帧间隔（最大 128ms），没跨过临界。
机制：advanceMetronome 在一帧到达新 beatIndex 时，若这一拍既没被上一帧前瞻排定、也不在 sinceLastBeat<16ms 的反应窗内，就把 state.lastFiredKey 改写成这个 key 但不返回事件——永久丢失、不重试；一帧跨过多拍时更早的拍从未被单独访问。触发条件：连续两次调用的墙钟间隔越过「前瞻窗口 + 反应窗口」。
开局 100%：lookaheadMs = 最近 3 帧最大步长 ×2，开局无历史（=0）零容错；稳态一次孤立大延迟会撑大下一帧前瞻，128ms 不足以越过。（24e 核实的 [24D-JITTER-DIAG] 只采了最前 3.3s，与此不矛盾。）
诊断方的修法方向：给正向自然播放下从未处理过的当前 beatIndex 补无条件触发（不受 16ms 限制），同时不破坏 seek 不补放；是否补偿被跨过的更早拍留给修复票。

## leader 裁定（2026-09-27）

- **24f 修法不照诊断方的「迟到也补发」**：官方 `MetronomeBeat.cs:24` `AllowMistimedEventFiring = false`，`BeatSyncedContainer.cs:147` 只在 |TimeSinceLastBeat| < MISTIMED_ALLOWANCE(16) 时触发——**官方同样跳过迟到的拍**（90ms 迟到的咔哒正是官方要避免的）。
  本仓与官方的差别在「官方更新线程高频、几乎不会一帧停 90ms」，本仓靠前瞻调度补这个差。⇒ 修法是**前瞻窗口的下限**（开局 / 恢复 / 首帧时不再是 0，数值按服务器负载下实测帧间隔分布定、写算式），让拍子在准点被排进 Web Audio；前瞻没接住的拍仍按官方语义跳过。
- **19c 修法**：装配阶段预热本局会用到的全部打击音采样（谱面自带 / 皮肤 / 默认，按本局实际会查找的集合），游玩开始前等它完成（官方在 load 阶段就加载 SkinnableSound 的采样）；另查 AudioContext 的采样率是怎么定的（若随音轨而定，8kHz 音轨会把打击音也降到 8kHz，属另一处缺陷）。
- 两者都要改 `src/audio/**` / `src/mods/metronome.ts`，且预热多半要在 `Gameplay.svelte` 里 await——与 24e 的地盘 / overlay 冲突 ⇒ **排在 24e 关票之后**，由 diag-timing 接手实现（它已掌握两处机制）。
