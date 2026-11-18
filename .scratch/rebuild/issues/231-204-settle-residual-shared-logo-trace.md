# 231：204 结算页用例残余 3/40 红来自共享 logo，但不在光栅（要按 trace 找长帧来源）

**Status:** done

**类别**：bug（性能，原因未明） · **区域**：共享 logo / 选歌页露面
**来源**：228（c-logohide，2026-11-18）核对结果，见 `close-2026-11-14/c-logohide.md`；前情 223（`close-2026-11-14/c-logo.md`）与 204（`.scratch/rebuild/issues/204-songselect-reveal-raster-stall.md`）。

## 现象

204 结算页 → 选歌页用例远端 ×40 成对：集成分支 3/40 红（暖档 80 轮里 7 轮有超 2 帧的间隔），204 setup 里藏掉共享 logo 后 0/40（1 轮）。228 已排除光栅（露面窗口 logo 子树光栅 4 个任务共 0.1 ms）与 `visibility: hidden` 手段（改 `inert` 读数不变，试做在分支 `tmp-c-logohide-fix`）。

## Agent Brief

**Category:** bug
**Summary:** 用 Chrome trace（DevTools Performance 事件：样式重算、布局、Paint、合成、脚本任务）对齐露面那一刻，在红的轮次里找超长帧里到底是什么在花时间，并归到共享 logo 的具体元素或代码路径。228 留下的未验证候选：`shown` 翻转时 `.shared-logo` 的 class 变化触发子树样式重算、球透明度从 0 起跳、三角纹动画恢复。找到后按原因修（照官方 `OsuLogo.cs` / `SongSelect.cs:778-784` 的行为），先红用 204 结算页用例在 ×40 下的读数对比；找不到确定原因就把 trace 读数写进报告并说明还差什么。
**Acceptance criteria:**
- [ ] 报告给出红轮次长帧的 trace 归因（事件类型、耗时、元素或函数）。
- [ ] 若修：204 结算页用例远端 ×40 与「藏 logo」变体同时段成对，读数写进报告；223、49w、05e、05d、155、43j、05b-r11 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `e9c8a082`。c-logotrace 诊断完，报告并入 e9c8a082。归因：共享 logo 球面三角纹 24 个 clip-path 蒙版在露面时新建并随长大重光栅，GPU 进程主线程额外约 40 ms；修复按官方 TrianglesV2 单 drawable 同构转 234。附带：223 / 228 只读渲染进程 RasterTask 的读法看不到 OOP 光栅，以后以 GPU 进程读法为准。报告 close-2026-11-14/c-logotrace.md。
