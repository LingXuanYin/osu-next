# 49c：应用带 DA 的预设时定制区自动展开；预设列不占错峰序号

**Status:** needs-triage

**类别建议**：bug · **区域**：mods
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （22j）应用带 DA 的预设时 22i 定制区自动展开（官方 Select 不走这路径，ModSelectOverlay.cs:380-405）；预设列不占错峰序号（ModSelectOverlay.cs:497-507）；…

## 现象

(a) 应用带 DA 的预设时，22i 定制区自动展开；官方预设走 Select，不经这条路径（ModSelectOverlay.cs:380-405）。(b) 预设列不占错峰入场序号（ModSelectOverlay.cs:497-507）。

## 证据

- `src/screens/ModCustomisationPanel.svelte:92-106`：`selected` 一变，`addedModsRequiringConfiguration(previousSelected, now)` 命中就 `onExpandedChange(true)`，对预设带入的 DA 同样生效。
- `src/screens/modOverlayMotion.ts:18`、`:39`：错峰序号只给 mod 类型列（`rank * columnStaggerMs`）；`src/screens/SongSelect.svelte:3481-3482` 注释写明预设列与第一个类型列都不错开。
- 官方：pinned-b11b274d 的 `osu.Game/Overlays/Mods/ModSelectOverlay.cs:380-405`、`:497-507`（报告人给出的行号，本次未重新对照）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：两处代码都与报告描述一致。
