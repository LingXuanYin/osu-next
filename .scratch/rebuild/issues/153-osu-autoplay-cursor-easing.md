# 153：osu! autoplay 缺移向物件的缓动光标帧与起始帧

**Status:** done

**类别**：bug（功能 / 观感 parity） · **区域**：回放 / autoplay（osu!）
**来源**：92（c-mania，2026-11-17）实现方报告的范围外发现，见 `close-2026-11-14/c-mania-81-92.md`。

## Agent Brief

**Category:** bug
**Summary:** 本仓 osu! autoplay 只在物件时刻出帧，光标在物件之间瞬移；官方 `OsuAutoGenerator` 在两个物件之间用 `moveToHitObject` 生成缓动移动帧，并以 (256,500) 的起始帧开局（`OsuAutoGenerator.cs:84`）。照官方补齐。

**Desired behavior:**
- 起始帧 (256,500)，时刻照官方。
- 物件之间的移动帧照 `OsuAutoGenerator.moveToHitObject`：缓动函数、帧间隔（`GetFrameDelay` 乘 rate，见 92 关票说明）、等待与提前量的分支逐条照抄。
- 判定、整圈数、bonus、总分、rank 与改前逐位不变（92 的 12 组夹具）。

**Key interfaces:** `src/replay/autoplay/osu.ts`、`src/replay/autoplay/osu.test.mts`。

**Acceptance criteria:**
- [ ] 先红后绿：对官方逐帧手算的光标坐标写单测（至少：起始帧、两圈之间的中点、滑条后接圈）。
- [ ] 12 组夹具判定与总分逐位不变。
- [ ] AT 局实机截图按真实时间采样两张，确认光标沿曲线移动。
- [ ] `npm run check` 退出 0；22g、27-2 与 autoplay 相关 spec 在远端全绿。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `d33b1e68`。c-auto：照 OsuAutoGenerator.moveToHitObject 补起始帧 (256,500)（官方在 :76，不是 brief 写的 :84）与物件间缓动光标帧；先红 osu.test.mts 新增 7 条；12 组计分夹具判定、整圈数、总分、rank 逐位不变。重叠物件的帧删改（OsuAutoGenerator.cs:321-338）开成 166。
