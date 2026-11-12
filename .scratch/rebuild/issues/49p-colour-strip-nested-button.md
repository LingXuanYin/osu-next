# 49p：色块条 <button> 嵌在 role=button 面板里（无 axe 检查）

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：（43v）色块条 <button> 嵌在 role=button 面板里（无 axe 检查）（收尾批量开票 2026-11-13，leader roster）

## 现象

嵌套交互元素。

## 证据

- src/screens/SongSelect.svelte:5036：集合面板 `<div class="ss-set" role="button" tabindex="0">`；:5090-5112：其内 `<svelte:element this={spreadOn ? 'button' : 'span'} class="ss-spread">`，已展开且未限定到该集合时渲染成真 `<button>`。
- 46a 的无障碍用例没有覆盖这一嵌套（按 43v 记录无 axe 检查）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：展开态下 role=button 面板里有 button。没有跑 axe。
