# 285：logo / 选歌页三角纹每条三角各自跑 CSS 动画，主线程每帧记样式失效

**Status:** ready-for-agent

**类别**：bug（性能 / 结构 parity） · **区域**：三角纹（Triangles.svelte）
**来源**：277 / 281（c-perfdiag，2026-11-19）范围外发现，见 `close-2026-11-14/c-perfdiag.md`。

## 现象

logo 三角纹有 24 条 `tri-rise` 动画，每帧都在主线程上记样式失效；主菜单空闲时每帧 0.6–0.8 ms，选歌页三角纹条数更多。官方 `TrianglesV2` 是一个 drawable 一次画完，见 `OsuLogo.cs:193-202`。

## 待定

先评估以下两种改法的收益与风险，再决定是否做：

- 改成单个 canvas 或 Pixi 绘制，或用一个合成器动画驱动整组；
- 现状的成本在可接受范围内，不做。

评估要覆盖本仓的低端机读数，以及选歌页的条数。

## Comments

- 2026-11-19 leader 分诊：转为 ready-for-agent。263（c-perf2）补充的读数：选歌页难度面板里每个三角形一个合成层，共 37–128 个；把它们藏掉后，每帧 render pass 从 37 降到 23，远端合成线程的忙时约降四成。官方 `TrianglesV2.cs` 是一个 drawable 批量画出来的。另外，`SharedLogo.svelte:282`、`:344` 的 rAF 加上 307×307 的可视化 SVG 每帧重画，2 s 内占主线程 100–145 ms；官方 `LogoVisualisation.cs` 是一个 drawable，每帧只更新顶点。

## Agent Brief

**Category:** bug
**Summary:**
1. 三角纹照官方 `TrianglesV2` 的结构，改成单个绘制面批量画，例如每个三角纹实例用一个 canvas 2D，或者走 Pixi。这样不再是每个三角一个 DOM 元素、一个合成层。外观、速度、密度、随机分布照现有实现与官方，截图三轮比对。
2. logo 可视化改成单个绘制面，每帧只更新数据（canvas），不再每帧重建 SVG。外观与 267 的数值不变。
3. 做完后重新评估 263 的 `::before` 绕过：撤掉它，看 263 守卫能不能单靠这次的层数下降保持绿（DPR 1.5，远端 ×5）。能就撤；不能就保留，并写明读数。

先红：
- 选歌页静置时合成层数或 render pass 有上限；
- 主菜单 2 s 内可视化占用主线程有上限。

两条判据都依据改前读数。
**Acceptance criteria:**
- [ ] 两条先红改前红、改后绿（远端 ×3）。
- [ ] 视觉三轮；impeccable detect 处理完。
- [ ] 263 守卫远端 ×5 绿（撤或不撤 `::before` 都要绿）。
- [ ] 05b 系、117、223、267、43 系、252、263 远端全绿；`npm run check` 退出 0。
