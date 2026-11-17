# 160：37b 间奏减弱用例（:690 / :706）在集成分支上 6/6 红

**Status:** done

**类别**：bug（测试，疑似 100 引入） · **区域**：背景视频 / 间奏压暗
**来源**：c-repro2（95/110/114/101，2026-11-17）的范围外发现，见 `close-2026-11-14/c-repro2.md`。

## 现象

`tests/37b-background-video.spec.ts:690`、`:706`（间奏减弱默认开 / 关）在 `5eb72a15` 上远端 ×3 6/6 红：`probeRgb` 截图读到 192，GL 读回是 120，截图里有 DOM 层压着（`:699`、`:712`）。`5eb72a15` 已含 100（`06112560`，整套 BreakOverlay，中央阴影和箭头都是间奏里的 DOM 层）。100 的回归面里没有 37b。

## Agent Brief

**Category:** bug
**Summary:** 先成对确认是不是 100 引入：`06112560^1` 与 `06112560` 各 ×3。如果是，说明这两条用例截图取样的位置落在了 BreakOverlay 下面（官方间奏也有这层覆盖，覆盖本身是对的）。改测试：取样避开覆盖层，或在取样那一刻隐藏 BreakOverlay（同 `hideHudForPixels` 的做法），不动产品。如果不是 100 引入，再二分。
**Acceptance criteria:**
- [ ] 成对读数与判读写进报告。
- [ ] 改后远端 37b 全份 ×3 全绿；拔线（`isBreakNow` 恒 false）仍红。
- [ ] `npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `664e682b`。c-flake2：成对确认是 100 引入（06112560^1 6/6 过，06112560 6/6 红）。间奏里画布中点被 BreakOverlay 的中央阴影盖住，截图读到 192，GL 读回 120，产品压暗值正确。tests/helpers/pauseMenu.ts 新增 hideBreakOverlayForPixels，37b 的 begin() 调用；远端 37b ×3 93/93；拔线 computeIsBreakNow 恒 false 2/2 红（票面写的 isBreakNow 那个 $derived 不管压暗，拔它仍绿）。本机 37b:725 稳定红（与本票无关）开成 171。
