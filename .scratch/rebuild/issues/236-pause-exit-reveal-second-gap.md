# 236：暂停「退出」回选歌页，露面后第 2 个帧间隔几乎每遍一个约 50 ms（来源未明）

**Status:** ready-for-agent

**类别**：bug（性能，原因未明） · **区域**：游玩 → 选歌页回退
**来源**：233（c-pauseexit，`close-2026-11-14/c-pauseexit.md`）与 234（c-tri，`close-2026-11-14/c-tri.md` 的暂停读数，`c-tri/234/runs/pause204-*.txt`）；c-ssraster（`close-2026-11-14/c-ssraster.md`）也见过同一现象。

## 现象

`tests/204-songselect-reveal-frames.spec.ts` 的暂停「退出」用例（`test.fixme`）去掉 fixme 后远端 10/10 红。露面后第 2 个帧间隔中位 50 ms，20 次里 15 次超过 40 ms。已排除：舞台逐帧改宽高 / 缩放（233 的 nofit 变体仍在）、三角纹逐个蒙版（234 改后仍在）、暂停菜单层重光栅（224 已修）。

## Agent Brief

**Category:** bug
**Summary:** 对齐露面时刻，逐线程归因第 2 个间隔：渲染主线程、合成线程、GPU 进程主线程（231 的 GPU 进程读法在 `close-2026-11-14/c-logotrace/tools/`）。归到具体的事件、元素或代码路径，比如游玩屏卸载、延后销毁队列（213）、Pixi 应用归还（141 / 226）、音频切换、选歌页恢复时的 effect。按原因修，照官方回退时序；先红用 204 暂停用例或针对这一间隔的读数。若找不到确定原因，写明 trace 读数与还差什么。
**Acceptance criteria:**
- [ ] 报告给出第 2 个间隔的逐线程归因。
- [ ] 若修：204 暂停用例去 fixme 后远端 ×20 读数写进报告，目标全绿；204 整份、213、141、224、129、131 远端全绿；`npm run check` 退出 0。
