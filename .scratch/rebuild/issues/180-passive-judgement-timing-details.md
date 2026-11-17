# 180：被头卡住的 tick 读跟踪的时刻、转盘 bonus 入账顺序、taiko / mania 同刻顺序

**Status:** done

**类别**：bug（数值 parity） · **区域**：osu! 滑条 / 转盘判定；taiko / mania 判定入账
**来源**：176（c-order，2026-11-17）的范围外发现，见 `close-2026-11-14/c-order.md`。

## 现象

1. **被头卡住的 tick 读哪一刻的跟踪**：官方在放行那次更新读当前 Tracking（`osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:174-177`）；本仓读 tick 自己时刻的跟踪（`src/modes/osu/OsuRuleset.ts:1750` `evalTime = Math.min(n.time, trackTimeMs)`）。头比 tick 晚判时结果可能不同。
2. **转盘转满一圈的 tick / bonus 不进批**：本仓立即入账（`OsuRuleset.ts:2111`），排在本帧所有被动判定之前；官方在 `DrawableSpinner.cs:318-361` `updateBonusScore` 里按树序当场入账。影响 HP 与总分的先后，不影响连击。
3. **taiko / mania 同一时刻的入账顺序没核**：两个模式的批按加入顺序应用。

## Agent Brief

**Category:** bug
**Summary:** 三项各自先从官方源码定规则（file:line），与本仓对照；不一致处照官方改，接到 176 的 `PassiveJudgementBatch` 同刻排序键上。一致的写明证据。
**Acceptance criteria:**
- [ ] 每项一条先红单测（构造头晚判而 tick 时刻与放行时刻跟踪不同；转盘 bonus 与同帧被动判定的 HP / 分数先后；taiko / mania 同刻多判定）；改后绿。一致的项写证据不改。
- [ ] 12 组计分夹具与 176 结果逐字节相同（转盘夹具若因 2 变化，逐项写明并对照官方）；27-2 掉血用例不变。
- [ ] 受影响的回放 / 判定 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `b4452547`。c-judge2 做完，并入 b4452547。1 被头卡住的 tick 照官方读放行时的跟踪（SliderInputManager.cs:72-76、:171-177），已改；2 转盘整圈 tick/bonus 进同批按跨圈时刻排序（DrawableSpinner.cs:318-361），已改；3 taiko/mania 同刻顺序：进批结果不加分不加连击 HP 增量不为正，顺序改变不了状态，不改。先红 3 条。范围外 → 188（被动扫描性能）、189（taiko 鼓卷大音符 bonus 时机）。
