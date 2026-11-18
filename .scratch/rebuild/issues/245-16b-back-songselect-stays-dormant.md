# 245：过渡屏点返回后选歌页偶发 10 s 一直隐藏（`is-dormant` 不摘）

**Status:** done

**类别**：bug（偶发，疑似回归） · **区域**：选歌页挂起 / 露面
**来源**：239（c-2layout，2026-11-19）旁支，见 `close-2026-11-14/c-2layout.md`。

## 现象

`tests/16b-loader-footer-stars.spec.ts:84`（1280×720）偶发红：点过渡屏的返回钮后，`song-select` 在 10 s 内一直处于 hidden，节点带着 `is-dormant`。

| 提交 | 远端读数 |
| --- | --- |
| `b77b7e0a` | ×3 红 1/3 |
| 239 修后 | ×3 红 1/3 |
| `71759507`（223 并入） | 3/3 绿 |

可能的引入点在 223 之后，候选是 227 的 dormant 期间窗口尺寸 effect（`SongSelect.svelte`）。也可能与 129 / 177 / 204 的挂起与露面有关。玩家看到的会是：从过渡屏返回后，选歌页不出来。

## Agent Brief

**Category:** bug
**Summary:** 先用远端 ×10 量频率并确认现象，再二分找引入提交（每点 ×6），读那次失败时选歌页的挂起状态机（dormant / reveal 的状态与触发）。按原因修产品，用 16b:84 的高重复或一条更直接的先红用例。
**Acceptance criteria:**
- [ ] 报告给出引入提交与原因。
- [ ] 16b:84 远端 ×20 全绿；129、177、204、227（47u）、16b 整份远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `07713b7f`。c-dormant 做完，并入 07713b7f。引入提交 177（a93ed7ad）：挂起淡出的 finished 回调在恢复的两帧之间立 dormant 后无人撤；加守卫。16b:84 ×20 改前 5/20 红、改后全绿，确定性先红 tests/245。报告 close-2026-11-14/c-dormant.md。
