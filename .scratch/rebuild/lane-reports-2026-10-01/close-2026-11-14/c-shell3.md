# c-shell3 报告（票 84、89、108、111、112、148）

分支 `impl/c-shell3`，基线集成分支 `rebuild/lanes-2026-10-01`；收尾前已合入集成分支 `06112560`（合并提交 `77727cab`，无冲突）。

## 结论

六张票全部完成，没有跳过的票，没有一张被判「简报不实」。合并后 `set -o pipefail; npm run check` 退出码 0，单测 9656/9656（末 20 行见 `c-shell3/check-tail.txt`）。

| 票 | 处置 | 先红 | 改后 |
| --- | --- | --- | --- |
| 84 OSD 提示条按 s1 等比 | 完成 | `b50d34ff`：`tests/84-osd-scale.spec.ts`，改前几何 / 字号与官方单位数 × s1 不符 | `12b390af`；本机 1 passed；四个视口 ±1 px |
| 89 设置页收起态侧栏分区名折行 | 完成 | `<pruned>`：`32d` E6a2（en/zh/ja）；远端 `c-shell3-89-red-1`：1 failed / 2 passed | `<pruned>` |
| 108 故事板 UseSkinSprites 皮肤图 MIME | 完成 | `7fff31a8`：skinSpriteSource / textureCache 单测 + `37c` e2e；红在 data URI 带 `image/svg+xml` 时被当 PNG 解码失败 | `f33fe627`；e2e 判据两次修正（`07dc134e`、`ff33a14e`），见下 |
| 111 applyImportedSkin 过期说法与测试桩清理 | 完成（清理型，不改行为，无先红） | 不适用 | `c7f31fc7`：核实 `applyImportedSkin` 生产代码零调用点；注释改写、两个渲染器测试套件去掉无用 IndexedDB 桩；973 条相关单测全绿 |
| 112 频谱环死区 | 完成 | `f1ff85ad`：`logoVisualiser` 单测（低于死区的条长度当 0，仍占索引位） | `c413e26c`（LogoVisualisation.cs:211） |
| 148 点唱机浮层三项 | 完成 | `82118e0f` 单测（rubberBand / marqueeTimeline / backgroundSlide）；`ff2dd287` e2e 拖动用例；全红现场 `ab37f263`：远端 5 failed / 2 passed | `37247b08` 起；跑马灯、e2e 修正若干（`afb4ae49`、`947dabcb`、`41b38214`、`9897e1c7`、`58f4b38a`、`639f1d2b`） |

## 各票要点

- **84**：`OnScreenDisplay.svelte` 里所有 CSS 长度改成 `calc(var(--s1) * N)`，N 取 OnScreenDisplay.cs / Toast.cs / TrackedSettingToast.cs 的单位数。
- **89**：`.settings-nav-item` 去掉 `overflow-wrap: anywhere`（只对 zh / ja / ko 保留）；收起态内边距与字号收窄，游玩页侧栏不再溢出 5 px。
- **108**：`SkinSpriteTexture` 带上 `mime`，`textureCache` 按 data URI 自带的 MIME 解码。e2e 像素判据先后用过绝对亮度和相对背景变亮，都被游玩压暗的背景和深色中性的内置 hitcircle 推翻，最终取「与远处背景的绝对差 > 10」。
- **112**：`const length = a < AMPLITUDE_DEAD_ZONE ? 0 : maxLength * a`，条数与索引不变。
- **148**：三项官方行为——整体橡皮筋拖动（NowPlayingOverlay.cs:112-143、:357-425）、跑马灯（MarqueeContainer.cs + PlaylistItem.cs）、播放器背景随换曲滑动（NowPlayingOverlay.cs:460-523）；新增 `src/shell/Marquee.svelte`、`jukeboxOverlayMotion.ts`、`officialEasing.outCubic`。跑马灯量布局宽用内联文字壳的 `offsetWidth`（不受浮层进场 scale 0.9→1 影响，也不受块级 scrollWidth 取整影响）。

## 回归

- 远端 4090：`c-shell3-148-green-6`（`41b38214`：148 + 132 + shell-toolbar-jukebox + 118 + 05b x3 + 38g + 33a）3 skipped / 105 passed，退出码 0。
- 合并后整段回归 `c-shell3-final-1`（`77727cab`）：22 个 spec 三块全绿：131 passed / 102 passed + 3 skipped / 38 passed，共 271 passed、0 failed（`remote-c-shell3-final-1.txt`）。含修正后的 108 e2e、148 全部、84、32d E6a2。
- 108 的 `37c` 在 `41b38214` 上只红 108 像素判据一条（`remote-c-shell3-108-green-3.txt`），判据修正（`ff33a14e`）后 final-1 里转绿。
- 本机无关红（改前后相同）：`38c:337`、`43s-…:186` ①b 在基线 `85e7beeb` 上同样红（`remote-c-shell3-flake-base-2.txt`：6 failed / 3 passed，与我分支一致）；`47s-cinema:103` 读回像素偶发，head 重跑 3/3 过。已知本机环境红 `42-confirm-dialog` 按住时长，忽略。

## 界面检查

- impeccable `detect --json`：`OnScreenDisplay.svelte`、`SettingsScreen.svelte`、`Marquee.svelte`、`JukeboxPopover.svelte` 结果（`impeccable-*.json`）均为 `[]`（`Marquee`、`JukeboxPopover` 在最后一次改动后重跑）。早先 SettingsScreen 的 bounce-easing 提示是官方 OutElasticHalf（SidebarIconButton.cs:124-125），保留。
- 三轮截图均亲眼看过：`shots/` 里 84（OSD，1024x768 与 390x844）、89（收起态侧栏 en/ja）、148（换曲滑动中途、稳态、拖动、播放列表悬停行、窄屏跑马灯、1920 视口）。148 的 bg-marquee 张里有导入完成的通知压在浮层上，是截图脚本的时机，非产品问题（e2e 里等通知收掉后才开浮层）。

## 影响面（spec）

84-osd-scale、32d（E6、E6a2）、37c、148、32b、32c、33c、38f、44e、48j、39l、123、49y、36b、05b-menu-kiai-visualiser、05b-marquee-next-track、05b-main-menu-overlay-gating、132、118、38g、33a、shell-toolbar-jukebox。

## 旁支

- 点歌曲选择页详情楔形里的标题文字，会把标题写进搜索框并筛掉队列（e2e 因此改点 `beatmap-set` 行）。官方 SongSelect 详情标题可点击是搜索，这里与官方同向，只记一笔：用户容易误触。证据：`tests/148-jukebox-overlay-parity.spec.ts` 选集合的注释。
- 导入完成通知会盖在点唱机浮层上并吃指针事件（`148` e2e 需等通知收掉）。官方 toast 同样是覆盖层，未判为缺陷。
- 远端 `38c:337`、`43s:186` ①b 在基线上同样红（加载窗口时序类用例）；`47s-cinema:103` 像素读回偶发（47d 同类）。
- 远端占位锁 15:20 前后被别的段误删，几个任务以退出码 6 结束，已重排队。
- 本地临时分支 `tmp/c-shell3-148-red` 留有 148 全红现场提交 `ab37f263`（红证据来源），合并不要带它。
