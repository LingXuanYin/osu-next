# 02d：让 `tests/` 进入类型检查（测试地基，追加票）

**Status:** done

**阻塞于**：无。
**状态**：✅ 2026-10-13 关票（[关票报告](../lane-reports-2026-10-01/02d-report.md)）。
**性质**：测试地基。**起因**：DEBTS **D87**（2026-10-12 43k 诊断轮顺带发现，leader 对整个 `tests/` 复查）。

## 现状

- `npm run check` = `check-style-blocks && svelte-check && tsc -p tsconfig.node.json`，**不覆盖 `tests/`**（`CLAUDE.md`「常用命令」已写明）。spec 由 Playwright 内置转译，不做类型检查，类型错误要到断言行为异常时才暴露。
- 2026-10-12 leader 用一份临时 tsconfig（继承 `@tsconfig/svelte`，`types: ["node"]`，`allowImportingTsExtensions`，`lib: ES2023 + DOM`，`include: tests/**/*.ts`）跑出 **29 处错误、8 个文件**：

| 文件 | 处数 |
| --- | --- |
| `tests/43e-songselect-active-contrast.spec.ts` | 17 |
| 其余 7 份（含 `tests/39c-catch-gameplay.spec.ts`） | 各 1–2 |

  错误码分布：TS18046（值为 `unknown`）16、TS7016（缺模块声明）3、TS2339 3、TS2322 3、TS2345 2、TS2683 1、TS2578 1。临时 tsconfig 的配置是 leader 拍的，**不是定稿**。

## 要做

1. 根目录加 `tsconfig.tests.json`（覆盖 `tests/**/*.ts` 与它们 import 的 `src/`、`tools/` 模块），选项与 `tsconfig.node.json` / `tsconfig.app.json` 对齐，写明每一项为什么这样选。
2. 修掉全部错误，**不改测试语义**：不删断言、不放宽断言、不加 `any` 了事。要用断言 / 类型守卫收窄 `unknown` 的地方，收窄条件要和运行时真实取值一致。`.mjs` 缺声明的（TS7016）补 `.d.mts` 或 JSDoc 类型，不用 `// @ts-ignore`。
3. 把它接进 `npm run check`（排在 `tsc -p tsconfig.node.json` 之后），`CLAUDE.md` 那句「不覆盖 `tests/`」随之改掉。
4. **拔线**：在一份 spec 里故意写一处类型错误，`npm run check` 必须红；撤掉后绿。**在副本里做**（`CLAUDE.md`「拔线变异只在副本上做」）：`tools/local/mut-copy.mjs` 不拷 `tests/`，副本里要补拷 `tests/` 与 `tests/` 唯一从 `tools/` import 的那个模块，并先确认副本上未变异的 `npx tsc -p tsconfig.tests.json` 退出 0，再植入错误。工作树一个字节都不为变异而改。

## 验收

- `npm run check` 退出 0，且确实检查了 `tests/`（第 4 条的拔线证明）。
- 改过的 spec 逐份全跑一遍，全部保持原来的结果：原来绿的绿，原来 skip 的仍 skip。

## 范围追加（2026-10-13，leader；DEBTS D91）

`tests/helpers/pageErrors.ts` 的 `collectPageErrors` 只存 console 错误的文本，丢了来源。02c 排查 43c 那条 `ERR_FILE_NOT_FOUND` 时要另写探针才查到是哪个请求。

- 有 `msg.location().url` 时，把 `url:lineNumber` 拼进错误文本（例如 `console.error: <文本> @ <url>:<行>`）；`pageerror` 不动。
- 改之前先 `grep` 确认没有用例按错误文本做过滤或精确比对（2026-10-13 leader 查过一次：全部是 `expect(errors).toEqual([])`）。
- 验证：用一个故意报错的页面（或任一会报错的旧版本）确认文本里带上了 URL；`expect(errors).toEqual([])` 的语义不变。

## 关票（2026-10-13，leader）

验收逐条满足，数字与证据见 [`02d-report.md`](../lane-reports-2026-10-01/02d-report.md)：`npm run check` 链里已有 `tsc -p tsconfig.tests.json`，退出 0；29 处既有错误全部修掉，没有 `any` 与新的 `@ts-ignore` / `@ts-expect-error`；拔线（副本）在 `43c` 植入的类型错误上退出 2；D91 的来源 URL 由探针直接看到。

- **leader 补改**：`tsconfig.tests.json` 加 `exclude: ["tests/**/*.tmp.*"]`，一次性副本不进检查（实测 gitignore 掉的 `tests/_visual-capture.tmp.spec.ts` 原本在程序里）。变异 LM2 证明 exclude 只排掉 `.tmp.` 文件。
- **运行时中性**：13 份改动过的 spec 里 9 份剥类型后与 HEAD 逐字相同；改前改后逐条对照 66 对 66，只有 `39c:2425` 过 → 红，而 `39c` 恰在逐字相同的 9 份里，是 D86 的偶发（本会话 4 次红 2 次），数据交 19g。
- **不登记的两项（leader 判定）**：`noUnused*` 不开（会经 import 图把更严的标准加到 `src/` 上）；`song-select-difficulty-worker.spec.ts:128` 那条有理由的 `@ts-expect-error` 保留。
