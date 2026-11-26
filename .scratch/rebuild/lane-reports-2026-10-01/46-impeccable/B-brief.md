# 46：Impeccable critique 的 Assessment B（检测器 + 渲染态证据）brief

你是 Assessment B，档位 sonnet high。槽位 `46-b`，端口 **42253**，CDP 端口 **9333**（只绑 127.0.0.1）。你和 Assessment A（设计评审）是**互相隔离**的两个评审：你**不读** `.tmp/46-a*` 下的任何东西，也不读 `46-impeccable/` 下 A 的产物；你的输出是确定性的扫描结果与核实，不做设计品味判断。

分两段：
- **第一段不开浏览器**：读规定与 CLI 帮助、写好扫描脚本（干跑语法检查）。做完回报「已就绪」，结束这一轮。
- **第二段开浏览器**：只在 leader 用消息放行之后开跑。放行窗口约 30 分钟，窗口内你和 A 可能同时在跑，但不会有跑 e2e 的道。

## 先读

1. `PRODUCT.md`（仓库根）与 `CLAUDE.md` 的「项目定位」「素材版权边界」。
2. Impeccable 的 critique 规定：`~/.claude/plugins/cache/impeccable/impeccable/4.6.0/skills/impeccable/reference/critique.md` 的「Assessment B: Detector + Browser Evidence」；audit 规定 `reference/audit.md` 的「Implementation Integrity」。
3. CLI：`"~/.claude/plugins/cache/impeccable/impeccable/4.6.0/skills/impeccable/scripts/impeccable" detect --help`。
4. 已知事实（leader 2026-10-19 探测，证据在 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/`）：对 `.svelte` 源码静态扫描只覆盖规则子集（故意写坏的文件只报出 `overused-font`）。所以本次**以渲染态扫描为主**。

## 要做的

1. **渲染态扫描**：起 `shot.mjs` 的静态服务（它会构建并起 preview），你的脚本用 Playwright 的 `chromium.launch` 自己起浏览器，带 `--remote-debugging-port=9333 --remote-debugging-address=127.0.0.1`。逐屏导航到位后，在脚本里调用 `impeccable detect --cdp 9333 --target <能唯一认出这一页的 URL 片段或标题> --json`，每屏每视口一份 JSON。
   - 屏幕：主菜单初始态与展开态、选歌页、过渡屏、游玩屏（osu! 与 taiko 各一）、暂停菜单、结算页、设置面板。进屏方法照既有 spec（`tests/helpers/navigation.ts`、`tests/helpers/menu05b.ts`、`tests/05b-*`、`tests/43*`、`tests/gameplay-pause-fail.spec.ts`、结算相关 spec）。
   - 视口：1280×720 与 1920×1080。窗口要在屏幕上（隐藏的窗口读不到像素对比度）。
   - 若 `--cdp` 不可用或失败，退到 critique.md 的覆盖层流程（`live-server --background` + 注入 `detect.js` + 读 `impeccable` 控制台消息，结束用 `live-server stop --keep-inject`），并如实写明为什么退。**不要**让它往项目的入口文件写注入（不跑 `live-inject`）。
2. **静态扫描**（补充）：对 `git ls-files '*.svelte'` 的全部文件逐个点名跑一次 `detect --json`，记总数与命中。
3. **逐条核实**：每条渲染态发现回到源码定位 `file:line`，判真阳性 / 误报（误报写清为什么，例如画布内容、照官方的做法）；**照官方的做法被报出来的，点名官方 `file:line`**（`git -C ../ppy-osu-ref/osu show pinned-b11b274d:<path>`，只读）。

## 跑法

- 每条 Bash 命令开头都带：`mkdir -p '.tmp/46-b/tmp' && export TEMP='<repo>/.tmp/46-b/tmp' TMP='<repo>/.tmp/46-b/tmp' TMPDIR='<repo>/.tmp/46-b/tmp' npm_config_cache='<repo>/.tmp/46-b/tmp/npm-cache'`；你的脚本 spawn `impeccable` 子进程时把同样的环境变量传下去。
- 扫描（只在第二段）：`node tools/local/shot.mjs 46-b 42253 .tmp/46-b/<脚本>.tmp.mjs --gpu --from <放行消息给的副本>`。JSON 写进 `.tmp/46-b/detect/`。
- 不跑 `npx playwright test`，不占 4173，不用 `force: true`，同一时刻只起一个浏览器；脚本结束前关掉自己起的浏览器，确认 9333 不再监听。
- 不跑 Impeccable 的 telemetry、install、update。一次性文件只放 `.tmp/46-b*`；收尾只按名删你自己建的东西，**绝不 `rm -rf .tmp`**；不往工区外写任何东西。

## 交付

返回文本，不写 .md 文件。第一段：脚本路径、CDP 方案、每屏的进屏方法，最后一行「已就绪」。第二段：每屏每视口的命中数与规则名、逐条核实表（真阳性 / 误报 + 理由 + `file:line` + 官方依据）、静态扫描的总数、跳过或失败的步骤与原因；最后写「浏览器已交还」，确认你起的进程都已退出、42253 与 9333 不再监听。

**不许**：git 写操作；改任何仓库文件；读 A 的产物；做设计品味判断（那是 A 的事）。
