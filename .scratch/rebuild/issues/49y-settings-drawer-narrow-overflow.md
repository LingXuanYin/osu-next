# 49y：设置抽屉在窄 / 大视口下不随缩放链、多处溢出或被裁

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：（46c）设置抽屉内部字号 / 控件 / 间距仍 rem/px，大视口与官方整块按 s1 缩放不等比，360×640 下皮肤导入与下拉越出内容列（32d 范围）；（09b）…设置抽屉无 @media，390 px 宽整张溢出（scrollWidth 404/390）；偏移向导说明窄屏孤字（text-wrap: balance）。（17e）设置抽屉 480 px 宽时右侧开关被裁出视口（原有行同样）；（32f）…640 宽下设置页滚动速度行数值在抽屉右缘被裁；（46c 门禁修发现）…设置抽屉恢复默认钮 28 px 固定 px，未进缩放链（32d 范围）。；收尾批量开票 2026-11-13，leader roster

## 现象

同一抽屉：内部 rem/px 未进 s1；360×640 皮肤导入与下拉越出；390 px scrollWidth 404；480 px 开关被裁；640 宽滚动速度数值被裁；恢复默认钮 28 px 固定。

## 证据

- src/App.svelte:1660-1668（.settings-overlay：position: fixed，width: var(--settings-drawer-width)，无 max-width）；src/app.css:1335-1337（宽度 = 570 · s1，固定值）
- src/settings/*.svelte、src/App.svelte、src/app.css 里没有 @media / @container 规则（git grep 为空）
- src/settings/SettingsScreen.svelte 内仍有 77 处 rem / px 字面量（git grep -c）；src/settings/RevertToDefaultButton.svelte:274-275（left: -28px; width: 28px）

## 核实（2026-11-13，集成分支当前提交）

仍存在（代码层）：抽屉宽度固定为 570 · s1 且没有窄视口规则，内部仍是 rem / px。各视口下的溢出数值（404/390 等）是报告方实测，本次没有开浏览器重测。
