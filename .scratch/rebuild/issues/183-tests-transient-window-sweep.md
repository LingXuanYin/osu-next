# 183：同类测试窗口排查——游玩退出后工具栏滑入期间读几何、依赖帧落在瞬态里

**Status:** ready-for-agent

**类别**：bug（测试判据） · **区域**：e2e helper
**来源**：178（c-49m，2026-11-18）的范围外发现，见 `close-2026-11-14/c-49m.md`。

## 现象

178 查明两类偶发机制：(a) 从游玩退出后工具栏 500 ms 滑入期间屏幕舞台每帧缩放平移，按位置读几何再点会落错（49m-B，修法 `toolbarSlideDone`）；(b) 断言要求某一帧恰好落在一段短瞬态里，远端长帧会错过（120 B-02，修法改读动画声明）。同类窗口还在：

- `tests/helpers/jukeboxFlow.ts:97` `leaveGameplay` 返回时工具栏还没滑完；用它的 43y、43s、28b-2、38g 若有按位置读几何的步骤，有 (a) 的窗口。
- `tests/120-songselect-ux.spec.ts` 的 `firstBirch` 首帧不透明度 < 0.9 是 (b)：11-16 先红日志里红过。

## Agent Brief

**Category:** bug
**Summary:** 把 `toolbarSlideDone` 提到共用 helper，`leaveGameplay` 返回前等它（或在用到几何的调用点等）；逐个核 43y、43s、28b-2、38g 里按位置读几何的步骤。`firstBirch` 照 178 对 B-02 的做法改读动画声明。再 `git grep` 一遍其他「要求有帧落在 < 100 ms 瞬态里」的断言（120、121、119 的动效 spec），同法处理。不放宽阈值，不加重试。
**Acceptance criteria:**
- [ ] 每处改动有先红：(a) 用 178 的「暂停工具栏滑入后放行」造法、(b) 用人为停顿造法，旧判据红、新判据绿。
- [ ] 拔线：对应产品动效改坏（缓动指数、去掉动画）仍红。
- [ ] 受影响 spec 远端 ×10 全绿；`npm run check` 退出 0。
