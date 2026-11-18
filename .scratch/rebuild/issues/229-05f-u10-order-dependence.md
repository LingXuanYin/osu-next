# 229：05f:530（U10）单独跑必红，整文件跑多数绿

**Status:** ready-for-agent

**类别**：bug（测试顺序依赖或产品初态问题，原因未明） · **区域**：主菜单按钮填充 / logo 阴影
**来源**：223（c-logo，2026-11-18）的范围外发现，见 `close-2026-11-14/c-logo.md`。

## 现象

`tests/05f-main-menu-fill-shadow.spec.ts:530`（U10）单独跑时，223 改前 `d45ddb3d` 与改后两个版本远端各 ×5 都是 5/5 红；整文件跑时多数是绿的。与 223 无关。

## Agent Brief

**Category:** bug
**Summary:** 找出 U10 依赖前面用例留下的什么状态。若是产品在冷启动下的行为与官方不符，修产品（单跑的 U10 就是先红）；若是用例自己漏了前置步骤，补前置步骤，判据不放宽。05f 票面在 `.scratch/rebuild/issues/05f-main-menu-button-fill-and-logo-shadow.md`。
**Acceptance criteria:**
- [ ] 报告写明依赖的状态与原因。
- [ ] U10 单跑远端 ×5 全绿，05f 整份远端 ×3 全绿；`npm run check` 退出 0。
