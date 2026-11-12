# 50d：设置里动作显示名多源 / 缺失：randomSkin 两个来源，冲突对话框与分类下拉显示原始 id

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：（33 段 D 报）src/settings/actionDescriptions.ts 的 randomSkin 与 ModesStrings.skinRandomName 是同一概念两个来源。（33 段 C 报）改键冲突对话框显示原始动作 id（如 rightButton），全局快捷键分类下拉显示原始 id（如 general），各语言一样，早已存在。；收尾批量开票 2026-11-13，leader roster

## 现象

(a) randomSkin 的显示名在 actionDescriptions.ts 与 ModesStrings.skinRandomName 两处；(b) 改键冲突对话框与全局快捷键分类下拉显示原始 id，各语言一样，早已存在。

## 证据

- (a) src/settings/actionDescriptions.ts:47（A.randomSkin ← src/i18n/strings/actions.ts:31，键 settings.action.random_skin）；src/i18n/strings/modes.ts:22（skinRandomName，键 modes.skin.random_name），使用处 src/skin/skinLibrary.ts:28-29、:76；两处英文都是 'Random skin'
- (b) src/settings/KeybindsPanel.svelte:433（conflictBody 的 action 参数是 conflictDialog.conflict.action，原始 id）；:73（GLOBAL_CATEGORY_OPTIONS 的 label 直接是 category 字符串）、:364（分类 Dropdown）

## 核实（2026-11-13，集成分支当前提交）

仍存在：两个来源与两处原始 id 显示都在。
