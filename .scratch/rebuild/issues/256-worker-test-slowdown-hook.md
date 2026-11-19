# 256：测试各自猴补丁 `Worker.prototype.postMessage` 按消息形状拖慢，Worker 协议一换就静默失效

**Status:** done

**类别**：bug（测试基建） · **区域**：tests/helpers、Worker 客户端
**来源**：250（c-starclone，2026-11-19）范围外发现，见 `close-2026-11-14/c-starclone.md`。

## 现象

`tests/helpers/loader16b.ts:806-821` 和 `tests/16b-s4-shared-parts.spec.ts:331-343` 都对 `Worker.prototype.postMessage` 打补丁，按消息形状决定要不要拖慢。250 改了星级 Worker 的消息形状后，前者没拖住，表现为时序断言变红，而不是报错。

## Agent Brief

**Category:** bug
**Summary:** 由 Worker 客户端（`src/difficulty/workerClient.ts`，以及有同类需求的其他客户端）提供一个统一的测试拖慢点：只在测试注入的页面全局存在时生效，生产路径零开销。两处补丁改用它；拖慢点找不到对应 Worker 时要抛错，不能静默。判据不动。
**Acceptance criteria:**
- [ ] 两处补丁改用统一拖慢点；故意改坏消息名时测试报错，不再静默变绿或变红。
- [ ] 16b 系、16b-s4、250、song-select-difficulty-worker 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `bd60d7a5`。c-wtslow 做完，并入 bd60d7a5。难度 Worker 有统一的测试拖慢点，两处猴补丁改用它，拖慢未生效时报错不再静默。远端 7 份 spec 绿。报告 close-2026-11-14/c-wtslow.md。
