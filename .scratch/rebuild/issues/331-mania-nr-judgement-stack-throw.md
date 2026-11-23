# 331：mania 开 No Release 时，判定栈单调性断言会抛出，这次输入被丢掉

**Status:** done

**类别**：bug（判定） · **区域**：mania 判定核心
**来源**：2026-11-23，328 的实现和审查发现。审查在 `21ffde625` 上跑出了最小复现；基线上的复现来自实现方。

## 现象

- 最小触发：4K，OD8，开 NR。列 0 一个长条（头 1000、尾 1400），列 1 一个 tap（1200）。按下列 0 于 1000，`advance(1300)`，再在 1410 松开列 0。
- 抛出位置：`src/modes/judgementStack.ts:88`，`judgedAtMs=1400` 小于栈顶。同样流程在 1400 松开，或者不开 NR，都不抛。
- 后果：异常从 `keydown` / `keyup` 监听器抛出，rAF 循环继续跑，玩家只看到这次输入没生效。这次输入和同一批里还没应用的判定都丢了（上例判定栈 2 条，正常 5 条；`hitEvents` 3 条，正常 5 条）。抛出的那一条已经计入分数和血量却没入栈，之后 seek 会对不上。
- 回放和 autoplay 不触发：它们先 `advance(frame.timeMs)` 再 `applyInput`，`sweepPassiveBefore` 直接返回。

## 机制（审查读代码得出）

`sweepPassiveBefore` 的一批被动判定先各自算好 `judgedAtMs`，再按规范时刻排序入栈。NR 尾判定的 key 取 `max(tailTime, lastDeliveryKeyMs)`，规范时刻是 `tailTime + 0`；另一个 miss 的 key 是检测时刻，规范时刻是 `time + meh`。表里靠前的 NR 尾先拿到较小的 key，却排在规范时刻更早的 miss 之后入栈，于是倒序。

## 官方

`osu.Game.Rulesets.Mania/Mods/ManiaModNoRelease.cs:64-69`：逐帧判 `IsHolding && timeOffset >= 0`。

## Agent Brief（2026-11-23 leader）

1. 先写上面最小复现的单测，确认红。
2. 修入账时刻，使同一批被动判定入栈时 `judgedAtMs` 单调。候选：NR 尾的 `judgedAtMs` 取检测时刻；或者 `sweepPassiveBefore` 像 `advanceNow` 一样先把 `lastDeliveryKeyMs` 提到 `t`。选之前查清它们对已记录的 key、回放和 seek 撤销的影响，选改动面最小的。
3. 不放宽、不删除 `judgementStack` 的单调性断言。
4. 328 的等价性主用例里有 4/140 次因这个抛出提前结束。修好后确认这些场景能跑完，比较不再被截断。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无。

**Acceptance criteria:**
- [ ] 最小复现的单测先红后绿：不抛，判定栈 5 条，`hitEvents` 5 条。
- [ ] 随机合成谱（含 NR、长条、和弦）上，按键时刻晚于上次推进的实况路径不再抛出；往回 seek 再前进后，分数和血量一致。
- [ ] 不开 NR 时判定和计分逐位不变。
- [ ] 回归：mania 判定、回放、resimulate 单测，mania 相关 e2e。
- [ ] 等 328 合入后再开工，它改的是同一个文件。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `35344bd71`。check 绿；远端门禁 c-nr331-mania-1 共 20 个 mania spec 104 过；非 NR 的 100 个场景逐字相同。审查通过。taiko 同类隐患另开 334。
