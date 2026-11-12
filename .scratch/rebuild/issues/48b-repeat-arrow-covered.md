# 48b：osu 重复箭头被滑条球盖住（未单独验）

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：17b：重复箭头被球盖住，未单独验。（收尾批量开票 2026-11-13，leader roster）

## 现象

17b 报告重复箭头被滑条球盖住，当时未单独验证。

## 证据

- src/modes/osu/OsuPlayfieldRenderer.ts:1179-1197：物件层顺序 [ bodyContainer(body, partsShake(tail, tailOverlay, ticks, 折返箭头)), …其它物件…, partsContainer(ball, ballArgon, follow) ]，球与跟随圈在箭头之上。
- 官方：pinned-b11b274d osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSlider.cs:98-122：repeatContainer 在 shakeContainer 里，`Ball` 排在 headContainer、OverlayElementContainer 之后，层序同样是球在重复箭头之上。

## 核实（2026-11-13，集成分支当前提交）

仍存在（层序上球盖住箭头），但本仓层序与官方一致；没有运行截图验证具体盖住多少、观感是否与官方相同。
