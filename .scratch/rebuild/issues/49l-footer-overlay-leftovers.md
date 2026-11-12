# 49l：43u 页脚浮层余项：页脚发光色相待核，浮层关闭后节点留 DOM 约 500 ms

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：43u：页脚发光换色相 vs 官方固定强调色待核；浮层关闭后节点留 DOM 约 500 ms；收尾批量开票 2026-11-13，leader roster

## 现象

(a) 浮层开着时页脚发光色换成浮层色相，官方是否固定强调色待核；(b) 浮层关闭后节点留在 DOM 约 500 ms。

## 证据

- src/screens/SongSelect.svelte:6147-6163：`.ss-footer.is-overlay-hue` 把 `--ss-footer-glow-colour` 换成 `hsl(140 70% 62%)`；:6234-6240 发光层取该变量。
- src/screens/SongSelect.svelte:3460：`PANEL_EXIT_MS` 中 mods 取 `MOD_OVERLAY_MOTION.exitMs`、options 为 500；:4470 注释：`footerPanel` 关闭不立即卸载，`exiting` 撑出场动效（inert）。
- 官方对应：ScreenFooterButton.cs:243-257（发光层颜色，43u 注释所引）。

## 核实（2026-11-13，集成分支当前提交）

present。两处现状都在；(a) 与官方是否一致仍待核，(b) 是出场动效所致的挂载时长。
