# 102：选歌页选中难度面板的文字，在选中层 + 键盘光标层（+ 悬停层）叠加下对比度不足 4.5:1

**Status:** ready-for-agent

**类别**：bug（无障碍 / 可读性） · **区域**：选歌页
**来源**：73 号票（c-ss4，2026-11-16）在干净树上量出不达标，按 73 的 brief 停下交回，leader 开本票

## 现象

c-ss4 在 1280×720、脉动盒钉在 0.8 的 42 格（7 个星级 × 难度名 / 谱师名 × 3 种状态）里量到 25 格低于 4.5:1，最低 2.94:1（6.7★ 谱师名，选中 + 键盘光标 + 悬停）。常见状态（点一行后只有选中 + 键盘光标、指针移开）也有 9 格不达标（0.1★、4.2★、4.9★、6.7★ 的难度名和谱师名，加 2.0★ 谱师名）。只有 3.3★ 和 8.0★ 全过。把三层加色层隐藏后 126 格全过（最低 4.91:1），所以低读数来自这三层。43n 原来的挑法在同一夹具上也读出 23/42 格不达标。

## 证据

- c-ss4 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss4.md` 与 `c-ss4/`（逐格 tsv、对照、7 张红格截图）。
- 先红用例：分支 `impl/c-ss4-red73` 的提交 `177ce1f7`（`tests/73-songselect-layers-contrast.spec.ts`），用 `git cherry-pick 177ce1f7` 取。
- 共用量法 helper 已随 73 并入集成分支。

## Comments

### 分诊（2026-11-16，leader）

## Agent Brief

**Category:** bug
**Summary:** 选中难度面板的难度名、谱师名在选中层、键盘光标层、悬停层任意叠加、脉动到峰值时，对比度都 ≥ 4.5:1；层的结构与动效时序照官方不变。

**Current behavior:** 见上「现象」。三层都是加色层、画在文字之上（官方 `Panel.cs:136-165` 也是内容在下、四层加色在上），文字和底一起被加亮，底亮到接近白字时对比度跌破 4.5。

**Desired behavior:**
- 42 格（7 星级 × 难度名 / 谱师名 × 选中 + 键盘光标 / 选中 + 键盘光标 + 悬停 / 选中 + 悬停）在脉动盒 0.8 时全部 ≥ 4.5:1；门槛不放宽。
- 结构照官方：四层加色在内容之上、各层的显隐条件、脉动范围（0.4–0.8）、淡入淡出时长与缓动不变。
- 可调的是本仓自选的取值（SPEC §0：色值原创选取）：各加色层的颜色 / 不透明度、星级渐变的取色、文字色或文字阴影。先看官方文字有没有阴影 / 描边（`Panel.cs`、`PanelBeatmap*.cs` 一带），有就照官方补；仍不够再调本仓自选的层取值。选哪种、为什么，写进报告。
- 未选中、未悬停的面板外观不变；3.3★、8.0★ 这些本来就过的格不要变差。

**Key interfaces:** `src/screens/songSelectPanelLayers.ts`、`src/screens/PanelLayers.svelte`、相关令牌（`src/app.css` 与 `design/_tokens.css` 同步）；73 的量法 helper；`src/screens/songSelectRowContrast.test.mts`。

**Acceptance criteria:**
- [ ] 先红：cherry-pick `177ce1f7`，在改产品之前远端跑出红（与 c-ss4 读数一致）。
- [ ] 改后 73 spec 远端与本机 `--gpu` 都全过（Windows 字体渲染不同，两边都要跑）。
- [ ] `tests/43n-songselect-panel-motion.spec.ts:964` 的对比度用例改用 `pureRatio` 并 DPR 3（不再用 `legacyOnly`，c-ss4 量到原挑法偏宽松）。
- [ ] `songSelectRowContrast.test.mts` 的合成模型把选中层、键盘光标层和文字加亮建进去，成为不开浏览器的快速护栏（改前对坏取值红）。
- [ ] 视觉三轮（选中 / 键盘光标 / 悬停 × 低中高星级）看图；impeccable 对改过的 .svelte 逐条处置。
- [ ] 43e、43n、49l、59 远端不新增红；`npm run check` 退出 0。

**Out of scope:** 面板版式、动效时序；详情区「排行榜」页签对比度；选歌页背景。

本票范围内，Desired behavior 没有逐条写出的细节，以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。
