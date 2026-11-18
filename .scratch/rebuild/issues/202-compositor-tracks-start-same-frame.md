# 202：其余合成器 WAAPI 轨（工具栏收起、悬停层、闪光等）同样 pending 2–3 帧才起步

**Status:** done

**类别**：bug（观感 / 时序 parity） · **区域**：外壳动效 overlayMotion
**来源**：199（c-tbstart，2026-11-18）的范围外发现，见 `close-2026-11-14/c-tbstart.md`。

## 现象

199 查明走合成器的 WAAPI 动画（`translate`、`opacity`）创建后处于 pending，要等合成器首次提交才定起点，暖档每次都晚约 3 帧；工具栏出现两条轨已用 `startNow`（创建即 `startTime = performance.now()`）改到 1 帧。工具栏收起两条轨（`src/shell/Toolbar.svelte` 的 `h && poseShown` 分支；官方 `PopOut` 同在 `Update` 起步，`Toolbar.cs:287-298`）与其余 overlayMotion 合成器轨（悬停层、闪光等）仍有同样 pending。官方 transform 一律在调度那次 Update 起步。

## Agent Brief

**Category:** bug
**Summary:** `git grep` 列出所有经 `animateProp` / `tweenTo` 或直接 `element.animate` 的合成器轨，逐类照官方「调度那次 Update 起步」改为 `startNow`（或把 `startNow` 设为默认并列出例外与理由）。时长与缓动不变。118 / 120 等读起点的采样 spec 的起点预算按新时序改写（改的是对时序的期望，不是放宽），每处写明依据。
**Acceptance criteria:**
- [ ] 先红：工具栏收起与至少两类其他轨，暖档断言创建后 2 帧内 currentTime > 0，改前红。
- [ ] 外壳动效相关 spec（118、119、120、121、131、169、170、182、183）远端全绿；截图三轮；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `d8ad1bff`。c-start 做完，并入 d8ad1bff（并入后 check 9803/9803）。animateProp 所有轨创建即起步（199 的 startNow 撤掉，无例外）；11 组轨 3–4 帧 → 1–2 帧；118:302 原点改读动画创建时刻（阈值不动）；三轮截图无可见差别。直接 element.animate 的轨与 screen-dim、131 主菜单展开剩余 33–59 ms → 208。报告 close-2026-11-14/c-start.md。
