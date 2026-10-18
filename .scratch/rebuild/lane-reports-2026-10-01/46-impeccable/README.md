静态检测器探测（2026-10-19 leader）

- detector-probe.svelte.txt：故意写坏的组件（缺 alt、div 挂 onclick、h1 跳到 h4、硬编码色、Inter 字体、transition: all）。改名 .txt 是为了不被当成组件扫进类型检查。
- detector-probe-output.json：对它跑 `impeccable detect --json` 的原样输出，退出码 2，只有 overused-font 一条。
- detect-static-29-svelte.json：对 `git ls-files *.svelte` 的 29 个文件逐个点名跑同一命令的原样输出，退出码 0，空数组。

结论：.svelte 走正则模式，静态规则覆盖面窄；零命中不能当基线。见 issues/46-uiux-impeccable-audit.md。

三份评估（2026-10-19，各由一个隔离的子 agent 写成，leader 存档）

- audit-report.md：代码级技术审计（`/impeccable audit` 的五维度），10/20，P1 四条。只读，不开浏览器。
- A-seg1-report.md：设计评审 A 段第一段。只读源码与官方对照、写截图脚本并离屏自检；评分在第二段看图后出。
- B-seg2-report.md：渲染态扫描 B 段。本机检测器不支持 `--cdp`，改用 live-server 注入 detect.js；11 屏 × 2 视口，73 条命中，逐条分了真阳性与误报。原始 JSON 与 44 张现场截图留在 `.tmp/46-b/`、`.tmp/46-b-shots/`，没有入库。
- 分拣与落点见 issues/46-uiux-impeccable-audit.md「三份评估与分拣」。
- B-raw/：B 段的原始输出（46 票验收第 1 条）。`detect/` 是 11 屏 × 2 视口的渲染态结果（`window.impeccableDetectAsync()` 的原样输出，按元素分组）、`index.json` 是每屏汇总、`static-svelte.json` 是 29 个 `.svelte` 的静态扫描；`detect-cdp-failed/` 留了 `--cdp` 跑不通的现场（`Warning: cannot access 9333`）；`agg.json` 是按元素展开后的汇总；两个脚本改名 `.mjs.txt` 存档，`run2.log.txt` 是第二次跑的日志。
