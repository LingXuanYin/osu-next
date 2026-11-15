# 94：05d 主菜单展开延迟用例在远端稳定红，本机绿

**Status:** needs-triage

**类别建议**：bug（待分清环境还是测试仪器） · **区域**：主菜单
**来源**：收尾批次段 c-menu（2026-11-15）实现方回报

## 现象

`tests/05d-main-menu-expand-delay.spec.ts:221` 在远端（RTX 4090 D，Linux）上，c-menu 动手前的基点 `555ba90d` 就是 6/6 红；本机 `--gpu` 过。c-menu 没改相关路径，没查原因。

分诊时要分清：远端槽位帧率 / 计时导致读数越界（测试读法问题），还是展开延迟在某些帧率下真的不对（产品问题）。

## 证据

- c-menu 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-menu.md`。
