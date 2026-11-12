# 48y：皮肤字节库与索引库非原子，删字节失败会留孤立字节

**Status:** needs-triage

**类别建议**：bug · **区域**：皮肤
**来源**：39l：字节库与索引库非原子（删字节失败留孤立字节）；收尾批量开票 2026-11-13，leader roster

## 现象

删一套皮肤时先删索引、再删字节库，两步之间没有事务；字节删除失败时，字节库里留下无人引用的孤立字节。

## 证据

- src/skin/currentSkin.ts:283-287 `removeStored`：`await library.meta.del(id).catch(() => {})` 后 `await library.raw.del(id).catch(() => {})`，失败都被吞掉；注释写明「先索引、后字节：中途失败最多留下无人引用的字节」。
- src/skin/currentSkin.ts:289 起 `removeEntry` 调它再删内存索引。

## 核实（2026-11-13，集成分支当前提交）

present：删除路径仍是两次独立的存储调用，没有清理孤立字节的路径。
