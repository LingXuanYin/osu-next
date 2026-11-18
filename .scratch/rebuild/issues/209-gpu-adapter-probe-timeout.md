# 209：本机独显探测在子进程关浏览器超时时丢掉已探到的 LUID，首轮用例落到核显

**Status:** done

**类别**：bug（测试工具） · **区域**：tools/local
**来源**：207（c-burst，2026-11-18）的范围外发现，见 `close-2026-11-14/c-burst.md` 与 `c-burst/207/load10.txt` 第 212、217 行。

## 现象

`tools/local/gpu-adapter.mjs:90-99`：探测子进程的 stderr 已打出独显 LUID（`:55`），但 `spawnSync` 的 `status` 为 null（推断是 `browser.close()`（`:63-65`）超过 `timeout: 90_000` 被杀），父进程按失败处理、返回空参数、不写缓存。后果：本机 `--gpu` 运行的第一轮用例走默认适配器（核显），后面的才走独显；读数里混了两种适配器而没有醒目的标记。

另：`tests/137-filter-debounce.spec.ts:169` 的用例标题「只有一次列表变化…」与断言 `toBe(0)` 不一致，标题是旧的。

## Agent Brief

**Category:** bug
**Summary:** 先确认 `status: null` 的原因（`r.signal`、`r.error`，子进程各步耗时）。按原因修：LUID 一探到就写到 stdout 并刷新，父进程只要 stdout 里有合法 LUID 就采用并写缓存（子进程被杀不影响结论）；关浏览器给自己的短超时，不拖住整个探测。探测确实失败时，`e2e.mjs` 在运行开头打出醒目的一行说明本次走默认适配器。顺手把 137:169 的标题改成与断言一致。
**Acceptance criteria:**
- [ ] 单测或可复现脚本：模拟子进程打出 LUID 后被杀，父进程仍返回独显参数并写缓存；改前失败。
- [ ] 本机清掉缓存后跑一次 `node tools/local/e2e.mjs <槽位> <端口> --gpu tests/137-filter-debounce.spec.ts`，开头一行显示用的是独显；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `1b875b41`。c-gpuprobe 做完，并入 1b875b41（并入后 check 9803/9803）。超时被杀时仍采用已探到的 LUID、关浏览器限 5 s；另修 chrome://gpu 占位行误判；e2e.mjs 打适配器横幅。先红 gpu-adapter.test.mjs。137:169 标题已改。工具单测不在 check、shot.mjs 不复用探测 → 210；Svelte state_referenced_locally 警告 → 211。报告 close-2026-11-14/c-gpuprobe.md（leader 依返回整理）。
