## 实现方 /tmp/43-baseline.log 的失效证据（leader 2026-10-05 13:0x 亲读）

失效 1：sync 出现两次（第 1 行由脚本自己、第 9 行由 <remote-runner>:28 内部），第二次覆盖回退后的 8 个文件
1:[sync 43] 730 files
9:[sync 43] 730 files

失效 2：OW_E2E_GPU=0，浏览器未安装，两条 1ms launch 失败
51:[run-e2e 43] running playwright on port 42064 (OW_E2E_GPU=0)...
61:    Error: browserType.launch: Executable doesn't exist at <remote-ci-root>/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell
83:    Error: browserType.launch: Executable doesn't exist at <remote-ci-root>/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell

对照：真断言失败长这样（实现方自己转述的 cloud-43 那次）
  Timeout 5000ms exceeded while waiting on the predicate / Expected: > 1400 / Received: 170
