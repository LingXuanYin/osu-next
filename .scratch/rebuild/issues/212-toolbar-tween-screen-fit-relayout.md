# 212：工具栏滑入 / 滑出期间逐帧改 .screen-fit 宽高，整页重排重光栅

**Status:** done

**类别**：bug（性能） · **区域**：外壳 / 工具栏偏移跟随
**来源**：204（c-reveal，2026-11-18）的范围外发现，见 `close-2026-11-14/c-reveal.md` 与 `c-reveal/204/`。

## 现象

工具栏滑入的 500 ms 里，`src/App.svelte` 的 `stepToolbarTween`（约 `:968`）→ `applyToolbarOffset`（约 `:932`）逐帧改 `.screen-fit` 的宽高与缩放，整页随之重排、重光栅：暂停菜单「退出」回选歌页时客户端光栅 201 ms，舞台定住时降到 19 ms。这是 204 暂停退出那条 `test.fixme`（`tests/204-songselect-reveal-frames.spec.ts`）没达标的主因；进结算页时结算页自己的 `#document` 也每帧 Paint 一次。官方 `OsuGame.cs:1722` 也每帧改内边距，但它的引擎每帧本来就整体重画，不多出光栅；本仓用 DOM，逐帧改尺寸的代价不同。

## Agent Brief

**Category:** bug
**Summary:** 保住 131 的观感（内容区随工具栏偏移的位移与缩放时序、缓动照官方，`Toolbar.cs` / `OsuGame.cs:1722` 写明 file:line），把逐帧的尺寸改动换成不触发重排的做法：例如动画期间只用 `transform`（平移 + 缩放）逼近，动画结束那一帧再落一次真实尺寸；或证明某种写法在视觉上与逐帧改尺寸等价。比较两种做法在动画中途的截图差异（文字是否发糊、边缘是否错位），选视觉无差且光栅最少的。做完把 204 的暂停退出用例从 `test.fixme` 改回正常用例。
**Acceptance criteria:**
- [ ] 先红：204 暂停退出用例（去掉 fixme）改前红；改后远端 ×5 绿。
- [ ] 131、169、170、182、204、205、121 远端全绿；DPR 1 / DPR 2 动画中途截图三轮（与改前对照）；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `ca99bb26`。c-fit 做完诊断，并入 ca99bb26（只有报告、证据与注释，产品未改）。leader 裁定：不采用 transform 逼近——选歌页列宽随舞台宽变化，官方也逐帧重排（OsuGame.cs:1722），等比缩放出黑边、分轴缩放拉伸文字，都破坏观感 parity 与 131 的逐帧单位判据。204 暂停退出保留 fixme，等 213（游玩屏卸载）并入与 215（204 用例帧长基线）修好后重测；仍红再开票降低选歌页左列与右上控件随宽度重光栅的代价。报告 close-2026-11-14/c-fit.md。
