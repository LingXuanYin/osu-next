# c-init141：226（141「Pixi 应用整页只初始化一次」并入 220 后偶发 3/10 红）

分支 `impl/c-init141`。一张票：226。证据在 `c-init141/226/`。

## 结论

**远端 ×30 未复现（30/30 绿），按 brief「未复现，观察」处置；同时把定位仪器留在产品与 141 里，下次再红时断言消息自带原因。** 没有产品行为改动。

## 核对（票面说法对着当前代码）

- 「`acquirePixiApp` 取应用前 flush 延后队列」：对（`src/engine/PixiApp.ts` `acquirePixiApp`、`deferredDisposal.ts` 的 `flush`）。
- 池里让第二个应用被建出来（= `__PIXI_APP_INIT__` 再触发一次）的路径只有四条，都在 `createPixiAppPool().acquire`：槽里的应用 ① 已销毁 ② `backgroundAlpha` 不符 ③ 上下文丢了（`lostCanvases` 或 `context.isLost`）→ 销毁后重建；④ 槽被借着（上一局没归还）或第一个应用还在建 → 另建不入池的。flush 里的 `pixiApp` 步骤只做 `PixiAppHandle.dispose()`（归还，不销毁应用），所以「延后队列销毁了应用」这条路不存在；队列只可能通过「归还没发生在取之前」触发 ④，而取之前总是同步 flush。
- 220 的 141 现在在结算页等 `__owPendingDisposals() === 0` 才点返回，所以 141 的存量路径（osu-1..3）取应用时队列本来就是 0；队列相关的 ④ 路径在 141 里只剩重开（osu-4）与 taiko 局有机会碰到。
- 结论：没有证据指向产品逻辑缺陷；在没有读数的前提下，不凭推测改 `acquirePixiApp`。可能的诱因（环境）是 ③ 上下文丢失——远端槽位当时在 ENOSPC / GPU 探针 失败 / 读像素为 0 的不稳状态，多个 Chromium 抢同一块 GPU。这只是推断，仪器就是为证实 / 排除它。

## 仪器（范围内三处，行为不变）

- `src/engine/PixiApp.ts`：池每次 `acquire` 记一条决策记录（槽状态 empty / free / leased、`creating`、已销毁 / alpha 不符 / 上下文丢失、走的路 reuse / rebuild / unpooled / new、`acquirePixiApp` 传入的 flush 之前的队列长度）；每次归还记一条；`webglcontextlost` 记页内时刻。页内读取 `window.__owPixiPoolLog()`（只读副本）。
- `src/engine/PixiApp.test.mts`：新增一条单测，守记录的内容与顺序（新建 / 不入池 / 复用 / 上下文丢失重建与归还）。
- `tests/141-pixi-app-reuse.spec.ts`：每次 `probe` 带上池记录；所有「初始化次数 = 1」的断言在次数不对时把记录打进消息（`initsMessage`），最后的「退出后」那条补了消息并入 `141-reuse.json`。**判据没放宽**（仍是整页恰好 1 次）。

## 远端读数（RTX 4090 D，提交 `e1b57625`）

| 标签 | 内容 | 结果 |
| --- | --- | --- |
| `c-init141-x30-a` | 141 ×10 | 10 passed（8.8 m） |
| `c-init141-x30-b` | 141 ×10 | 10 passed（8.8 m） |
| `c-init141-x30-c` | 141 ×10 | 10 passed（8.8 m） |

三份并行占槽，同一时段其他段也在跑（6 个槽位全满）。读回的 `141-reuse.json`（每份最后一局）里池记录一致：1 次 `new`，其后 5 次 `reuse`，`pendingBefore` 全 0，`contextLostAt` 为空。

## 先红：人为缺陷证明新判据与记录抓得到（远端）

临时分支 `tmp/c-init141-noflush`（提交 `7ad240be`，名字沿用早先的计划，实际缺陷是「第三次起 `isContextLost` 判真」，等价于槽里的应用被判上下文丢失）+ 141 ×3（`c-init141-fault-1`）：**3 failed**，都是 `osu-3：Pixi 应用整页只初始化一次（实际 2 次）池记录：…{"kind":"acquire","seq":3,"slot":"free","slotDestroyed":false,"alphaMismatch":false,"contextLost":true,"outcome":"rebuild"}`。消息里一眼读出「第 3 次取、槽空闲、没销毁、alpha 对、上下文被判丢失 → 重建」（`c-init141/226/fault-pool-log-lines.txt`）。

## 回归

- `npm run check` 退出 0（并入集成分支 `2a3770ad` 之后：9814 个单测全过，`c-init141/226/check-tail.txt`）。
- 本机 `node tools/local/e2e.mjs c-init141 42930 --gpu tests/141-pixi-app-reuse.spec.ts`：1 passed（50.3 s；纹理源 osu 局游玩中 27–28、归还后 7，与 220 的读数一致）。
- 受影响面：`acquirePixiApp` 多一次读队列长度（行为不变）、池多一个只读日志；用到 `PixiApp.ts` 的只有 `Gameplay.svelte` 与 141 / 213 / 36c 等游玩类 spec，未改它们。

## 没改的

- `acquirePixiApp` 的取用逻辑、`deferredDisposal.ts`（范围内另一个文件）没动。没有 `.svelte` / CSS 改动，不跑 impeccable、不截图。

## 旁支

- 无新发现。若 141 再红：直接读断言消息里的池记录——`contextlost` / `rebuild` 说明是上下文丢失（环境），`unpooled` 说明上一局没归还（产品，看 `pendingBefore` 与前一条 `return`），`alphaMismatch` 说明有人传了不同的 `backgroundAlpha`。
