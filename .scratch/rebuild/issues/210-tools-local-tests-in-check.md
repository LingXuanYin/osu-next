# 210：tools/local 的单测不在 npm run check 里；shot.mjs 不复用本次探测结果

**Status:** done

**类别**：enhancement（门禁 / 测试工具） · **区域**：package.json check 链、tools/local
**来源**：209（c-gpuprobe，2026-11-18）的范围外发现，见 `close-2026-11-14/c-gpuprobe.md`。

## 现象

`npm run check` 只跑 `src/**/*.test.mts`（`package.json`），`tools/local/gpu-adapter.test.mjs` 等工具自己的单测不在门禁里，改坏了没人知道。`tools/local/shot.mjs` 不走 209 新加的 `OW_GPU_ADAPTER_LUID` 传递，每个截图脚本各自探测一次。

## Agent Brief

**Category:** enhancement
**Summary:** 列出 `tools/**` 下所有 `*.test.mjs` / `*.test.mts`，把能在 node 下无浏览器跑的接进 check 链（新增一个 `test:tools` 脚本并入 `check`）；需要浏览器或真 GPU 的写明不接的理由。`shot.mjs` 照 `e2e.mjs` 的做法拿锁后探测一次并传给子进程。
**Acceptance criteria:**
- [ ] 人为改坏 `gpu-adapter.mjs` 的 LUID 解析，`npm run check` 退出非 0；恢复后退出 0。
- [ ] `node tools/local/shot.mjs` 跑一次，日志里只探测一次。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `486c45ca`。c-toolchk 做完，并入 486c45ca（树与实现方 check 相同）。gpu-adapter.test.mjs 进 check（test:tools），改坏解析时 check 红；shot.mjs 复用探测结果。第 2 条验收原文在改前也成立、区分不了前后，实际判据改为「子进程收到 OW_GPU_ADAPTER_LUID 且无自行探测行」。报告 close-2026-11-14/c-toolchk.md。
