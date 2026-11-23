# 328：taiko、mania 被动判定改用游标扫描（照 osu 188 的做法）

**Status:** done

**类别**：bug（性能） · **区域**：taiko、mania 判定核心
**来源**：2026-11-23，快进掉帧诊断的次因（见 327 的来源说明）。

## 现象

- `TaikoRuleset.passivePass`（`src/modes/taiko/TaikoRuleset.ts:489-534`）和 `ManiaRuleset.advanceNow`（`src/modes/mania/ManiaRuleset.ts:584`）每走一步都要把整张谱的物件扫一遍。
- osu 在 188 号票里已经改成从游标往后扫（`src/modes/osu/OsuRuleset.ts:1085-1141` 的注释里有写法和等价性论证）。
- 读数：taiko、mania 每走一步的成本是 osu 的 3–4 倍，而且随物件数增长，15 分钟的谱每步约是 5 分钟谱的 3 倍。快进时这就是所有者说的「一直在遍历谱面」。
- 估算：追 180 s 的判定 CPU 从 0.7–1.3 s 降到 0.1–0.2 s（没做原型）。实况游玩和正常观看时，每帧的判定成本也会降。

## Agent Brief（2026-11-23 leader）

1. 两处整表循环都改成只扫「已判完的前缀之后、时刻早于本次时刻加最大判定窗口」的那一段。taiko 鼓卷的 tick 循环也从游标开始扫。
2. 游标在 `seekTo`（往回跳）、`loadBeatmap`、`dispose` 时归零或重算，写法照 osu 188。
3. 顺带确认 `ManiaRuleset.ts:1178` 附近另一处整表循环在不在热路径上：在的话一起改，不在的话在报告里写明。
4. 不改任何判定规则、窗口和计分。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无，这是纯内部优化。

**Acceptance criteria:**
- [ ] 等价性单测：在随机合成的 taiko、mania 谱上（含鼓卷、转盘、长条、和弦、重叠），比较改前改后完整的 `hitEvents` 序列、计分、HP，要求逐位相同。至少覆盖：
  - 正常顺播；
  - 一次大跨度前跳；
  - 往回跳以后再前进（检查游标归零）；
  - 不同步长。
- [ ] 先红：用一个人为的游标边界错误（比如少扫一个窗口）证明等价性单测会红。在临时分支上做，不 stash。
- [ ] 性能读数：在 Node 里跑判定核心，taiko、mania 单步耗时改前改后对比（报告里列出）。
- [ ] 回归：taiko、mania 的判定、回放、resimulate 相关单测和 e2e（`gameplay-four-modes`、`20*`、`22k`、`27-*` 等）。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `996f79a9a`。审查小改（删整表扫退路、reach 用 windows.miss、补 loadBeatmap 归零单测）已做。check 绿；远端门禁 83883129a 共 29 个 spec 147 项全过；11 个人为缺陷验证了等价性测试。解析器钳制转盘结束时刻（parser.ts:746），删退路后只有解析器不会产生的畸形谱行为不同。NR 断言抛出另开 331。
