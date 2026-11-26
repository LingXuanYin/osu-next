# 10c：发出去不等、又没有 `void` 前缀的 Promise 普查（追加票）

**Status:** done

**阻塞**：~~10b~~（✅ 2026-10-29 关票，`ignoreReportedStorageFailure` 在 `src/storage/kvStore.ts`）。实现时改到的界面文件（`SongSelect.svelte`、`App.svelte` 等）与持有它们的在制分支串行。
**性质**：功能（不许静默失败、不留未处理的拒绝）。**起因**：DEBTS **D356**（2026-10-29 leader 审 10b 修复轮 2d 时登记）。

## 现象

- 10b 修复轮 2d 只普查了带 `void` 前缀的「发出去不等」调用（36 处接上 `.catch(ignoreReportedStorageFailure)`，清单见 [10b-evidence/seg2d/void-calls.txt](../lane-reports-2026-10-01/10b-evidence/seg2d/void-calls.txt)）。返回 Promise、但调用处既不 `await`、不 `void`、也不接 `.then`/`.catch`、不 `return` 的写法没有查。
- 仓库没有 `no-floating-promises` 一类的检查（没有 eslint），`tsc` 与 `svelte-check` 都不报这一类。这样的调用遇到存储失败，就是 10b 修掉的那种未处理拒绝（页面 `pageerror`），别的来源的拒绝同理。

## 要建什么

1. **静态普查**：`src/**/*.ts`、`*.mts`（不含单测）用 TypeScript 编译器 API 找表达式语句里类型是 Promise（或 thenable）、且没有被 `await`、`void`、`.then`/`.catch`、`return`、赋值接住的调用；`.svelte` 先经 svelte-check 带的 svelte2tsx 转成 TSX 再查（行号映射回原文件）。列全，每处带 file:line。
2. **逐处判断**（同 10b 2d 的规则 R1）：调用链上有 kvStore、library、设置持久化的 await 的，接 `.catch(ignoreReportedStorageFailure)`；会因别的原因拒绝的，按情况接住，并留下看得见的错误路径（不静默）；不会拒绝的写明理由。
3. **把普查变成检查**：普查脚本放进 `tools/`，接进 `npm run check`，新增一处没接住的 Promise 就红；确有理由不接的，用就近的注释标记豁免，脚本读这个标记。

## 验收

1. 普查清单逐条带 file:line、判断与改动。
2. 检查脚本：对一个故意写的悬空 Promise 夹具报红（拔线），对 `void`、`await`、`.catch`、豁免标记各一条不报。
3. 改动处有代表性的端到端或单测：至少一处走到存储的调用，在存储被拒时不出 `pageerror`、出 10b 的卡片；拔线必须红。
4. 回归：`tests/10b-storage-failure.spec.ts` 与改到的界面文件对应的 spec；`npm run check` 退出 0。

## 第一阶段派发（2026-10-29，leader）

- 第一阶段不开浏览器、不改 `src/`：写检查脚本 `tools/check-floating-promises.mjs`（TypeScript 类型检查器查 `.ts`，`svelte/compiler` 取出 `.svelte` 的脚本再查，豁免注释 `// floating-ok: <理由>`）与夹具，跑全仓，逐条判断。不装新依赖。[brief](../lane-reports-2026-10-01/10c-evidence/seg1-brief.md)，工作树 `lane/10c`。
- 档位 sonnet xhigh：要用类型检查器，还要把 `.svelte` 的行号映射回原文件，不是机械改动。
- 第二段：照清单改，脚本接进 `npm run check`，代表性的几处开浏览器验。

## 第一阶段审查（2026-10-29，leader）

**代码**：leader 按路径提交在 `lane/10c`（`38b1ccbd`），只有两样：`tools/check-floating-promises.mjs` 与夹具 `tools/fixtures/floating-promises/`。证据入库在 [10c-evidence/seg1/](../lane-reports-2026-10-01/10c-evidence/seg1/)：`floating-calls.txt` 是逐处判断，`scan-raw.txt` 是原始输出，`mutations/` 是拔线。

**脚本怎么查**
- `.ts`、`.mts`：用类型检查器查。
- `.svelte`：没有用 svelte2tsx，它只打包在 svelte-check 里面，不能 import。改用 `svelte/compiler` 取出脚本，把模板作用域镜像成一份虚拟 TS，行列映射回原文件。
- 模板事件处理器与组件 prop 都查。豁免注释写作 `// floating-ok: <理由>`。

**leader 核过的**
- 重跑全仓：2.8 s，15 处，退出 1。15 条的位置与被调函数，与实现方的清单逐条一致。
- 重跑 `--fixtures`：84 条期望，0 条不符。
- 抽读了两处判断，都对：
  - `SettingsScreen.svelte:133` 的 `handleSkinFileChange` 里，`await file.arrayBuffer()`（:139）没有捕获；
  - `SongSelect.svelte:3021` 的 `handleFiles` 末尾 `await refresh()` 会读库。
- 实现方报告的拔线：5 处，全部由绿变红，每处多出一条，总数 15 变 20。

**裁定**
1. 脚本的做法接受：票面要的是「行号映射回原文件」，换了办法达到同一件事。
2. **悬空的 Promise 一律接 `.catch(ignoreReportedStorageFailure)`**，R0 的 13 处也接，与 10b 裁定 2 一致。
   - 这个处理函数对非存储错误原样再抛，所以加在任何 Promise 上都不会吞错。
   - 函数体里有会拒绝的非存储错误时，在函数体里接住并出提示。
   - 豁免注释只留给确有理由的地方，这次一处也不加。
3. **皮肤读文件失败**（R3）：读文件包 try/catch，出错误提示，文案 `皮肤加载失败：无法读取这个文件（选了之后被移走或改动过），请重新选择。`，并留一行 `console.warn`。这与 10b-2c 对 `.osz` 读失败的修法同类。
4. **接进 `npm run check`**：放在 svelte-check 之后，先跑夹具，再跑全仓。全仓一次约 2.8 s，比 svelte-check 快。
5. 模板的 `use:`、`transition:`、`{@attach}`、`{@render}` 实参里的回调没有查。实现方读过本仓现有的 13 处，都是同步函数。这个局限已写在脚本文件头，不登记欠账：这几类指令的返回值不是给调用方等的。
6. `--diag` 里按 `__h<` 过滤掉的那一类诊断没有逐条核过。这只影响调试开关 `--diag` 的输出，不影响检查结果，不另做。

**分段**
- **段 2a**（不开浏览器，现在派，haiku max）：
  - 15 处照裁定 2 接住，皮肤读失败照裁定 3 改，检查接进 `npm run check`；
  - 拔线在副本上做；检查链退出 0。
  - [brief](../lane-reports-2026-10-01/10c-evidence/seg2a-brief.md)。
- **段 2b**（开浏览器，排进浏览器队列）：两处端到端，各带拔线，再加回归。
  - **皮肤读失败**：让 `File.prototype.arrayBuffer` 拒绝，断言出一张错误卡、没有 `pageerror`。拔线：去掉 try/catch。
  - **导入后刷新读库时存储被拒**：断言只出 10b 的分类卡、没有 `pageerror`，满足验收 3。拔线：去掉 `.catch`。
  - 段 2b 绿了再并入。
- **检查进了集成分支以后**：在制分支并入集成分支时，新加的悬空 Promise 会在检查链上红。这正是要的效果，派发消息里会提醒各道。

## 段 2a 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/10c`（`<pruned>`），改了 5 个文件。
  - 设置页的皮肤导入：读文件包了 try/catch，失败时出错误卡，留一行 `console.warn`。
  - `package.json` 的 `check` 在 svelte-check 之后加了两步：先跑夹具，再扫全仓。
- leader 读了 diff。证据入库在 [seg2a/](../lane-reports-2026-10-01/10c-evidence/seg2a/)。
- 实现方的数：全仓 0 处；夹具 84 条，0 条不符；拔线 M1–M3 各报一条；第二次检查链退出 0，单测 4618 全过。
- 第一次检查链在夹具那一步退出 134，报的是 `Zone Allocation failed - process out of memory`。实现方连跑 5 次夹具、5 次全仓都没有复现。
  - leader 量了两次的峰值内存（`process.resourceUsage().maxRSS`）：夹具 351 MB，全仓 646 MB，都不大。
  - 判为当时整机内存吃紧（同机有别的会话在跑），不是脚本本身的问题。
  - 以后检查链再出这种 OOM，就开票查。
- **段 2b 提前**：检查一进集成分支，各道新写的悬空 Promise 就会被拦下。在制分支越多，晚并入的冲突越多。所以段 2b 排到浏览器队列 15c，紧接 20d 第二段。[brief](../lane-reports-2026-10-01/10c-evidence/seg2b-brief.md)。

## 段 2b 审查与关票（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/10c`（`c7492168`），并进集成分支 `dd70c176`。开工前 leader 已把集成分支并进本道（`980c07d9`）。
- `tests/10c-floating-promises.spec.ts`：
  - E-S1：皮肤读文件失败，用 10b 的 `addReadFault10b` 注入。断言出且只出一张错误卡，没有 `pageerror`。
  - E-S2：导入以后的 `refresh()` 读库时被拒，注入只在导入的 meta 写入之后生效、只生效一次。断言导入成功、出且只出读写类卡片，注入计数为 1，没有 `pageerror`。
- `tests/helpers/storageFault10c.ts`：本票的注入 helper，不改已有的 helper。

证据入库在 [10c-evidence/seg2b/](../lane-reports-2026-10-01/10c-evidence/seg2b/)。

**leader 核过的**
- 读了 spec。读了 JSON 的计数：
  - 首跑 2/2；
  - `--repeat-each 3` 6/6，0 flaky；
  - M1、M2 各红一条。
- 回归 10 份，每份一个 JSON，都在独显上跑（LUID 0,84036）。红的三条在集成分支的代码上同样红，都已登记：
  - `39c-skin-manage:113` 超时（D350）；
  - `42-confirm-dialog:425`（D338）；
  - `shell-toolbar-jukebox:964`（D315）。
  - `42:425` 单条重复 4 次：工作树 0/4、集成分支 1/4，红在同一条断言上。样本太少，看不出两边有差别。
- **合并态**（`dd70c176`）：
  - 检查链退出 0，单测 4704 全过；链里跑了悬空 Promise 的夹具与全仓扫描。
  - 10c 与 10b 两份 spec 16/16，独显。
  - 证据在 [close/](../lane-reports-2026-10-01/10c-evidence/close/)。

**偏离与只靠推断的**
- M1 只红在卡片断言上，没有走到 `pageErrors` 那一步，所以「去掉 try/catch 会出 `pageerror`」没有直接观察到。推断依据：`ignoreReportedStorageFailure` 遇到非存储错误会原样再抛。接受：拔线要证的是这条用例能抓住缺陷，它红了。
- 负向断言照 10b E-D1 的写法固定等 1 s，晚于 1 s 才到的 `pageerror` 会漏掉。与 10b 同一口径，不另改。

**验收**
1. 普查清单：见「第一阶段审查」。
2. 检查脚本：夹具 84 条与拔线，见「第一阶段审查」。
3. 有代表性的端到端：E-S1、E-S2，拔线都红。
4. 回归与检查链：见上。

**DEBTS**：承接方是本票的只有 D356，核销。

**对在制分支的影响**：悬空 Promise 的检查已经在集成分支的 `npm run check` 里了。在制分支并入集成分支以后，新写的悬空 Promise 会在检查链上红。接法照本票裁定 2：接 `.catch(ignoreReportedStorageFailure)`；函数体里会拒绝的非存储错误，在函数体里接住。
