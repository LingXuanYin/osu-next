# 229：05f:530（U10）单独跑必红，整文件跑多数绿

**Status:** done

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

## Comments

- 2026-11-18 leader 关票：并入集成分支 `e23c7795`。c-u10 做完，并入 e23c7795（check 9814/9814）。不是顺序依赖：U10 读数实际要求点击任务 14 ms 内结束，冷启动设置抽屉首次布局 89–167 ms；触发逻辑与官方一致，判据改为读白层动画本身（0.9→0、800 ms OutExpo、同任务起播），拔线三种远端全红。冷启动首次布局成本本身转 230。报告 close-2026-11-14/c-u10.md。
