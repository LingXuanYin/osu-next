# 334：taiko 的 `sweepPassiveBefore` 也先推投递键（封住浮点下的判定栈倒序）

**Status:** done

**类别**：bug（判定，低概率） · **区域**：taiko 判定核心
**来源**：2026-11-23，331 的审查发现。

## 现象

- `src/modes/taiko/TaikoRuleset.ts:484-493` 的 `sweepPassiveBefore` 没有像 osu（`OsuRuleset.ts:1064`）和 mania（331）那样先把投递键推到 `timeMs`。
- 精确算术下走不到判定栈倒序：sweep 里所有被动判定的原始时刻都等于检测时刻。
- 浮点下有缝：`target.time + (T - target.time)` 在物件时刻带小数时可能比 `T` 小 1 ulp（审查跑 100 万组随机数，带小数时刻时偏小二三十次，偏大 0 次；整数时刻无偏差）。如果这样一条判定之后，同批里键恰为 `T`、规范时刻更早的判定先入栈，键就倒序，`judgementStack` 的单调性断言会抛出。没有实际复现。

## Agent Brief（2026-11-23 leader）

1. 先写单测：构造带小数时刻的重叠物件（如鼓卷 `endTime` 带小数），确认在现有代码上抛出。构造不出来时，用能证明键单调的断言锁住行为，并在报告里写明没有复现到抛出。
2. 在 `sweepPassiveBefore` 里加同 osu、mania 的一行推键。
3. `src/modes/taiko/TaikoRuleset.passiveScan.test.mts:79-80` 的等价性主用例补上「不抛」断言，避免截断被静默吞掉。
4. 不改判定规则、窗口和计分。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无。

**Acceptance criteria:**
- [ ] 上面的单测通过；能构造出抛出时要先红。
- [ ] taiko 判定、回放、resimulate 单测全绿，等价性 dump 与基线逐位一致。
- [ ] 回归：taiko 相关 e2e。

## Comments

- 2026-11-24 leader 关票：并入集成分支 `f599892ad`。check 绿；远端 fb1f5f7af 上 55 个 spec 280 过、20h x10 90 过、39m x10 110 过。两轮复审：判定、计分、HP 不变，mania 计时量 12621 个运行逐位相同。视觉上只有 1 ulp 量级差异，已接受。
