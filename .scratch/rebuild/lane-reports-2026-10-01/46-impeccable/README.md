静态检测器探测（2026-10-19 leader）

- detector-probe.svelte.txt：故意写坏的组件（缺 alt、div 挂 onclick、h1 跳到 h4、硬编码色、Inter 字体、transition: all）。改名 .txt 是为了不被当成组件扫进类型检查。
- detector-probe-output.json：对它跑 `impeccable detect --json` 的原样输出，退出码 2，只有 overused-font 一条。
- detect-static-29-svelte.json：对 `git ls-files *.svelte` 的 29 个文件逐个点名跑同一命令的原样输出，退出码 0，空数组。

结论：.svelte 走正则模式，静态规则覆盖面窄；零命中不能当基线。见 issues/46-uiux-impeccable-audit.md。
