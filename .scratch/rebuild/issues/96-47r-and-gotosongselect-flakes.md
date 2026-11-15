# 96：47r 退出窗口用例远端高红率；gotoSongSelect 本机偶发卡在主菜单

**Status:** needs-triage

**类别建议**：bug（测试仪器，第 2 条可能与 49x 有关） · **区域**：测试仪器 / 主菜单导航
**来源**：收尾批次段 c-play3（2026-11-15）实现方回报

## 现象

1. `tests/47r-exit-window-pageerror.spec.ts:90-99` 远端红率很高：基线 11/20 红、c-play3 head 12/20 红，与 c-play3 无关。实现方推断（未单独验证）：`quitAndResize` 读状态的时刻落在暂停层 200 ms 淡出窗口边缘，应等 `menuGoneAtMs` 非空再读。
2. `tests/helpers/navigation.ts:80-81` 的 `gotoSongSelect` 在本机偶发卡死在点主菜单按钮那一步（c-play3 本机 24c ×10 里 19/20，红的一次死在这里，没走到被测代码；远端同样 ×10 是 20/20）。可能与 49x 之后的主菜单时间线有关，也可能与 94（05d 展开延迟远端红）同源，未追。这个 helper 被大量 spec 共用，偶发卡死会散落成各处的单发红。

3. `tests/helpers/songSelect43v.ts:67-76` 的 `clickAtRest` 在目标不完整落在可视区时回落到 Playwright 自己的 `click`，右键会被随后到的 scroll 关掉菜单（c-ss3 在 49n 里绕开，共用 helper 没动）。

c-ss3 段（2026-11-16）对第 2 条多一份旁证：它本机 59 ×4 里有一遍卡在 `gotoSongSelect`。

## 证据

- c-play3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play3.md`「范围外的发现」3、4；47r ×10 / ×20 对照在 `c-play3/regression-remote.txt`。
