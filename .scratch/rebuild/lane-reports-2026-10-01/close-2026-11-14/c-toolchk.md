# 210 报告：npm run check 接入 tools/local 单测；shot.mjs 拿锁后探测一次

分支 `impl/c-toolchk`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `e0962550`（开工时工作树 HEAD 是它的祖先、工作树干净，按 leader 指示 `reset --hard` 到集成分支）。

## 结论

- check 接线：`npm run check` 末尾新增 `npm run test:tools`（`node --test tools/local/gpu-adapter.test.mjs`）。人为改坏 `gpu-adapter.mjs` 的 LUID 解析后 check 退出 1，恢复后退出 0（恢复后的全量 check 里，`test:unit` 9803/9803，`test:tools` 9/9）。
- shot.mjs：与 e2e.mjs 同做法，拿到浏览器锁之后在父进程探测一次独显 LUID，经 `OW_GPU_ADAPTER_LUID` 交给截图脚本，截图脚本不再在子进程里探测。改前改后的截图日志见下，改后 PNG 渲染器为 RTX 4060 独显。
- 验收项 2「日志里只探测一次」改前就成立（单个截图脚本只探测一次），所以它本身区分不了改前改后。能区分的观测是子进程收到的 `OW_GPU_ADAPTER_LUID`：改前 unset，改后是父进程探到的 LUID。

## 核对（brief 与代码对照）

1. `tools/**` 下已跟踪的 `*.test.mjs` / `*.test.mts` 只有 `tools/local/gpu-adapter.test.mjs`（`git ls-files 'tools/*'`），它是纯 node 桩测试，不起浏览器，接入。
2. `tools/local/gpu-adapter.mjs` 未改动（人为缺陷期间的临时改动已恢复，`git diff` 为空）。

## 先红 / 改后（shot.mjs）

同一台机器、同一个一次性探针脚本（`.tmp/c-toolchk-shot/probe-once.tmp.mjs`，不入库：它只读渲染器名并截一张图）。

- 先红（改前，`c-toolchk/210-shot-red.txt`）：`[gpu-adapter] 探测到独显 VENDOR=0x10de LUID=0,78502` 出现在截图脚本进程里（child）；截图脚本里 `OW_GPU_ADAPTER_LUID=unset`；退出码 0。
- 改后（`c-toolchk/210-shot-green.txt`，缓存已删后重新探测）：拿锁后父进程探测一次，打出 `[gpu-adapter] 本次用独显 LUID=0,78502（本次探测，已写缓存）`；截图脚本里 `OW_GPU_ADAPTER_LUID="0,78502"`，脚本内不再探测；启动参数 `--use-adapter-luid=0,78502`；渲染器 `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028E0) Direct3D11 vs_5_0 ps_5_0, D3D11)`；退出码 0。

## check 接线：人为缺陷

- 人为缺陷：`tools/local/gpu-adapter.mjs` 的 `LUID_RE` 由 `/^-?\d+,\d+$/` 改成 `/^-?\d+;\d+$/`。
- `npm run check` 退出 1（`c-toolchk/210-check-mutated-tail20.txt`）。`test:unit` 9803/9803 通过，失败出在 `test:tools`：gpu-adapter 测试 9 条里 5 条 ✖（`c-toolchk/210-test-tools-mutated.txt`）：
  - 子进程打出 LUID 后被超时结束：仍采用独显 LUID，并写缓存
  - 子进程打出 LUID 后以非零码退出：仍采用独显 LUID，并写缓存
  - 子进程打出 LUID 并正常退出：采用，并写缓存
  - 缓存里已有本次开机的 LUID：直接用，不再探测
  - 父进程已交接结果（HANDOFF_ENV）：直接用，不探测、不写缓存；空串就是没有独显
- 恢复后：gpu-adapter 测试 9/9（`c-toolchk/210-test-tools-baseline.txt`）；`npm run check` 退出 0（`c-toolchk/210-check-green-tail20.txt`）。

## 受影响面

- 本票没有 spec 改动，没有跑浏览器测试；`check` 与 `test:tools` 已在上面跑过。
- 无 `.svelte` / CSS / 用户可见的改动：impeccable detect 与截图三轮不适用。

## 旁支（范围外，交 leader 定）

1. `tools/local/gpu-adapter.test.mjs:43-46` 用例 1 用 5 s 超时测「子进程写出 LUID 后被超时结束」。check 现在每次都跑它，负载下 Node 子进程启动若超过 5 s，可能假红。本次未出现。若出现，改成等 stdout 里出现 LUID 再结束子进程，不靠超时时长。
2. 验收项 2 的措辞「日志里只探测一次」区分不了改前改后（见结论）。建议以后改写成「子进程收到 `OW_GPU_ADAPTER_LUID`，且子进程日志里没有 `[gpu-adapter] 探测`」。票面未改，按规则留给 leader。

## 证据（`c-toolchk/`）

- `210-shot-red.txt`、`210-shot-green.txt`：shot.mjs 改前、改后各一次的日志摘录（只保留 `attempt`、`[local]`、`[gpu-adapter]`、`[probe-once]`、`rc=`、`DONE` 行；构建的 vite 输出未摘录）。
- `210-test-tools-baseline.txt`、`210-test-tools-mutated.txt`：`node --test tools/local/gpu-adapter.test.mjs` 的完整输出，恢复前后各一份。
- `210-check-mutated-tail20.txt`、`210-check-green-tail20.txt`：`npm run check` 末尾 20 行，分别在人为缺陷下（exit=1）与恢复后（exit=0）。
