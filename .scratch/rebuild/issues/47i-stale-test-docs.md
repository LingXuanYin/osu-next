# 47i：测试注释 / 悬停模型 / 规则表停在旧状态

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：43w（tests/43i-songselect-mod-star-rating.spec.ts 注释）；43n（songSelectRowContrast.test.mts 悬停模型）；43r（43p 规则表 C24 / N8）；收尾批量开票 2026-11-13，leader roster

## 现象

三处文字停在旧状态：43i spec 里钩子位置的注释；行对比度测试的悬停模型；43p 规则表 C24 仍写「不做」。

## 证据

- tests/43i-songselect-mod-star-rating.spec.ts:389：注释写钩子见 `SongSelect.svelte` 的 `__ow43iCalculateStarRating`；实际读取点在 src/shell/beatmapDifficultyCache.ts:38-43（16b S4 起）。
- src/screens/songSelectRowContrast.test.mts:8-9、:57-60、:72-76：模型按 `.ss-row:hover` + `--surface-hover` 6% 白叠层合成；当前 src/screens/SongSelect.svelte 里没有 `.ss-row:hover` 规则，悬停是 src/screens/PanelLayers.svelte:120-135 的 `.pl-hover`（`hsl(210 95% 62% / 0.1)`，100 ms 淡入 / 1000 ms 淡出）。
- .scratch/rebuild/lane-reports-2026-10-01/43p-evidence/official-rules.md:84：C24 行结论仍是「不做 … 无承接方」，没有指向 43r；:130 的 N8 行已写「另开新票 43r」。43r 票面 Status 为 done（.scratch/rebuild/issues/43r-leaderboard-score-context-menu.md:3）。

## 核实（2026-11-13，集成分支当前提交）

present。三处都仍停在旧状态。
