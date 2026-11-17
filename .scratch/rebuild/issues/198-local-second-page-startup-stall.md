# 198：本机同一用例里第二个新页面启动偶发卡住，10 s 内主菜单不出现

**Status:** ready-for-agent

**类别**：bug（可能的产品启动缺陷） · **区域**：应用启动 / 主菜单
**来源**：184（c-39c，2026-11-18）的发现，见 `close-2026-11-14/c-39c.md`。

## 现象

`tests/39c-catch-gameplay.spec.ts:2484`（hyperdash，每个样本开新页面）本机 `--gpu` ×5 里 1 次超时：第二个页面的 `gotoSongSelect` 等 `main-menu` 10 s 没出现。远端 160 次未见。同一用例本机两页装配正常时 28–32 s。

## Agent Brief

**Category:** bug
**Summary:** 本机复现（同一浏览器上下文里连续开第二个新页面，`--repeat-each` 多跑），在卡住的那次抓 trace / 控制台 / 网络与 IndexedDB 打开时序，定位启动卡在哪一步（IndexedDB 被前一页锁住、音频上下文、字体 / 皮肤加载、Service Worker、着色器首编等）。是产品问题（玩家开第二个标签页也会卡）就按原因修；是测试夹具（前一页未关净）就修夹具。不加重试，不放宽 10 s。
**Acceptance criteria:**
- [ ] 报告写明机制与证据（拿不到复现就写样本量与已排除项）。
- [ ] 39c:2484 本机 `--gpu` ×10 全绿；改产品时先红；`npm run check` 退出 0。
