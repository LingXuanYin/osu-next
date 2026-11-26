# c-gpuprobe（209）报告

> 实现方按其规则不写报告类 .md，本文由 leader 依实现方返回结果整理；证据在同名目录 `c-gpuprobe/`。

- 分支 `impl/c-gpuprobe`，末次提交 `051737c4`（基于 `2f85b70a`），并入 `1b875b41`，并入后 check 9803/9803。

## 原因

`status: null` 实为 `signal=SIGTERM error=ETIMEDOUT`（spawnSync 90 s 超时）。LUID 只在 `discover()` 返回后才写 stdout，关浏览器拖长时整份丢失。16 个忙等进程下 `browser.close()` 74.4 s，空闲时偶发 17 s。

另一处（不在 brief 内，核对时发现）：`chrome://gpu` 先出占位行 `VENDOR=0x0000 LUID={0,0}`，旧代码只等 `LUID={`，空闲 19 次里 1 次把占位行读成「无独显」、退到核显且不写缓存。

## 修法

- 探测子进程一找到独显就把 LUID 写到 stdout；关浏览器限 5 s，之后交给退出时的 Playwright 清理。父进程只要 stdout 里有 LUID 就采用，不看退出状态。缓存格式不变，空结果仍不缓存（D279）。
- 等独显行至多 15 s，不再被占位行误判。
- `e2e.mjs` 拿到浏览器锁后探测一次，打一行横幅（未用独显时 `!!!` 警告），经 `OW_GPU_ADAPTER_LUID` 传给 playwright 子进程。
- `tests/137-filter-debounce.spec.ts:169` 标题与 `toBe(0)` 一致。

## 先红与读数

- `tools/local/gpu-adapter.test.mjs`「子进程打出 LUID 后被超时结束：仍采用独显 LUID，并写缓存」：改前红（`actual: []`），改后绿，全文件 9/9。非零退出、传递变量、横幅三条与修复同时加入，未单独跑红。占位行竞态没有红用例：真浏览器采样改前 1/19 失败、改后 0/12，样本不足以证明消除。
- 改前 16 忙等：3 次里 2 次 ETIMEDOUT，第 3 次关浏览器 74 s。改后负载 6/6、空闲 6/6 用到独显（每次探测 7–21 s）。
- 本机验收：清缓存后 `node tools/local/e2e.mjs c-gpuprobe 42950 --gpu tests/137-filter-debounce.spec.ts` 首行 `本次用独显 LUID=0,78502（本次探测，已写缓存）`，6 passed。

## 范围外（leader 已开票）

1. `tools/local/gpu-adapter.test.mjs` 不在 `npm run check` 里（只跑 `src/**/*.test.mts`）→ 210。
2. 构建日志有 Svelte `state_referenced_locally` 警告：`src/screens/SongSelect.svelte:743`（五列）、`src/shell/ToolbarClock.svelte:62`，基线就有 → 211。
3. `tools/local/shot.mjs` 不用传递变量，每个截图脚本各自探测（首次成功后有缓存）→ 210。
