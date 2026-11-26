# 02d 关票报告（2026-10-13）：让 `tests/` 进入类型检查

> 票面：[`issues/02d-typecheck-tests.md`](../issues/02d-typecheck-tests.md)（DEBTS **D87**，范围追加 **D91**）。
> 实现：haiku 子 agent（16:04–16:35，起点 `3bfb401`）。审查、复核、报告：leader。证据在 [`02d-evidence/`](02d-evidence/)。

## 改了什么

- **`tsconfig.tests.json`（新）**：`include: tests/**/*.ts`，`src/` 与 `tools/` 经 import 图带入；`strict`、`moduleResolution: bundler`、`allowImportingTsExtensions` + `noEmit`、`verbatimModuleSyntax`、`erasableSyntaxOnly` 等逐项写了与 `tsconfig.app.json` / `tsconfig.node.json` 对齐的理由。`allowJs: false`，无类型的 `.mjs` 用同名 `.d.mts` 声明。
  - **leader 补了 `exclude: ["tests/**/*.tmp.*"]`**：没有它，gitignore 掉的一次性副本也进检查（实测 `tests/_visual-capture.tmp.spec.ts` 就在程序里）。02c 的负载工具与各票的诊断副本都放在 `tests/`，副本带着类型错误时，所有人的 `npm run check` 都会红，报错还指向一个仓库里不存在的文件。
  - 没开 `noUnusedLocals` / `noUnusedParameters`：会多出 21 处（`tests/` 16、`src/` 5）。`tsconfig.node.json` 开着，但它只覆盖 `vite.config.ts`；`src/` 的 app 配置没开。在测试配置里开，等于经 import 图把比 app 配置更严的标准加到 `src/` 上。leader 认可，不登记。
- **`package.json`**：`check` 在 `tsc -p tsconfig.node.json` 之后接 `tsc -p tsconfig.tests.json`。
- **29 处类型错误全部修掉**（与 leader 2026-10-12 的测量逐条一致，8 个文件之外为 0）：
  - `43e`（TS7016 ×1 + TS18046 ×16）：新增 `tests/helpers/textContrast.d.mts`，按 `measureTextContrast` 真实构造的对象写返回形状（错误路径只回 `selector` 与 `error`，其余可选）；spec 本身不改。
- **D91**：`tests/helpers/pageErrors.ts` 的 console error 有来源 URL 时拼上 ` @ <url>:<lineNumber>`（`lineNumber` 是 Playwright 给的 0 基行号，注释写明）；`pageerror` 不变。
- **`CLAUDE.md`**：命令块的 `npm run check` 注释、「不覆盖 `tests/`」那条，两处。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| `npm run check`（leader 在最终字节上，含 exclude） | 退出 0；链里有 `tsc -p tsconfig.tests.json`；svelte-check 0 错 0 警；单测 2116/2116 | 直接 |
| 拔线（实现方，副本）：`43c` spec 里加一行类型错误 | 副本校准 0 → 植入后退出 2，报 `43c-layout-seams.spec.ts(207,7): error TS2322`；工作树 `git diff` 为空 | 直接 |
| leader 变异 LM1（副本）：`textContrast.d.mts` 里删掉 `ratio` 字段 | 退出 2，红在 `43e` 的 `:99`、`:107`（TS2339）：新声明真的参与检查 | 直接 |
| leader 变异 LM2（副本）：同一个类型错误放进 `zz.tmp.spec.ts` / 普通 `zz.spec.ts` | 前者退出 0（被 exclude）、后者退出 2：exclude 只排掉一次性副本 | 直接 |
| leader 覆盖面：`tests/` 下源文件是否都在程序里 | 95 个里 93 个在；不在的 2 个是有同名 `.d.mts` 的 `.mjs`（[`leader-coverage.txt`](02d-evidence/leader-coverage.txt)） | 直接 |
| leader 运行时中性：HEAD 与工作树各用 `ts.transpileModule` 剥类型后比较 | 13 份 spec 里 **9 份逐字相同**（含 `39c`）；有运行时差异的只有 4 处（[`leader-transpile-diff.txt`](02d-evidence/leader-transpile-diff.txt)） | 直接 |
| 改动过的 13 份 spec + `43c`、`43e`，改前 / 改后逐条对照 | 66 条对 66 条：只有 `39c:2425`（hyperdash）过 → 红，其余结果与跳过原因逐条相同（[`baseline.tsv`](02d-evidence/baseline.tsv)、[`after.tsv`](02d-evidence/after.tsv)） | 直接 |
| `39c:2425` 单独补跑两次 | 一次红在 `:2589`、一次过 | 直接 |
| D91 探针（本地页，真实 helper 与 HEAD 副本） | 改前 `console.error: d91-inline-probe`；改后 `… @ http://127.0.0.1:42078/probe.html:4`；`pageerror` 相同；干净页两边都是 `[]`（[`d91-probe-output.txt`](02d-evidence/d91-probe-output.txt)） | 直接 |
| D91 不改变断言语义 | 291 处 `collectPageErrors` 的结果全部以 `toEqual([])` 断言，106 处 `errors.join(` 都在失败消息里，没有按文本过滤或比对（leader 重数一致） | 间接（grep） |

**`39c:2425` 的红不是 02d 引起的**：这份 spec 的改动只是一个类型注解，剥类型后与 HEAD 逐字相同。它是 D86 已登记的偶发像素断言，本会话 4 次里红 2 次（改后整组 1 次、单独补跑 2 次里 1 次；改前整组那次过），这组数据交给 19g。

## 残留

1. `tests/song-select-difficulty-worker.spec.ts:128` 有一条生效的 `@ts-expect-error`，压着 TS2345（把 `unknown[]` 展开传给有重载的 `postMessage`）。测试探针要原样转发任意参数，类型本来就对不齐，注释写了理由。leader 判定保留，不是推迟的工作，不登记。
2. 两个 `.mjs` 辅助模块只按 `.d.mts` 检查使用处，实现与声明若漂移，没有东西能发现。
3. `pageErrors` 被 62 份 spec 使用，只有 `43c` 与探针在运行中走过新写法；其余靠上面的 grep。
