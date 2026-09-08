# 02: 测试地基：音轨时基的唯一收口点与页面错误收集器

**What to build:** 建立判定类测试的**唯一**时间参照点，以及所有打开页面的测试都必须使用的错误收集器。

**这是预备（prefactor），不是功能**：归档有 **7 份各自独立的**音轨时间捕获拷贝，且**全都是错的**
——它们还原的是**未修正的 buffer 位置**，而判定读的时钟已减去 `totalOffsetMs`，两者差一整个 offset
（headless 环境实测 `outputLatency` 64ms）。后果是 93 个 mania 判定**全部偏早、均值 −41.9ms**，
长期被误读成判定逻辑的 bug。先把这件事做对，后面每一张判定票才有可信的红绿。

**形状**：一处（且只有一处）把「墙钟时间戳 → 判定读到的音轨时间」算清楚的代码，供全部判定类测试共享。
做成时钟的测试专用访问器还是独立 helper 由你定，但**必须只有一份**，且必须与「现在几点」的权威说
同一个参照系。

**同时交付**：页面错误收集器 helper。spec 要求**凡是打开页面的测试都必须收集 console error /
pageerror 并断言为空**（归档 22 个开页面的 spec 里只有 16 个装了收集器，这个缺口不再重演）。

参照 [spec](../spec.md)。官方参照树 `$OW_REF_ROOT/osu` 已 detached 在 `b11b274d`，**必须只读**（并发时任何 `git checkout`/`switch`/`reset`/`stash` 都会把树从其他 agent 脚下抽走；用 `git show pinned-b11b274d:<path>`）。归档实现在 tag `archive/2026-09-06/restart-baseline`（= `bd291d0`），要搬运时用 `git show <tag>:<path>` 取——**每次搬运都必须是显式决定**。

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] 存在唯一一处音轨时间还原逻辑；全仓 grep 不到第二份等价实现
- [ ] 有一条测试直接验证该还原：给定已知的 offset 与 buffer 位置，还原值等于时钟对外读数
- [ ] 页面错误收集器 helper 可用，且已在 01 的烟雾测试上接入
- [ ] `npm run check` 与 `npx playwright test` 通过
