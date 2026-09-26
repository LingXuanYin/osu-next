# 24f：节拍器在负载下偶发漏拍（诊断 + 修复）（追加票）

**阻塞于**：24e（`src/screens/Gameplay.svelte`、`src/engine/**` 在 24e 手上；诊断阶段只读，可与 24e 并行）。
**性质**：疑似生产缺陷（可闻）。**起因**：24e 实现方回归面里 `tests/24d-clock-interpolation.spec.ts:139` 红过一次，24e 核实（`.tmp/24e-verify-r1.md` 第 6 节）A/B 证明与 24e 无关、机制未查明。DEBTS D27。

## 现象

`24d-clock-interpolation.spec.ts:139`「osu MU：beatLength=500 时两个真实观测点之间跨越的拍点必须逐一响过」：观测点 A 2259.7ms、B 20258.1ms，应跨 36 拍，节拍器只多响 29 拍（漏 7 拍）。原始日志 `.tmp/24e-r1-reg-run.out`。
A/B（纯 HEAD 与 HEAD + 24e 同时跑、整份各 --repeat-each=3）两边 42/42 全绿 ⇒ 偶发、与 24e 无关。
⚠️ 24e 实现方曾称「文件头注释记录了约 8% 偶发」——**文件里没有这句**，头注释说的恰恰相反（24d 的目标就是 500ms 下不漏拍）。

## 要回答 / 要做

1. 复现：在云 GPU 服务器上高负载（与其它 spec 并发）下重复跑该用例（≥30 次），统计漏拍率与漏拍分布（连续漏一段？分散？集中在暂停 / 恢复 / 首拍附近？）。
2. 定位：24d 的节拍器前瞻调度（`src/mods/metronome.ts`、`src/audio/SamplePlayer.ts`、`src/engine/AudioClock.ts`）在什么条件下跳过拍——主线程长任务导致前瞻窗口被越过？去重键误判？AudioContext 挂起 / 恢复？给出能稳定复现的最小条件（可在服务器副本里加日志）。
3. 若是产品缺陷：修复（遵循 24d 的设计：按拍的身份去重、前瞻按输出延迟换算），端到端守护在负载下零漏拍（≥4 道并发 × ≥3 轮），拔线红；若是测试观测方法的问题（观测点计数口径），给出证据并修测试。
4. 回归：`tests/24*.spec.ts`、`tests/gameplay-*.spec.ts`；`npm run check` 0 红。

## 红线

- 不许把漏拍归因于「服务器负载」而不给机制证据（CLAUDE.md：不得把用户可见的问题归因于环境）。
