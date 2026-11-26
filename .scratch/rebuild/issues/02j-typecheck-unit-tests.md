# 02j：让 `src/` 下的单测（`*.test.mts`）进入类型检查（测试地基，追加票）

**Status:** done

**阻塞**：无。不开浏览器。
**性质**：测试地基。**起因**：DEBTS **D222**（2026-10-18，22h-3d 收尾的实现方发现，leader 用临时 tsconfig 复核）。

## 现状

- `npm run check` 的类型检查有三处：
  - `svelte-check --tsconfig ./tsconfig.app.json`：`include` 是 `src/**/*.ts`、`*.js`、`*.svelte`；
  - `tsc -p tsconfig.node.json`：只含 `vite.config.ts`；
  - `tsc -p tsconfig.tests.json`：`tests/`，02d 加的。
- TypeScript 的 `*.ts` 通配**不匹配 `.mts`**。`src/**/*.test.mts` 没有任何文件 import 它们，所以一个都不在检查范围里。`node --test` 跑的是 Node 的类型擦除，不做类型检查。
- 2026-10-18 leader 的临时 tsconfig 实测：
  - 配置：继承 `tsconfig.app.json`，`types` 加 `node`，`include` 加 `src/**/*.mts`，放在 `<leader-scratch>/`；
  - 结果：**43 处错误、26 个文件**，全在 `.test.mts` 里（开票时写成 24 个，是 leader 数的时候截断了列表，02j 实现方实测更正）；
  - 错误码：TS2352 8、TS2345 8、TS2339 7、TS2349 5、TS2367 4、TS7022 2、TS2578 2、TS2322 2、TS18047 2、TS7006 1、TS2554 1、TS2515 1；
  - 临时配置是 leader 拍的，**不是定稿**。

## 要做

1. 加一份 tsconfig，覆盖 `src/**/*.test.mts` 与它们 import 的模块。
   - 选项与 `tsconfig.app.json` 对齐，单测另需 `node` 类型。
   - 每一项写明为什么这样选。
   - 不要把 `node` 类型加进 `tsconfig.app.json`：产品代码是浏览器代码，不该看得见 Node 的全局。
2. 修掉全部错误，**不改测试语义**：
   - 不删断言、不放宽断言、不加 `any` 了事；
   - 收窄条件要和运行时的真实取值一致；
   - 多余的 `@ts-expect-error` 删掉之前，先确认它当初要压的错误确实已经不存在。
3. 接进 `npm run check`。
   - **这一步放在最后**：`package.json` 是所有道共用的，改了立即对所有正在跑 `npm run check` 的道生效。
   - 所以先用自己 `.tmp/02j-*` 下的临时配置把错误修到 0，再改 `package.json`，改完马上跑一次 `npm run check` 确认退出 0。
   - `CLAUDE.md`「常用命令」里关于 `npm run check` 覆盖面的那句随之改掉。
4. **拔线**：在副本里，往一份 `.test.mts` 里故意写一处类型错误，`npm run check` 必须红；撤掉后绿。工作树一个字节都不为变异而改。

## 验收

- `npm run check` 退出 0，并且确实检查了 `src/**/*.test.mts`，用第 4 条的拔线证明。
- 改过的单测文件逐个跑 `node --test`，结果与改前一致，逐文件列通过数。
- 同一工作树里别的道的在制单测若有类型错误，照实列出，不替它们改。由 leader 协调。

## 验收与关票（2026-10-18，leader）

实现方交付：[`02j-evidence/delivery-report.md`](../lane-reports-2026-10-01/02j-evidence/delivery-report.md)（haiku max）。

**结论：接受，关票**（`git log --grep '^02j'`）。D222 核销。

- **新配置** `tsconfig.unit.json`：
  - `include: src/**/*.mts`：全部单测，外加两份非测试 `.mts`，src 下的 `.mts` 缺口整个补上；
  - `types` 只有 `node`；整组 `strict`；多开 `erasableSyntaxOnly`，因为 `node --test` 的类型擦除不支持 enum、namespace、参数属性；
  - 每项理由写在文件注释里。
  - `npm run check` 在 `tsc -p tsconfig.tests.json` 之后多了一步 `tsc -p tsconfig.unit.json`。
- **43 处错误、26 个文件**，逐处改法见交付报告 ②。改动前后逐个文件跑 `node --test`，通过数都是 372。
  - 有一处修复改了测试输入：`beatmapWorkerSnapshot.test.mts:41` 读的是不存在的 `startTime` 字段，一直拿 `undefined` 去查 timing point，改成 `time`。
    - 这是类型检查揪出来的真测试缺陷。
    - 在这份夹具上，两个输入查到同一个 timing point，所以通过结果不变。
  - 其余 6 处会碰到语义的地方，见交付报告 ⑦：fixture 字段补齐、`rank` 改用枚举、失败文案参数、`bind` 换箭头函数、假 worker 加守卫、删掉两个已不起作用的 `@ts-expect-error`。leader 逐条看过，都接受。
- **leader 复核**：
  - 工作树上 `tsc -p tsconfig.unit.json` 退出 0；抽 5 个改过的文件逐个 `node --test`，全过。
  - 独立拔线，在副本里做：副本 = HEAD + 02j 的 26 个文件 + 新配置。
    - 不变异：退出 0；
    - 植入一处类型错误：退出 2；
    - 只把 `metronome.test.mts` 换回 HEAD 版：报出它原来那 1 处错误。
  - 第一次拔线时我把工作树里所有改过的 `.test.mts` 都拷进了副本，混进了 16b 在制的 `loaderTimeline.test.mts`，「不变异」那一步就红了。这是仪器错误，不是 02j 的问题；改成只拷 02j 的 26 个文件后重做，结果如上。
- **leader 补改**：
  - 三个单测文件的头注释写着「`.mts` 跳过类型检查」，这是当年的约定，现在已不成立，改成指向 `tsconfig.unit.json`：`src/design/overlayColourProvider.test.mts`、`src/audio/AudioManager.test.mts`、`src/engine/AudioClock.test.mts`。改后三份单测 10 / 9 / 39 全过。
  - `CLAUDE.md` 第 129 行的命令链补上这一步。
- 别的道在制的单测，都已在新程序里，0 错误（交付报告 ⑥）。从现在起，各道的 `npm run check` 都会检查自己新写的 `.test.mts`。
