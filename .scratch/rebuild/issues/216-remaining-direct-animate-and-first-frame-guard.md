# 216：另三处直接 element.animate 仍晚起步；202 的记录抓不到第一帧闪烁

**Status:** done

**类别**：bug（观感 / 时序 parity，测试守卫） · **区域**：主菜单提示、HUD 连击数、设置的恢复默认钮；tests/202
**来源**：208（c-anim，2026-11-18）的范围外发现，见 `close-2026-11-14/c-anim.md`。

## 现象

1. `src/screens/menu/MenuTipDisplay.svelte`、`src/screens/hud/ArgonComboCounter.svelte:57-60`、`src/settings/RevertToDefaultButton.svelte:80` 是同样的直接 `element.animate` 写法，不在 208 的清单里，大概率同样晚约 3 帧起步。`MenuTipDisplay` 有 `fill: forwards` 和自己的取值读数，改前先看。
2. 202 的记录器（`tests/helpers/animationStart.ts`）只断言 `currentTime > 0`，抓不到「第一帧先以起始值之外的值闪一下」这类问题；208 首版的 ResumeGate 光标先以 1 倍闪一帧再跳到 4 倍，只有 121 抓到了。

## Agent Brief

**Category:** bug
**Summary:** 三处改用 `src/design/animateNow.ts`（208 加的共用函数，创建即定起点并 backwards 填充），时长缓动照官方不变（各自写明官方 file:line；ArgonComboCounter 对 `osu.Game/Screens/Play/HUD/ArgonComboCounter.cs`）。记录器加逐帧取值断言：创建那一帧起被动画的属性值等于第一个关键帧的值（或已沿曲线前进），不得出现关键帧之外的值。
**Acceptance criteria:**
- [ ] 先红：三处各一组起步断言改前红；人为去掉 animateNow 的 backwards 填充时，新加的首帧取值断言红。
- [ ] 202、121、118、连击数与设置相关 spec 远端全绿；截图三轮；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `a5ca033a`。c-anim2 做完，并入 a5ca033a（并入后 check 9813/9813）。三处改用 animateNow；202 记录器加逐帧取值对照，去掉 backwards 填充时 27 条中 18 红（202 自己能抓第一帧闪烁）；连击数改前已在第 2 帧，起步断言做不出先红，如实记录。12 个受影响 spec 远端 123 passed；三轮截图。报告 close-2026-11-14/c-anim2.md。
