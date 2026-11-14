# 85：「有故事板」标记按归档里有没有任意 .osb 判断，与 48t 后只播主文件名的 .osb 不一致

**Status:** needs-triage

**类别建议**：bug · **区域**：谱面库
**来源**：收尾批次段 c-skin1（2026-11-15，48t）实现方回报

## 现象

48t 之后，游玩只读官方主文件名「艺术家 - 标题 (谱师).osb」那一份。但导入时 `hasOsb` 判的是「归档里有任何 `.osb`」，并据此置 `hasStoryboard`。所以只带一份文件名不相符的 `.osb` 的谱面集，会显示「有故事板」，游玩时却不播。

## 证据

- 本仓 `src/beatmap/osz.ts:246`、`:275`、`:330`（33292f2f 上的行号）。
- 官方的 `HasStoryboard` 是联网 API 字段（`osu.Game/Online/API/Requests/Responses/APIBeatmapSet.cs:50`），本地没有对应的判定；分诊时要定本仓这个标记该怎么判、用在哪些地方（选歌页标记、筛选等）。
- c-skin1 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-skin1.md`「范围外发现」2。
