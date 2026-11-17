# 194：清空曲库的长按确认框偶发不消失

**Status:** done

**类别**：bug（测试判据 / 可能的产品时序） · **区域**：设置 / 曲库维护、e2e helper
**来源**：184（c-39c，2026-11-18）的范围外发现，见 `close-2026-11-14/c-39c.md`。

## 现象

远端 10 次里 1 次：`clearLibrary` 的长按确认之后确认框没有关闭（旧树 `tests/39c-catch-gameplay.spec.ts:456`，run `c-39c-full-c`）。184 已从 39c 移除 `clearLibrary`，但其他走「长按确认删除」的 spec 可能有同样偶发。

## Agent Brief

**Category:** bug
**Summary:** `git grep` 列出所有走长按确认删除 / 清空的 spec 与 helper。远端多跑找出确认框不关的那一步（长按计时是否被长帧打断、按下 / 松开的时机、确认后关闭动画、对话框的 DOM 是否被重挂）。玩家长按也会丢的就改产品（照官方 `HoldToConfirmContainer` / `DangerousSettingsButton` 的时序，写明 file:line），否则改 helper。不加重试。
**Acceptance criteria:**
- [ ] 报告写明机制与证据（拿不到复现就写样本量与已排除项）。
- [ ] 用到它的 spec 远端 ×10 全绿；改产品时先红；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `<pruned>`。c-hold 做完，并入 <pruned>（树与实现方 check 9794/9794 相同）。删除谱面集确认框照官方 PopupDialog.cs:94-106 先收框再执行（存储慢时按满的框一直开着，先红 ×3）；带出的数字键泄漏进搜索框一并修。远端原 1/10 失败未复现，改动依据为官方 parity 加确定性先红。16b-s4 三条存量红 → 201。报告 close-2026-11-14/c-hold.md。
