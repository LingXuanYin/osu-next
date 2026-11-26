# 02c 关票报告（2026-10-13）

leader 审 diff、在同一环境抽查关键结论、登记票外发现。环境全部是本机 D3D11 + RTX 4060（`node tools/local/e2e.mjs <槽位> <端口> --gpu`），`workers: 1`。证据文本在 [`02c-evidence/`](02c-evidence/)（`leader-*` 开头的是 leader 抽查）。负载注入工具与诊断 JSON 留在 `.tmp/02c-harness/`、`.tmp/02c-diag-43c-real/`、`.tmp/02c-diag-hunt/`，38c 要用。

## 负载怎么注入

一次性副本 spec（原 spec 全文 + 追加 `beforeEach`，按环境变量 `OW_02C_LOAD` 施加负载），入库的 spec 一个字节不加注入代码。注入项：

- `cpu:N`：CDP `Emulation.setCPUThrottlingRate`。
- `jank:间隔/停顿`：页内周期性忙等，±50% 抖动（24f 的手法）。
- `wheel:N`：捕获阶段滚轮监听里忙等 N ms。
- `import-slow:N`：把 `.osz` 的 `File.arrayBuffer()`（导入链第一步异步）推后 N ms，只拖慢应用自己的导入，不拖慢 Playwright 与游玩。

`import-delay`（重发 change 事件）是**坏注入**：输入框卸载后事件丢失，DT 根本没进库。那组数据作废，没有采用。

## 1. `05b-main-menu-overlay-gating.spec.ts`「修复轮 10 item 1」（HEAD `:904`）

- **机制（证实）**：`page.mouse.wheel` 不等滚动落地（Playwright 文档原话）。页内计时 8/8 一致：测试在滚轮事件后 5.2–6.9 ms 读 `scrollTop`，读到 0；scroll 事件与 `scrollTop=216` 在 31.2–32.0 ms 才到（`diag-wheel-8.txt`）。
- **本机是确定性红，不是负载敏感**：10-07 云端基线「空闲两遍绿」是那台机器的帧节奏赢了。
- **修法**：`expect.poll` 等 `scrollTop` 离开 0，断言与文案不变。

| 条件（各 10 次串行） | 旧 | 新 |
| --- | --- | --- |
| 空闲 | 10/10 红 | 10/10 绿 |
| `wheel:600` | 10/10 红 | 10/10 绿 |
| `cpu:4` | 8/10 红 | 10/10 绿 |
| `cpu:4` + `jank:300/150` | 8/10 红 | 10/10 绿 |
| `cpu:10` / `cpu:6` + `jank:400/200` | 未跑 | 各 10/10 绿 |

- poll 没有削弱断言：在 `.tmp` 变异副本里去掉 `Toolbar.svelte` `handleWheelCapture` 的锚点内放行（队列被锁死），新用例 5/5 红。
- **leader 抽查**：旧写法空闲 3/3 红，`scrollTop` 读到 0（`leader-spot-05b-old.txt`）。

## 2. `mods-score-multiplier-e2e.spec.ts`（HEAD `:135`，现 `:146`）

- **机制（证实）**：旧代码等 `.first()` 取到的第一行可见，而库里已有的 nomod 行早就可见。空闲时 DT 行在 `setInputFiles` 后 166–186 ms 才出现，这段时间里旧的等待是空等，余量只有约 0.5 s。
- 导入完成后 DT 行排第一，但**不会被自动选中**（库里已有选中项时保持原选中）。所以票面写的「出现并被选中」与产品不符。
- **修法**：按文件名等新导入的那一行出现（`beatmap-row` 按 `hasText` 过滤），再选中那一行开始。两轮都不再用 `.first()`。
- 旧写法在 `import-slow:1500` 下 10/10 红，300 / 500 / 800 各 5/5 红。终态都是 nomod 排行榜两条（1,230,000 与 1,000,000）、DT 未游玩，和 10-07 基线快照同一签名。
- 新写法 40/40 绿：空闲、`import-slow:1500`、`import-slow:4000`、`cpu:2` 各 10/10。
- **leader 抽查**：旧写法 `import-slow:1500` 3/3 红（排行榜期望 1 条实得 2 条），新写法 3/3 绿（`leader-spot-mods-*.txt`）。
- 主证明用定点注入而不用通用负载：`cpu:2` 下旧写法 10/10 绿，通用轻负载对这条机制没有牙齿。

## 3. `43c-layout-seams.spec.ts:129`（现 `:130`）：产品缺陷，spec 没改

失败请求是 `blob:` URL 的 `media` 取流，`net::ERR_FILE_NOT_FOUND`。来源是点唱机在 `<audio>` 取流之前撤销 URL。复现、独立复现、A/B 的数字与代码位置写在 [38c 票面](../issues/38c-jukebox-blob-revoke.md)（DEBTS D88），这里不重复。产品修好之前，这一条达不到「≥10 次零红」。

## 票外发现（都已登记）

| 发现 | 去向 |
| --- | --- |
| `05b:589`（右键关浮层并吞原生菜单）在 Windows 上确定性红：`contextmenu` 排在 `pointerup` 之后，浮层已关、监听已拆（`diag-ctxmenu.txt`） | D89 → [38d](../issues/38d-toolbar-rightclick-windows.md) |
| 完美局靠页内 rAF 轮询派发点击，重负载下漏判定窗（`cpu:4` + `jank:300/150` 新写法 7/10 红，红在分数等式；`mods-new-cpu4jank-detail.txt`） | D90，转永久裁定（理由与重开条件见 DEBTS） |
| `collectPageErrors` 不带来源 URL | D91 → 02d |

## 验证范围

- 实现方：三份 spec 整份空闲各跑一遍——05b 30 过 1 红（`:589`，即 D89），mods 1 过，43c 3 过；`npm run check` 退出 0（单测 2110/2110）；另用临时 tsconfig 对三份 spec 跑 `tsc`，0 错。
- leader：上面两处抽查。全量门禁另跑（2026-10-13 本机基线）。
- **没验证的**：云端基线是不是同一机制（mods 与 43c 只能说签名一致；05b 在本机是确定性红，云端行为无法复现）；38c 修法下的播放是否正常。
