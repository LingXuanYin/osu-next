# 22d 报告：mania 的变速 mod 让判定窗随速率缩放；EZ 的 CS / AR 在四个 ruleset 上减半

**状态**：✅ 2026-10-14 关闭（`D115`、`D118` 核销）。实现 sonnet xhigh，起点 `<pruned>`。
**证据**：[`22d-evidence/`](22d-evidence/)（66 个文件：基线副本的段 0/1/2 结果、终稿段 1/2、七组变异的单测与端到端输出、原样字节的 sha256、失败现场 `final/red-32b/`）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/modes/mania/hitWindows.ts` | `odToManiaHitWindows(od, difficultyMultiplier, speedMultiplier)`：`totalMultiplier = speedMultiplier / difficultyMultiplier`，**一次除法**（与官方同一运算顺序；写成「先求倒数再乘」在 OD 7 的 meh 档会差 1 ms，m5 有判别力）。文件头那条「`speedMultiplier` 恒 1」的约定改掉并写明 22d 更正 |
| `src/mods/applyModsToBeatmap.ts` | 新增 `maniaHitWindowSpeedMultiplierForMods`（DT/NC = 1.5、HT/DC = 0.75、其余 1，取值复用 `clockRateForMods`，不新加速率表）+ `MANIA_RATE_ADJUSTMENT_ACRONYMS`；EZ 分支重排为「先走 `ModEasy` 基类的 CS/AR/HP ×0.5，再按 ruleset 追加」 |
| `src/modes/mania/ManiaRuleset.ts` | 新增 `tailWindows` 与 `holdTailHitWindowsMs`（官方对 Note、尾、**头**各设一遍乘数，头与 tap 同值）；尾的两条判定路径改读 `tailWindows`；列数读 `rawDifficulty` 从「按官方阶段取值」变为**必须** |
| `src/screens/Gameplay.svelte:299` | 按键计数器的键数从烤后 CS 改读**原谱** CS（官方 `ManiaBeatmapConverter.cs:77-80` 在 HR/EZ 之前就定了列数） |
| `src/modes/oraclePlayable.test.mts` | 删掉 `csArDeviation` 参数与「本仓保留原值」分支，taiko / mania 的 CS / AR 与其余四个字段一样直接等于 oracle |
| `src/modes/mania/officialHitWindows.testkit.ts`（新） | 官方公式的测试用参照（逐行转写 `ManiaHitWindows.cs:12-17,58,154-159`、`IBeatmapDifficultyInfo.cs`、`HitWindows.cs`），单测与端到端共用一份；不 import 产品实现 |

## 关键事实（leader 复核过的）

- 「mania 判定窗不随速率缩放」这个前提**与官方相反**。官方 `ManiaHitWindows.SpeedMultiplier` 的目的正是让真实时间里的窗口不变（`IManiaRateAdjustmentMod.cs:16` 的注释自陈），DT 下谱面时间里的比较量走得快 1.5 倍，窗口就得乘 1.5。osu! / taiko / catch 没有这一层。
- 实现者的四个 mod 与取值：DT / NC = 1.5、HT / DC = 0.75；WU / WD / AS 不实现。**赋值不是累乘**——多个实现者时后者覆盖前者（DT+HT 得 0.75，而 `clockRateForMods(['DT','HT'])` 是 1.125，两者不同是有意的，单测各钉一条）。
- 尾的放宽（`RELEASE_WINDOW_LENIENCE = 1.5`）作用在**偏移**上，不乘进窗口。
- EZ 的基类对**四个** ruleset 都改 CS / AR / HP（`ModEasy.cs:23-27`，leader 亲读）；taiko / mania 的子类只在此之上追加 OD 与 SliderMultiplier。此前 `applyModsToBeatmap.ts` 的文件头把它写反了。

## 验收

| 验收条件 | 结果 |
| --- | --- |
| 1 规则表带出处 | 报告里逐项给出（本文件省略，见交付文本）；`hitWindows.ts` / `applyModsToBeatmap.ts` 头注释同步 |
| 2 单测 | `src/modes/mania/rateHitWindows.test.mts` 14 条 + `applyModsToBeatmap.test.mts` +3 + `oraclePlayable.test.mts` +1；**leader 复跑 `node --test`：35/35 过** |
| 3 端到端 | `tests/22d-mania-rate-hit-windows.spec.ts` 8 条，×1 **8/8 过**（50.8 s）。场景 nomod / DT / NC / HT / DC / DT+HR / DT+EZ / EZ，每条读游玩中的 `hitWindowsMs`、`holdTailHitWindowsMs`、`getGameplayRate()`、按键计数器行列表（证明时钟速率真的是 1.5 / 0.75，即 mod 是活的） |
| 4 回归 + check | 见下 |
| 5 EZ | `oraclePlayable.test.mts` 运行期读 `playable-*.json` 对照；端到端的 EZ 与 DT+EZ 两条同时钉 CS/AR 与键数 |
| 6 核销 D115 / D118 | ✅ 本文件与 commit |

## 拔线（只在 `mut-copy` 副本里做，工作树零改动）

| 变异 | 单测 | 端到端 |
| --- | --- | --- |
| m1 `speedMultiplier` 恒 1 | 9 红 | **6/8 红**（DT / NC / HT / DC / DT+HR / DT+EZ；nomod 与 EZ 如期绿） |
| m2 尾窗口不缩放 | 5 红 | **6/8 红**（全是长条尾断言；tap 与头照旧绿） |
| m3 EZ 不减半 mania 的 CS | 6 红 | 2/8 红（EZ、DT+EZ） |
| m4 按键计数器读烤后 CS | 0 红（`.svelte`，单测覆盖不到） | 2/8 红（EZ、DT+EZ）——**这条只能由端到端抓，正是它存在的理由** |
| m5 乘除顺序（先求倒数） | 5 红 | 1/8 红（DT+EZ；这条场景就是为它选的） |
| m6 EZ 不减半 taiko 的 CS/AR | 6 红 | 未跑（同一断言端到端覆盖不到） |
| m7 速率累乘 | 3 红 | 未跑 |

控制组：副本里 `design/_tokens.css` 不在（`mut-copy.mjs` 只拷 `index.html / src / public / svelte.config.js / tsconfig*.json`），所以「令牌集合一致」两条单测在任何副本里恒红——已知假红，不是回归信号。

## 回归

起点 `<pruned>`。**基线在开工前的副本 `.tmp/22d-base-mut` 上取**，终稿跑同一集合，逐 spec 比对集合差分。

- 终稿：33 spec / 207 用例 → **206 过 1 红**（30.6 min）。
- 段 0+1 与基线的集合差分**只有 1 处**：`tests/32b-settings-reach-game.spec.ts:353`（滚轮锁音量）基线过、终稿 `timedOut`，失败点是 `openSettings()` 里 `Target crashed`——Chromium 进程崩，与判定窗无关（用例在 `gotoSongSelect` 阶段就死了）。单跑 ×3 全过，**在基线副本上连跑 2 次也全过** ⇒ 定性为环境偶发崩溃，不是回归。现场在 `22d-evidence/final/red-32b/`。
- **既有断言改动：0 条**（只有一处测试标题在改动后不成立而改写）。因此没有「原值 → 新值」清单。
- `npm run check` 退出 0（中途一次、终稿字节上再一次，2335/2335）；终稿 9 个文件 sha256 复核一致。

## 未验证与遗留

- 规则表里「官方 `DifficultyRange` 与我们逐位相同」是**读源码**核过（`IBeatmapDifficultyInfo.cs:57-72` 对 `difficultyRanges.ts:30-34`，同一运算顺序），没有对两份实现的 fround 路径做数值实验。判定窗「一次除法 vs 先乘倒数」的 9 个分叉点是 Node 里扫 OD 0.0–10.0 步长 0.1 得到的——`playable-*.json` 不含 DT/HT 的 mania 作业，没有官方实跑向量可对。
- m6 / m7 未跑端到端（判定：这两处端到端覆盖不到，单测已红）。
- **可逆副作用**：修复前录的 mania DT/HT 回放再播放会按新窗口重判，结果可能与当时记录不同。官方也是「回放重放输入、按 mods 现判」，格式不用改。
- **两处既有偏离，查不到承接方**（不是本票引入，都随速率缩放，不受本次修复影响）：① 官方 `DrawableHoldNote.cs:322,332` 的「长条迟按」尾窗口上界与 `beginHoldAt` 的 miss 下界未移植；② `GameplaySampleTriggerSource` 的 miss 窗对长条官方恒为 0（`HoldNote.cs:128` 是 `HitWindows.Empty`）而我们用 tap 的 miss 窗。已由 22d 登记为 DEBTS **D157**、**D158**。
