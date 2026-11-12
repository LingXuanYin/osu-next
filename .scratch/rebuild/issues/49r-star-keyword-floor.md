# 49r：搜索 star 关键字比较原值，官方先 FloorToDecimalDigits(2)

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：收尾批量开票 2026-11-13，leader roster。
  - 34d 发现：star 关键字比原值（官方先 FloorToDecimalDigits(2)）；…

## 现象

搜索 `star` 关键字比较的是星级原值，官方先 `FloorToDecimalDigits(2)` 再比较。滑块不受影响；43t 只改了显示用的 formatStarRating。

## 证据

- `src/screens/songSelectFilter.ts:763`：`numericMatch(criteria.star, row.diff.starRating)`，用原值。
- `src/scoring/formatUtils.ts:11` 已有 `floorToDecimalDigits`，筛选没有用它。
- 官方：pinned-b11b274d `osu.Game/Screens/Select/BeatmapCarouselFilterMatching.cs:81`：`criteria.StarDifficulty.IsInRange(beatmap.StarRating.FloorToDecimalDigits(2))`。

## 核实（2026-11-13，集成分支当前提交）

仍存在：关键字区间比较未取整。
