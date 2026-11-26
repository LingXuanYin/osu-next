# c-cvhelp（221）报告

**状态**：交付。代码完成；`npm run check` exit 0；远端先红、改后、回归都已跑完（远端 RTX 4090 D）。受影响的 7 个 spec（25 个用例）远端全绿。回归清单里有 1 个用例红（47u:118），它不引用本票改动，在基线 `d45ddb3d` 上同样红（同一条断言），是集成上已存在的回归，需要 leader 另开票定位（见范围外 1）。

- 分支 `impl/c-cvhelp`。最初基于集成分支 `d45ddb3d`；交付前已并入集成分支最新 `cd25e6df`（c-tex141 的 220，合并提交 `9b3a07fa`，无冲突，该段改的是 `src/engine/deferredDisposal.ts` 与 `tests/141-pixi-app-reuse.spec.ts`，与本票文件不相交）。
- 提交：实现 `6ca10d71`（只改 `tests/helpers/catch19f-page.ts`、`tests/helpers/visibility22h4.ts`，+18 −12）；报告与证据 `90654617`、`<pruned>`；远端结果 `<pruned>`；并入 `9b3a07fa`；之后的提交只改 `.scratch` 下的报告与证据，代码与 `9b3a07fa` 相同。
- 临时分支（不入交付，供复核，可删）：`tmp/c-cvhelp-inject-red`（`f5222c83`，基线 helper + 注入用例）、`tmp/c-cvhelp-inject-green`（`8fbfede7`，= `6ca10d71` + 注入用例文件）。
- 证据目录 `c-cvhelp/`，每次远端投递的命令与结果见 `remote-commands.txt`。`.log` 全部改名为 `.txt`（`.gitignore` 忽略 `*.log`）。

## 票 221：两处全页 canvas 回退

**核对**（`c-cvhelp/verify-notes.txt`）
- `catch19f-page.ts:197`（基线 `readbackPoints` 在 :192）与 `visibility22h4.ts:301`（基线 `readGlPixels` 在 :296）的 `?? document.querySelector('canvas')` 回退：成立。
- `GAMEPLAY_CANVAS`（`tests/helpers/gameplayCanvas.ts:8`）与被去掉的第一支选择器逐字相同。
- 引用数：`catch19f-page'` 被 38 个文件 import，与票面一致；`visibility22h4'` 被 16 个文件 import，票面写 18，差 2，未追到来源，不影响判据。

**做法**：两处改用 `GAMEPLAY_CANVAS`，去掉全页回退。游玩画布不在时 `reject(new Error('找不到游玩画布（…）；不回退到页上别的 canvas'))`。画布在时，取上下文顺序、rect、readPixels 坐标与比较逻辑都不变。有画布但没有 WebGL 上下文时仍 resolve null，与原来一致。只改这两个 helper，spec 未动。

**先红**（注入用例 `tests/221-injected-absent.spec.ts`，只在 `tmp/c-cvhelp-inject-*`）
- 注入：删掉游玩画布，页上另挂一张 WebGL canvas 并清成红色。用例直接调用两个 helper，不经存量 spec。
- 旧代码下 `readGlPixels` 与 `shoot` 都 resolve 而不是 reject（`Received promise resolved instead of rejected`），即静默读了别的 canvas。`shoot` 的记录是 `consistent: true`、`retries: 0`：截图与读回一致，它自己的一致性校验抓不到这件事。
- 远端（`f5222c83`，槽位 3）：1 failed，rc=1，与本机一致（`red-remote-1.txt`）。
- 本机（`red-local.txt`，未加 `--gpu`）：1 failed，rc=1。

**改后**
- 远端（`8fbfede7`，槽位 3）：1 passed（`reg-remote-1.txt`）。
- 本机（`green-local.txt`，`--gpu`，探到独显 LUID 0,78502）：1 passed，rc=0。两个 helper 都 reject，消息含「找不到游玩画布」。

**check**：`npm run check`，在 `impl/c-cvhelp` @ `6ca10d71` 上 exit 0。unit 9813/9813，tools 9/9，svelte-check 与 tsc 无报错。末尾 20 行见 `check-tail.txt`。

**impeccable**：不适用。本票只改 `tests/helpers/*.ts`，没有 `.svelte`、CSS、界面改动。

## 远端回归

环境：远端槽位 3，NVIDIA GeForce RTX 4090 D（ANGLE GL-ES，驱动 580.76.05），Playwright 1.61.1，`red-remote-env.txt` / `reg-remote-env.txt` 有原始记录。被测提交 `8fbfede7` = `6ca10d71` + 注入用例文件（只多这一个 spec）。

受影响的 7 个 spec（直接 import 了改动的 helper，见 `affected-7.txt`）：

| spec | 引用 | 用例 | 结果 |
| --- | --- | --- | --- |
| 19f-argon-catcher | shoot | 4 | 4 ✓ |
| 19f-argon-pixels | shoot | 2 | 2 ✓ |
| 19f-hit-state | shoot | 4 | 4 ✓ |
| 19f-hyper-tint | shoot | 2 | 2 ✓ |
| 19f-outer-transform-pixels | shoot | 1 | 1 ✓ |
| 19h-catch-playfield-anchor | shoot | 7 | 7 ✓ |
| 22h4-mania-cover | readGlPixels | 5 | 5 ✓ |

受影响的 7 个 spec 共 25 个用例，全部 ✓。

另外 4 个 spec 曾被误列进回归清单（按文本 `shoot(` 匹配，实际不引用改动）：17f（自有本地 shoot，用例 6 ✓）、19e（自有本地 shoot 与 readbackPoints，用例 6 ✓）、49v（`shoot` 只出现在注释里，1 ✓）、47u（自有本地 shoot，2 ✓ 1 ✘，见下）。它们照常跑了，结果如上。

回归清单整体：42 个用例，41 ✓，1 ✘（47u-replay-overlay-layout.spec.ts:118）。

**47u:118 不是本票引起的**：
- 失败的断言是 `getByTestId('watch-controls')` 的 `data-expanded` 期望 `"true"`，实际 `"false"`（移到右缘后超时）。它与本票改动的代码没有调用关系：47u 用的是自己的 `shoot`，不调用 `readbackPoints` 或 `readGlPixels`。
- 基线 `d45ddb3d` 跑 47u（`base47u-1.txt`）：同一用例、同一断言失败（1 failed，2 passed）。
- 复跑 `8fbfede7` ×2（`rep47u-1.txt`）：每轮都是 47u:118 红，另两个用例每轮都绿。
- `.scratch/rebuild/issues/47u-replay-overlay-layout.md:64`（2026-11-14 关票）记录「判据 2–4 在基线上已满足（三个视口几何用例全过）」，即 `7aedff42` 时为绿。所以这是 `7aedff42` 之后、`d45ddb3d` 之前进入集成的回归。二分可以定位（见范围外 1）。

## 并入集成分支后的复验（`9b3a07fa`）
- 集成分支从 `d45ddb3d` 前进到 `cd25e6df`（220）。并入无冲突。
- `npm run check` 在 `9b3a07fa` 上 exit 0：unit 9813/9813，tools 9/9，tsc 与 svelte-check 无报错。末尾 20 行见 `check-tail-merged.txt`。
- 受影响的 7 个 spec 在远端（`9b3a07fa`，槽位 3）：25 个用例全部通过，rc=0（`merged7-1.txt`，清单 `manifest-affected7.txt`）。

## 偏离与更正
- **清单更正**：原先写的「11 个 spec 是全部调用 shoot / readGlPixels 的文件」是错的，4 个是按文本误匹配。实际受影响的是 7 个（import 核实，多行检索，无 namespace、动态 import、再导出）。`regression-list.txt` 保留为实际远端跑过的 11 个作记录；`affected-7.txt` 是正确的名单。`verify-notes.txt` 已注明更正。
- **先红 / 改后**：先红本应远端跑。远端第一次投递因磁盘满失败，之后本机先跑了一次（先红未加 `--gpu`，改后误加了 `--gpu`，判据与渲染无关）。现在远端先红与改后都已跑完，结果一致。
- **空跑一次**：`rep47u` 的第一次投递（tag `c-cvhelp-rep47u`）因我的 shell 变量作用域错误（清单路径为空，items=0）空跑，结果不计入，已用绝对路径重投（tag `c-cvhelp-rep47u-2`）。
- 远端磁盘：15:08–15:23 读数 1–65 MB，leader 清理后可用 2.9 GB，投递时 19.9 GB。我没有删任何远端文件。

## 范围外发现
1. **47u:118 在集成 `d45ddb3d` 上红，需要 leader 开票定位**（我没有开票文件，也不改它）。证据：`base47u-1.txt`（基线红）、`rep47u-1.txt`（×2 复跑红）、`reg-remote-1.txt`（11 spec 回归中红）。历史：`.scratch/rebuild/issues/47u-replay-overlay-layout.md:64` 记为 `7aedff42` 时绿。建议二分 `7aedff42..d45ddb3d`，用 `tests/47u-replay-overlay-layout.spec.ts:118` 作判据。
2. **leader 裁定（本票不改，记账）**：`tests/19e-hit-lighting.spec.ts:295-322` 的本地 `readbackPoints` 已用 `GAMEPLAY_CANVAS`，缺席时 `resolve(null)` 静默，与 221 的报错语义不一致。
3. **leader 裁定（本票不改，记账）**：`tests/helpers/frameSync.ts:28-29` 的 `syncCanvasFrames`，同一选择器无回退，缺席时整段静默跳过（不读别的 canvas）。
- 已核、不同类，不记为问题：`tests/39f-legacy-spinner.spec.ts:505`、`tests/helpers/osu17c-fixtures.ts:182` 的 `stage.querySelector('canvas')` 限定在 `playfield-stage` 之内，缺席时抛错，不会读到别的 canvas。
- 票面「`visibility22h4'` 被 18 个文件引用」，我精确数到 16 个 import，差 2，未追到来源（不影响判据）。

（测试仪器，无官方参照实现依据项。）
