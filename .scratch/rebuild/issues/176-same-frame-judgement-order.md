# 176：同一帧内多个被动判定的入账顺序与官方核对

**Status:** done

**类别**：bug（数值 parity，待核） · **区域**：osu! 判定 / 计分
**来源**：172（c-interp，2026-11-17）的范围外发现，见 `close-2026-11-14/c-interp.md`。

## 现象

overlap 组 14 号随机谱面在 172 插值后判定计数完全相同，只是一个滑条尾早一帧判，与另一个滑条 tick 的 miss 落在同一帧；同帧入账顺序决定了连击先断还是先加，最高连击从 5 变 4，总分差 3850。

本仓：`src/modes/osu/OsuRuleset.ts` 的 `advance()` 把一帧内的被动判定收进 `PassiveJudgementBatch`（`src/scoring/healthProcessor.ts:40`），`flush` 按判定的规范时刻 `atMs` 稳定排序后依次应用。官方：每个 `DrawableHitObject` 在自己的 `CheckForResult` 里立即 `ApplyResult`，同帧顺序取决于 drawable 树的更新顺序（Playfield / HitObjectContainer 的子项顺序、嵌套物件相对父物件的先后）。

## Agent Brief

**Category:** bug
**Summary:** 先从官方源码定出同一帧内多个判定的入账顺序（HitObjectContainer 的排序依据、`DrawableSlider` 嵌套物件 head / tick / repeat / tail 的更新先后、`UpdateResult` 的调用点），写明 file:line。与本仓 `PassiveJudgementBatch` 的「按规范时刻稳定排序」逐情形对照；不一致处照官方改（保留 27-2 引入批的原因：掉血按规范时刻插在判定之间，不能回退）。
**Acceptance criteria:**
- [ ] 报告给出官方同帧顺序的规则与出处；一致则写明证据后以 wontfix 结。
- [ ] 不一致时：先红单测，构造同帧内「滑条尾判定 + 另一滑条 tick miss」等情形，断言连击 / 分数照官方顺序；改后绿；12 组计分夹具与 27-2 的掉血用例不变。
- [ ] `npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `98c786a4`。c-order 做完，并入 98c786a4（合并后 check 9740/9740）。官方同帧顺序不同于本仓，已照改：先按判定实际发生时刻，同刻按树序（开始时刻晚的先；滑条内 tick→折返→尾→头→滑条）。overlap 14 号 16 ms 步进最高连击 4→5，与 1/4/8 ms 一致；12 组计分夹具逐字节不变；远端 22 spec 106/106。近似：同刻物件官方按 ChildID 反序，本仓按谱面顺序大的先（推断一致）。范围外 → 180（头卡住的 tick 读跟踪时刻、转盘 bonus、taiko/mania 同刻顺序）、181（帧步长改变判定结果）。报告 close-2026-11-14/c-order.md。
