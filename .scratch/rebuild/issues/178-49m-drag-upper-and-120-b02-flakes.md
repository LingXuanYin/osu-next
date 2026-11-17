# 178：49m-B 拖上界后读回不变（偶发）与 120 B-02 淡出中途帧偶发红

**Status:** done

**类别**：bug（测试判据 / 可能的产品时序） · **区域**：选歌页筛选滑杆、选歌页淡出
**来源**：129（c-stack，2026-11-17）的范围外发现，见 `close-2026-11-14/c-stack.md`。

## 现象

- `tests/49m-restore-filtered-played.spec.ts:319/350/378/395`（49m-B）：拖上界后读回仍是 10.1。129 分支同一块 12 次红 2 次，之后连续 10 次绿；集成分支 3 次全绿。已排除：控件禁用、选歌页仍 inert、通知卡盖住、进场晚于 settle（读数 `close-2026-11-14/c-stack/129-49m-intermittent.txt`；带被动 pointerdown 记录的临时提交 `7eeafe17`）。这个 spec 已为同一症状修过三次（`dad91450`、`a3f069d1`、`273687dd`）。
- `tests/120-songselect-ux.spec.ts:174`（B-02 淡出中途帧）12 次红 1 次。

## Agent Brief

**Category:** bug
**Summary:** 先让原因在按下那一步暴露：给 49m 的 `dragUpper` 加「按下后端点确实动了 / pointerdown 落在滑杆端点上」的断言与记录，远端多跑找出拖动没生效的那一步（命中目标、pointer capture、滑杆值提交时机、挂起选歌页恢复后的布局）。是产品问题就改产品（真实玩家拖滑杆也会丢），是测试问题就改判据。120:174 同法定位。不放宽阈值、不加重试。
**Acceptance criteria:**
- [ ] 报告写明两处偶发的机制与证据（拿不到复现就写明样本量与已排除项，不假装找到）。
- [ ] 49m、120 在远端 ×20 全绿；若改了产品，先红用例。
- [ ] `npm run check` 退出 0。

## Comments

### leader 远端对照（2026-11-17）

清单 `--repeat-each=12` 49m 全文件 + 120:174：集成分支 66b9ca0a（不含 129）108 条红 1（49m:319，`expect(...).toBeLessThan`）；129 分支 64860887 108/108 绿。49m-B 偶发是存量，不是 129 引入；120:174 本批两边都没红。日志 `<gate-dir>/leader-49m-{base,stack}*`（未入库）。129 的带被动 pointerdown 记录的提交 7eeafe17 已随 129 并入历史，可 `git show 7eeafe17` 取用。

- 2026-11-18 leader 关票：并入集成分支 `141e47cf`。c-49m 做完，并入 141e47cf（树与实现方 check 9752/9752 相同）。两处都是测试判据：49m-B 读端点时工具栏滑入未走完（官方同样滑入），dragUpper 先等 toolbarSlideDone；120 B-02 改读退场动画声明逐关键帧比 OutQuint，不依赖帧落点。各有先红与拔线证据；src 未改；远端 230/230。同类窗口排查 → 183。报告 close-2026-11-14/c-49m.md。
