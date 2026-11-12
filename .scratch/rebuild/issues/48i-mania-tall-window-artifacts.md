# 48i：mania 在 600×900 二倍像素下音符帽有淡黄对角细线；Maximum 缩放近方窗口黑边偏离官方

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：收尾批量开票 2026-11-13，leader roster。
  - 20j 发现：600×900 二倍像素音符帽条约 14 px 淡黄对角细线（原因未查）；D397 Maximum 缩放近方窗口黑边偏离官方；…

## 现象

(a) 600×900 二倍像素下音符帽条有约 14 px 的淡黄对角细线，原因未查；(b) D397 的 Maximum 缩放对所有皮肤的竖屏单舞台生效，近方窗口黑边偏离官方（20j 关票评论同）。

## 证据

- `src/modes/mania/ManiaPlayfieldRenderer.ts:312`：竖屏单舞台改用 Maximum 缩放（D397），`src/modes/mania/playfieldFit.ts:1-10` 说明只改竖屏单舞台这一支，Minimum 仍是 1024×768 居中留边。
- 官方对照：`playfieldFit.ts:5-10` 引用的 `DrawSizePreservingFillContainer.cs:46-70`（pinned-b11b274d）。
- (a) 的细线属于渲染像素，只读代码没有找到对应的绘制处。

## 核实（2026-11-13，集成分支当前提交）

(b) 仍存在：Maximum 支路仍对竖屏单舞台无条件生效，代码未改。(a) 只读代码判断不了：需要在 600×900、DPR 2 下截图才能确认今天是否还在。
