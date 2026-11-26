# 318：logo 的读屏名仍是「osu! logo」，与可见字样 suwebo 不一致

**Status:** done

**类别**：enhancement（发布） · **区域**：主菜单 logo、共享 logo、i18n menu
**来源**：（2026-11-20）范围外发现。313 已把 logo 可见字样改成 suwebo。

## Agent Brief

**Category:** enhancement
**Summary:** logo 的读屏名从 `osu! logo` 改成 `Suwebo logo`（各语种同理），产品行为不变。

- 位置：`src/screens/menu/MenuLogo.svelte:56`、`src/screens/sharedLogo/SharedLogo.svelte:56,224`、`src/i18n/strings/menu.ts:13` 与 `src/i18n/locales/{zh,ja,ko}/menu.ts:6`。以 `git grep -n "osu! logo\|osu!ロゴ\|osu! 로고\|osu! 标志" -- src tests` 为准。
- 断言读屏名的单测与 spec（按 aria-label / getByRole name 查 logo 的）同步。

**Acceptance criteria:**
- [ ] 上面的 grep 为 0。
- [ ] `npm run check` 全绿；改过的 spec 远端各跑一遍，全部通过。

## Comments

- 2026-11-20 leader 关票：并入集成分支 `b69bef928`。报告 close-2026-11-14/c-logoname318.md。logo 读屏名改 Suwebo logo（四语）；剩余 4 处 osu! logo 是描述官方 OsuLogo 的注释，保留；check 通过；远端先红 4/4、改后 8/8，相关三份 spec 47/47。
