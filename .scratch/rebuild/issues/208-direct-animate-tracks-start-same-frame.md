# 208：直接 element.animate 的合成器轨与 screen-dim 仍 pending 约 3 帧才起步

**Status:** done

**类别**：bug（观感 / 时序 parity） · **区域**：外壳与各屏动效
**来源**：202（c-start，2026-11-18）的范围外发现，见 `close-2026-11-14/c-start.md`。

## 现象

202 让 `src/shell/overlayMotion.ts` 的 `animateProp` 对所有轨创建即定起点（`startTime = performance.now()`），覆盖经它的 11 组轨。不经它、直接 `element.animate` 的合成器轨没动，大概率同样 pending 约 3 帧：`PanelLayers.svelte:66/91/99/109`、`SongSelect.svelte:1196/4074/4100/4114`、`src/settings/drawerAnimator.ts:47-48`、`ResumeGate.svelte:126/166`、`MainMenuButton.svelte:490`、`osuAnimatedButton.ts:17-18`、`WatchIconButton.svelte:45`（行号以 202 并入时为准）。`App.svelte` 的 `screen-dim`（Svelte `transition:`）创建后也 3 帧才起步。另：131 主菜单展开暖档起点晚 33–59 ms，合成器等待已去掉后仍剩，来源未查。官方 transform 一律在调度那次 Update 起步。

**不要套用**：`SongSelect.svelte:3539` 与 `Results.svelte:233` 是 139 / 186 的专门写法。

## Agent Brief

**Category:** bug
**Summary:** 先 `git grep` 核实上面的清单（以当前代码为准，可能有增减），逐处确认 pending 帧数；把同帧起步收成一个共用的小函数（或改为经 `animateProp`），各调用点照官方在调度时起步。`screen-dim` 若 Svelte transition 做不到同帧起步，换成同样经 `animateProp` 的写法，时长缓动不变。131 主菜单展开剩余的 33–59 ms 查到来源；属于同类就一并修，不属于就写进报告。
**Acceptance criteria:**
- [ ] 先红：扩展 `tests/202-compositor-tracks-start.spec.ts`，每类轨断言创建后 2 帧内 `currentTime > 0`，改前红。
- [ ] 118–121、129、131、132、139、169、170、177、182、186、202 远端全绿；截图三轮；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `<pruned>`。c-anim 做完，并入 <pruned>（并入后 check 9803/9803，0 警告）。共用 animateNow（创建即起步 + backwards 填充）覆盖票面清单全部直接 animate 调用点；screen-dim 改 ScreenDim.svelte 经 tweenTo；改前第 3 帧起步、改后 1–2 帧；首版的 ResumeGate 第一帧闪烁已修；131 剩余 33–59 ms 判定为与官方 AddDelayed 同类的帧量化延迟，不修。三轮截图。另三处直接 animate 与 202 首帧取值守卫 → 216。报告 close-2026-11-14/c-anim.md。
