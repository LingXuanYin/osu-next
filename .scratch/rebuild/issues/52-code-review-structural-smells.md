# 52：代码审查里的结构性坏味道（判断题，待分诊）

**Status:** needs-triage

**类别建议**：enhancement · **区域**：代码结构
**来源**：51 号票的代码审查（2026-11-13）。这些是标准轴报的判断题（Fowler 坏味道），改动面大、不改变行为，51 号票本轮不做。逐条原文与证据见 [`findings.json`](../lane-reports-2026-10-01/code-review-2026-11-13/findings.json)（按 `id` 查）。

## 现象

| id | 坏味道 | 位置 | 一句话 |
| --- | --- | --- | --- |
| T1-1 | Divergent Change | `src/screens/SongSelect.svelte` | 8455 行、174 个顶层函数，112 个提交来自互不相关的票；三种面板的模板各抄一遍 |
| T1-2 | Divergent Change | `src/screens/Gameplay.svelte` | 3231 行，mod 装配、观看控制、失败演出、跳过、存回放都在一个组件 |
| T1-3 | Duplicated Code | `loaderTimeline.ts` 等 6 处 | 六套补间状态机各写一份（51 号票只收了缓动曲线与 `clamp01`） |
| T1-8 | Duplicated Code | `src/screens/hud/counterRolling.ts`、`src/screens/rollingNumber.ts` | 滚动计数器两套实现，四个 HUD 组件各抄一遍接线 |
| T2-19 | Duplicated Code | 四个模式的 `skinTextureBridge.ts` | 皮肤贴图桥抄了四份，已经各走各的 |
| T2-21 | Duplicated Code | 三个 `*Ruleset.ts` | Adaptive Speed 的记账、计分倍率上下文在各 ruleset 里各抄一份 |
| T2-22 | Divergent Change | 四个 `*PlayfieldRenderer.ts` | 每个 2500–3000 行，承担互不相关的关注点 |
| T2-24 | Duplicated Code | `osuFeedbackCurves.ts` 等 4 处 | 线性光颜色插值写了四份，端点与钳位处理不一致 |
| T3-30 | Shotgun Surgery / Primitive Obsession | `src/settings/SettingsScreen.svelte` | 加一个设置要改五处，条目 id 是裸字符串 |
| T3-31 | Primitive Obsession / Data Clumps | `src/mods/catalogue.ts` 等 | mod 缩写是裸字符串，`(mods, settings)` 成对穿过约 20 个签名 |
| T3-33 | Divergent Change | `src/audio/SamplePlayer.ts` | 1611 行，打击音、节拍器、失败音、重开音、回放循环都在一个类 |
| T3-34 | Duplicated Code | `beatmap/parser.ts`、故事板与 skin.ini 解码器 | `LegacyDecoder` 的文本原语抄了三份，已有分歧 |
| T3-36（部分） | Duplicated Code | `src/storyboard/` | 十个通道名手写枚举约 20 次（51 号票只收了死代码与 span 重复） |

## 核实

审查方读代码报出，leader 只按条目核了位置与规模，没有逐条复核取舍。分诊时逐条定：值得做的开成实现票并写清边界，其余 wontfix。

## Comments
