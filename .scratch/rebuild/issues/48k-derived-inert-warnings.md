# 48k：每局出现 17 条 Svelte derived_inert 警告

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：21b：每局 17 条 Svelte derived_inert 警告（来源未查清，非 21b）。；收尾批量开票 2026-11-13，leader roster

## 现象

每局出现 17 条 Svelte derived_inert 警告，来源未查清，非 21b 引入。

## 证据

- src 与 tests 里没有处理 derived_inert 的代码；仓内只有历史记录：.scratch/restart-2026-09/baseline-survey.md:250（P2(b) 未验证；它是 dev-mode 运行期 console.warn，npm run check 看不到，Playwright 跑生产 dist 已被编译掉）、.scratch/rebuild/issues/21b-save-failed-score.md:435

## 核实（2026-11-13，集成分支当前提交）

unknown。derived_inert 是 Svelte dev 模式的运行期 console.warn，只读代码定位不到触发的 .svelte 文件，也数不出每局条数。下一步：本机 npm run dev 开 dev 模式跑一局，收集 console 警告与堆栈，定位触发的文件。
