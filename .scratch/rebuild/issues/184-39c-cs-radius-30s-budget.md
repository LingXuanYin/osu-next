# 184：39c:1616（catch 半径按 CS 缩放）在远端撞 30 s 用例上限

**Status:** ready-for-agent

**类别**：bug（测试 / 可能的产品性能） · **区域**：catch e2e、曲库清空与导入开局路径
**来源**：173（c-msaa，2026-11-18）远端回归；leader 远端二分。

## 现象

`tests/39c-catch-gameplay.spec.ts:1616` 在远端稳定红，用时恰为 30.0–30.1 s（用例上限），断在 `clearLibrary` 之后等主菜单（`:76` `expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })`）——是总时长被截断，不是某步本身坏。leader 二分：76306b46、66b9ca0a、0f07f726、a87bfb24 上 ×2 全红；c-msaa 分支 fce9e239 上绿过一次，用时 29.7 s。即这条用例长期贴着上限，不是最近某次合并引入。日志 `<gate-dir>/leader-39c-*`（未入库）。

## Agent Brief

**Category:** bug
**Summary:** 先量：在远端给这条用例每一步（`clearLibrary`、`importOszAndStart`、`pauseGameplay`、测量）打时间戳，找出几轮里谁占了大头。若某一步在产品里本身就慢（清库或导入后回主菜单 / 进游玩要几秒），按产品性能问题从原因上修，并核对官方同一流程的耗时量级；若各步都合理、只是这条用例做了多轮完整导入，则拆成每个 CS 一条用例或共用一次导入（不调大超时来掩盖）。
**Acceptance criteria:**
- [ ] 报告给出每步耗时分布（改前 / 改后）。
- [ ] 39c 全文件远端 ×10 全绿，单条用时离上限有 ≥ 30% 余量；半径断言不放宽。
- [ ] 若改了产品：先红用例，`npm run check` 退出 0。
