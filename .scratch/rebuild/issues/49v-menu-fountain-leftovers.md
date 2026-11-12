# 49v：主菜单喷泉两处残留：shoot() 清掉在飞粒子的消失计时器，发射音晚解码后在离开主菜单后才响

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：（05c）StarFountain.svelte 的 shoot() 清掉在飞粒子的消失计时器，粒子残留 DOM（05b 遗留）；（间歇修 2 发现）主菜单喷泉发射音首次异步解码慢时，在离开主菜单之后才 start()，选歌页上响一声 0.7 s；收尾批量开票 2026-11-13，leader roster

## 现象

(a) 再次 shoot() 时，在飞粒子的消失计时器被一并清掉，这些粒子留在 DOM 里；(b) 发射音首次异步解码慢时，离开主菜单后才开始播放，在选歌页上响一声约 0.7 s。

## 证据

- src/screens/menu/StarFountain.svelte:95、:105-108：`pendingTimeouts` 同时装生成计时器与消失计时器（:126-131 的 `despawnHandle` 也 push 进去），`shoot()` 开头对全部 `clearTimeout`；粒子从 `particles` 移除只靠消失计时器。
- src/audio/starFountainSoundOutput.ts:81-92：`playShoot()` 的 `.then` 里无条件创建并 `source.start()`，没有 dispose / 离屏判断。

## 核实（2026-11-13，集成分支当前提交）

present。两处代码形态与报告一致。
