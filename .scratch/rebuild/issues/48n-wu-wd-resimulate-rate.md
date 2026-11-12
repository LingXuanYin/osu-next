# 48n：WU / WD 成绩重模拟按输入帧取倍速

**Status:** needs-triage

**类别建议**：bug · **区域**：结算
**来源**：收尾批量开票 2026-11-13，leader roster。
  - 30：…WU/WD 重模拟按输入帧取倍速；…

## 现象

成绩详情重模拟时，Wind Up / Wind Down 的倍速按输入帧取一次，原局是每个渲染帧取一次，命中事件里的 `gameplayRate` 可能差到百分位，UR 随之有极小差异。

## 证据

- `src/replay/resimulate.ts:12-13`：头注释自述这一偏差；`:55-59` 逐输入帧 `ruleset.setGameplayRate(sampleRateMode(rateMode, frame.timeMs))`。
- `src/replay/resimulate.test.mts:224-234`：WU 用例只断言 `[1, 1.33, 1.5]`，该偏差没有被测试覆盖。

## 核实（2026-11-13，集成分支当前提交）

仍存在：重模拟仍按输入帧取倍速，与游玩屏每渲染帧取一次不同。
