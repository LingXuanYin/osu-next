# 47g：38b-toast-parity 里 .not.toBe('pointer') 断言在全站 cursor:none 后恒成立

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：（17e）…38b-toast-parity:250 的 .not.toBe('pointer') 在全站 cursor:none 后恒成立。；收尾批量开票 2026-11-13，leader roster

## 现象

17e 把全站 computed cursor 恒定为 none，38b 里「点了不会关的卡不给手形光标」这条断言不再有判别力。

## 证据

- tests/38b-toast-parity.spec.ts:259（原报 :250，行号已移）：expect(getComputedStyle(el).cursor, '点了不会关的卡不给手形光标').not.toBe('pointer')
- src/app.css:1906-1910：*, *::before, *::after { cursor: none !important; }，任何元素 computed cursor 都是 none

## 核实（2026-11-13，集成分支当前提交）

仍存在：断言还在，全站规则还在，computed cursor 恒为 none，该断言对任何实现都成立。
