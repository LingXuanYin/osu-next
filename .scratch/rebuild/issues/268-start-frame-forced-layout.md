# 268：点「开始」那一帧的强制布局（claimSharedLogo 60–70 ms，measurePlayfield 约 20 ms）

**Status:** done

**类别**：bug（性能） · **区域**：选歌 → 过渡屏 / 游玩 HUD
**来源**：247（c-loader，2026-11-19）旁支，见 `close-2026-11-14/c-loader.md`「旁支」一节，证据在 `c-loader/247/`。

## 现象

两处强制布局，官方都没有对应物：
- 点「开始」的那一帧，`claimSharedLogo` 强制布局，约 60–70 ms；
- `measurePlayfield` 读 `offsetLeft` 强制布局，约 20 ms（248 改过它的量法）。

## Agent Brief

**Category:** bug
**Summary:** 去掉这两处同步读布局：把读挪到写之前批量做，或用已知的尺寸推算，或在下一帧读。行为与位置读数不变，即 248 和 39i 的判据不动。先红：点开始那一帧的最长任务有上限，判据依据改前读数。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3，或本机 `--gpu` 成对）。
- [ ] 248、39i、16b 系、247、251 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 追加：261 查到，从主菜单进选歌页时，`claimSharedLogo` 的 `geometry()` 会在点击回调里强制排版，耗时 28–49 ms。和本票是同一个函数，一并处理。量长帧要关 tracing，见 `tools/local/README.md`。

- 2026-11-19 leader 关票：并入集成分支 `b9f7986b`。报告 close-2026-11-14/c-loader2.md。三处强制布局：先红改前 ×3 红，改后 ×3 为 0。判据改为只卡强制布局；最长任务的大头是过渡屏第一次布局，改前改后读数重叠，不能当判据，leader 认可。主菜单进选歌页时点击任务里剩下的 19–33 ms，来自选歌页挂载时的同步读布局，另开 276。16b-s4:501 测量起点随改，经变异验证，leader 认可。
