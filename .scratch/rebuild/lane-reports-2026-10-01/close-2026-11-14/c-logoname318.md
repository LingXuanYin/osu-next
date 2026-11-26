# c-logoname318：318（主菜单与共享 logo 的读屏名 `osu! logo` 改为 `Suwebo logo`）

分支 `impl/c-logoname318`，开工基于集成分支 `fcc9d83ad`。工作树原在 `951722180`（落后集成 126 个提交），没有 reset，按 `git switch -c impl/c-logoname318 fcc9d83ad` 从集成 tip 另起分支；`worktree-agent-<id>` 分支未动。交付前集成分支已前进到 `03fb9cce2`（316 并入），本段并入它得到 `4bab71344`（与本段文件无重叠，无冲突），并入后的树上复跑了 check 与三份 spec。之后集成分支又前进到 `<pruned>`（316 关票，只改票面 Status 一行），并入为 `522193993`；代码与 `4bab71344` 相同，只复跑了 `tools/check-tracker.mjs`（退出码 0）。证据在同名子目录 `c-logoname318/`。

## 结论

- 318 做了：读屏名从 `osu! logo` 改为 `Suwebo logo`，四语同理。产品行为、画面、焦点与点击都不变；读屏名不可见，只进 accessibility 树。
- 票面验收「上面的 grep 为 0」按字面不成立：票面 grep 剩 4 行，全是注释，说的是官方 `OsuLogo` 对象，不在本段范围内，没有动（见「核对」第 4 条）。引号内读屏名字面量改后为 0。
- 先红与改后：远端 4 个用例先红（提交 `<pruned>`），改后全绿（提交 `4de7e8ab4`）；本机 e2e 4/4。
- 票面 grep 漏了 ja 的 `osu! ロゴ`（带空格），是票面的问题，见「范围外发现」。

## 核对

逐条对照票面、代码与官方源码：

1. 位置：票面列的 7 处全部对得上，`MenuLogo.svelte:56`、`SharedLogo.svelte:56,224`、`strings/menu.ts:13`、`locales/{zh,ja,ko}/menu.ts:6`。
2. 票面原样 grep 的 pattern 写的是 `osu!ロゴ`（无空格），ja 的实际写法是 `osu! ロゴ`，所以 ja 的读屏名不会被票面 grep 命中。改用 `['"](osu! ?logo|osu! ?ロゴ|osu! ?로고|osu! ?标志)` 核对：改前（`fcc9d83ad`）7 行，改后 0 行（`grep-quoted-literal-before-be1fab654.txt`、`grep-quoted-literal-after.txt`）。
3. 票面 grep 另外命中 `src/screens/sharedLogo/logoSlot.ts:34` 的注释「缺省 `osu! logo`」。它描述的是本仓自己的缺省读屏名，所以改为 `Suwebo logo`。
4. 票面 grep 命中的另外 4 行注释：`src/screens/menu/MainMenu.svelte:940`、`:1030`，`src/screens/menu/introTimeline.ts:72`，`src/screens/songSelectScrollInput.ts:13`。它们描述的是官方 `OsuLogo` 对象，不是读屏名；官方 doc 注释原文同样写 "osu! logo"（`osu.Game/Screens/Menu/OsuLogo.cs:32`、`:39`；`osu.Game/Screens/Select/BeatmapCarousel.cs:100` 写 "Account for the osu! logo being in the way."）。这 4 处不在本段文件范围内，改了还会让对官方的引用注释失真，所以未动。票面的字面 grep 因此剩 4 行（`grep-brief-pattern-after.txt`）。
5. 官方参照：`OsuLogo.cs` 里没有 accessibility、aria、label、tooltip 逻辑（grep 只命中 `BeatSampleVariance` 的子串 "aria"）。官方没有读屏名这一项，它是本仓的产品字符串，按 313 的规则把品牌名换成 Suwebo。
6. 存量断言：全仓（含 `*.test.mts`）没有断言旧名的（`git grep` 0 处）。票面「同步」在这里就是新增断言。`tests/43d-songselect-details.spec.ts:226` 断言的「开始当前选中的难度」是选歌页 owner 的名字，不受影响。
7. 单测：没有断言 logo 读屏名的 `*.test.mts`；i18n 的一致性与硬编码检查（`strings.consistency.test.mts`、`hardcodedStrings.test.mts`）在 `npm run check` 的 `test:unit` 里通过。

## 先红

| 票 | 处置 | 先红用例（提交 `<pruned>`） |
| --- | --- | --- |
| 318 | 做了 | `tests/33d-i18n.spec.ts:214`（主菜单步骤，en/ja/ko 三条）；`tests/46a-a11y.spec.ts:365`（新增，zh 默认语言） |

远端红（`red-remote-c-logoname318-red-1.txt`）：4 failed，全部在 `toHaveAccessibleName`，收到的是旧名 `osu! logo, ...`、`osu! ロゴ。...`、`osu! 로고, ...`、`osu! logo，...`。

## 改后

提交 `4de7e8ab4`，共 7 个文件：

- `src/i18n/strings/menu.ts:13`，`src/i18n/locales/{zh,ja,ko}/menu.ts:6`：`menu.logo_label` 与 `logoLabel` 的缺省值（英、中、日、韩）
- `src/screens/menu/MenuLogo.svelte:56`：读屏名缺省值
- `src/screens/sharedLogo/SharedLogo.svelte:56,224`：初值与兜底（intro、loader 的占位没有给 ariaLabel，走这一处）
- `src/screens/sharedLogo/logoSlot.ts:34`：注释

远端绿（`green-remote-c-logoname318-green-1.txt`）：8 passed，包括 33d en/ja/ko、46a:365、43d 的 logo click / Enter / Space 三条、05b:621（Tab 跨过 logo）。

## 回归

- 远端，并入后整文件（提交 `4bab71344`，标签 `c-logoname318-merged-1`，`full-remote-c-logoname318-merged-1.txt`）：`tests/33d-i18n.spec.ts` 10 条、`tests/46a-a11y.spec.ts` 19 条、`tests/43d-songselect-details.spec.ts` 18 条：共 47 passed，0 failed，0 skipped（队列退出码 0，用时 9.6 分钟）
- 远端，改后整文件（提交 `4de7e8ab4`，`full-remote-c-logoname318-full-1.txt`）：`tests/33d-i18n.spec.ts` 10 条、`tests/46a-a11y.spec.ts` 19 条、`tests/43d-songselect-details.spec.ts` 18 条：共 47 passed，0 failed，0 skipped（远端标签 `c-logoname318-full-1`，队列退出码 0，用时 9.7 分钟）
- 本机 e2e：`node tools/local/e2e.mjs c-logoname318 42930 tests/46a-a11y.spec.ts:365 tests/33d-i18n.spec.ts:214`，4 passed（`e2e-local-excerpt.txt`）。没有用 `--gpu`：这几条只断言 DOM 语义，不读帧率。
- check：`npm run check`，退出码 0（代码提交 `4de7e8ab4`）。末尾 20 行见 `check-tail-20.txt`。
- 受影响面：读屏名就是 aria-label 的值，不改 DOM 结构、焦点、点击与交接。别的 spec 用 `menu-logo` / `shared-logo` 定位，但没有一条断言 logo 的名字（`git grep` 里没有 logo 名字的 `toHaveAccessibleName`，也没有 `aria-label` 断言指向 logo，除 43d:226 的选歌页 owner）。全仓回归留给 leader 在远端跑；本段只跑上面三份文件与 05b:621。

## check 结果

`npm run check` 退出码 0。关键行：`svelte-check`：1590 files，0 errors，0 warnings；`test:unit`：9599 个，pass 9598，fail 0，skip 1（真实社区谱面用例，默认跳过，需要 `OW_NET_FIXTURES=1`，存量，与本段无关）；`test:tools`：9/9。交付前在同一代码树上复跑一次，退出码 0，计数相同。并入集成分支 `03fb9cce2` 后（提交 `4bab71344`）再复跑一次：退出码 0；`svelte-check` 1590 files，0 errors，0 warnings；`test:unit` 9600 个，pass 9599，fail 0，skip 1（同上），比并入前多的 1 个是 316 新增的 consistency 用例；`test:tools` 9/9。末尾 20 行见 `check-tail-20-merged.txt`。

## impeccable（`detect --json`）

- `MenuLogo.svelte`、`SharedLogo.svelte`：`[]`（`impeccable-MenuLogo.json`、`impeccable-SharedLogo.json`）
- `src/i18n/strings/menu.ts`、`src/i18n/locales/{zh,ja,ko}/menu.ts`：`[]`（`impeccable-src_i18n_*.json`）。这四个是纯字符串文件，检测器对它们没有可判的标记，`[]` 不代表译文好坏；译文按字面逐条核对过。

## 截图三轮：不适用

改动是 aria-label 与读屏字符串，画面、版式、动效均不变，用户看不见。票面「用户看得到的改动走截图三轮」的条件不满足，没有截图。

## 其他

- 没有调用 `tdd` skill：改动是字符串替换，先红后绿按步骤手做（先红提交、远端 4 红、改后提交、远端与本机绿）。如果 leader 要求形式上调用，补做。
- 票面 Status 未改（仍是 `ready-for-agent`），按 brief 留给 leader 关票。

## 范围外发现

1. 票面验收 grep 有两个问题：
   - 原 pattern 写的是 `osu!ロゴ`（无空格），漏掉 ja 的 `osu! ロゴ`，即 `src/i18n/locales/ja/menu.ts:6`，改前即如此。
   - 原 pattern 按字面还会命中 4 行官方对象的注释（`MainMenu.svelte:940`、`:1030`，`introTimeline.ts:72`，`songSelectScrollInput.ts:13`），所以「grep 为 0」不可能达成。建议验收改成引号内字面量那一条（改后为 0），或把这 4 行列为例外。
2. 没有其他发现。

## 证据目录 `c-logoname318/`

- `grep-brief-pattern-after.txt`：票面 pattern 改后，4 行注释
- `grep-quoted-literal-before-be1fab654.txt`、`grep-quoted-literal-after.txt`：引号内字面量，改前 7 行，改后 0 行
- `red-remote-c-logoname318-red-1.txt`：远端先红
- `green-remote-c-logoname318-green-1.txt`：远端改后
- `full-remote-c-logoname318-full-1.txt`：远端改后整文件回归
- `e2e-local-excerpt.txt`：本机 e2e
- `impeccable-*.json`：6 份检测输出
- `check-tail-20.txt`：`npm run check` 末尾 20 行（改前代码提交 `4de7e8ab4` 的树）
- `check-tail-20-merged.txt`：并入集成分支后 `4bab71344` 的 `npm run check` 末尾 20 行
- `full-remote-c-logoname318-merged-1.txt`：并入后远端整文件回归（47 passed）
