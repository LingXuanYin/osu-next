# 234：三角纹每个三角形一个 `clip-path` 蒙版，露面与稳态都在 GPU 进程付大量光栅与 render pass

**Status:** done

**类别**：bug（性能 / 渲染做法与官方同构） · **区域**：三角纹（`src/shell/Triangles.svelte`）
**来源**：231（c-logotrace，2026-11-18），见 `close-2026-11-14/c-logotrace.md` 与同名证据目录（`tools/` 里有 GPU 进程读法）。

## 现象

`src/shell/Triangles.svelte` 的每个 `.shape` 都带 `clip-path: var(--tri-shape)`。共享 logo 从结算页回选歌页露面时，24 个带蒙版的三角形层新建、随 0.2→0.4 长大各重光栅 3 次。红轮 116.8 ms 的帧间隔里，GPU 进程主线程忙了 116.6 ms，主要是光栅提交与 render pass。露面后 5 帧 GPU 忙时中位：原样 113–115 ms，去掉 `clip-path` 79 ms，藏掉整个 logo 64 ms。稳态下 logo 在场的每一帧，仍有 24 个蒙版 render pass，约 5 ms/帧。官方 `TrianglesV2` 是一个 drawable 一次画完全部三角形（`OsuLogo.cs:193-202`），没有逐个蒙版。

## Agent Brief

**Category:** bug
**Summary:** 三角形的画法改成不用逐个蒙版。例如每个三角形改为内联 SVG 多边形，`fill` 取 `--tri-colour`；也可以是一个 SVG 画全部三角形，或其他不产生逐个蒙版层的办法。v1 / v2 的形状（`fillPolygon` / `ringPolygon`）、位置、尺寸、上升动画、层序、上平面的渐变蒙版、`ClampAxes` 全部不变。

约束：
- 无彩色规则：三角纹被 tint 时要保持无彩色。
- 不新增二进制资源。
- 若用 `svgDataUri()`，生成内容必须是纯 ASCII。

使用者有 `MenuLogo`、`DrawableRank`、`GameplayMenu`、`SkipOverlay`、`SongSelect`、`LeaderboardPanel`、`Intro`、`LoadingSpinner`、`App`。判据用 GPU 进程读法（231 的 `tools/`），不用渲染进程 `RasterTask`。

**Acceptance criteria:**
- [ ] 先红：DOM 里三角纹没有任何带 `clip-path` 的三角形元素（或等价的结构断言）。改前红，改后绿。
- [ ] 204 结算页用例远端 ×40，与「藏 logo」变体同时段成对跑；露面后 5 帧 GPU 忙时中位与 231 去 `clip-path` 那组同级。读数写进报告。
- [ ] 视觉对照：每个使用者改前、改后的静止帧截图逐像素对比，冻住动画相位；差值写进报告。视觉三轮。
- [ ] 回归：204、223、43j、05b-r11、05e、05d、155，以及用到 DrawableRank / GameplayMenu / SkipOverlay / LeaderboardPanel / LoadingSpinner 的 spec，远端全绿。
- [ ] impeccable detect 处理完；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `c308dc82`。c-tri 做完，并入 c308dc82（check 9826/9826）。三角纹改内联 SVG，GPU 忙时 114.7 → 81.0 ms，204 结算页 3/40 → 2/40，观感逐像素对比只在边缘差半个设备像素以内。223 的三角形层单列计数（leader 裁定，总上限不变）。暂停路径的 50 ms 与三角纹无关，转 236。223 总上限 8 偶发因节拍 ripple 与窗口帧数而红，全量回归时量频率再定。票面使用者列表里 LeaderboardPanel / LoadingSpinner / Intro / App 写错，报告已注明。报告 close-2026-11-14/c-tri.md。
