# 47l：远端门禁里 17b E6/E7、39m :513–:519 / :460「没有 __owGameplayRuleset」反复红

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：F3 块 2（e657c737）95 过，红 2：39m :519（已知环境）、39m :460「没有 __owGameplayRuleset」（S17b 过；与 17b E7 同一失败形态，F0 在 41 之前也出现）→ 环境，收尾时若仍反复出现开 needs-triage（游玩钩子在读数时已被撤，疑远端慢到谱面播完）。；收尾批量开票 2026-11-13，leader roster

## 现象

roster 条件「若仍反复出现开票」：17b E6 :408 / E7 :586、39m :513/:516/:517/:519 与 :460 在 S4、S5、S9a、S10、F0、G0 多轮复现，roster 判远端环境不处理；本机 39m 11/11 过。疑读数时游玩钩子已被撤。

## 证据

- src/screens/Gameplay.svelte:2277 装 window.__owGameplayRuleset，:2881 在组件清理时删；游玩屏随结算切换卸载，钩子随之消失
- tests/17b-osu-play-feedback.spec.ts:423 注释已写「最后一个物件判完后 RESULTS_DISPLAY_DELAY_MS（1 s）游玩屏就结算、钩子消失」；E6（:408）、E7（:586）读数依赖钩子仍在
- tests/39m-osu-legacy-feedback.spec.ts 多处 readRuleset（如 :425、:474、:532）同样依赖钩子在场

## 核实（2026-11-13，集成分支当前提交）

unknown。只读代码能确认「钩子在结算切换时被撤」这一机制存在，但判断不了远端是否仍反复红、是否真因机器慢到谱面播完。下一步：在远端再跑一轮 17b E6/E7 与 39m，看失败时 readRuleset 抛错的时刻是否晚于最后一个物件判完 + 1 s。
