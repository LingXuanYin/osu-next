# 05b 核实（第 7 轮，收口核实，针对修复轮 8 + 9）——核实方写报告文件被拦，leader 从其本机草稿 .tmp/v-05b-r7-work/report-draft.txt 原样落盘；JSON 见同目录 verdict.json

# 05b 核实（第 7 轮，收口核实）（独立对抗核实方 opus，2026-09-26，针对「修复轮 8」「修复轮 9」）

范围：
- overlay 与道文件一致（manifest overlayFiles=48，不含 Gameplay.svelte）；纯 HEAD 槽 overlay 为空。
- 05b 最晚改动：tests/05b-menu-kiai-visualiser.spec.ts 15:50:31（src 最晚 LogoVisualiser.svelte 14:54:57）；我的全部云端运行在 17:0x 之后。
- HEAD：基线、变异、探针、回归面在 b73afce 上跑；压力开跑前 HEAD 已前进到 8651459（24c 关闭，动了 src/modes/osu 与 Gameplay.svelte，不在 05b overlay 里），压力在 8651459 上跑。
- 本机 src / tests 一个字节没改；变异只在服务器槽位副本里 sed，逐个备份、还原。
- 磁盘：同时最多 3 槽（v-05b-r7、v-05b-r7h，外加 v-05b-r7s 轮流给变异和探针用）；每批开跑前查 df（4.9–6.3G）。

## 结论（verdict = defects，canClose = false）

修复轮 8 / 9 的主体都成立，几何、条宽、不透明度、右键 / 中键 / 标志复位 / Alt 滚轮 / 焦点陷阱都实测对了。各自的拔线都精确红；两种构建基线全绿；回归面与 gen A/B 干净；6 道并发 × 3 轮 18/18 零红。

挡关票的是一处本轮新引入的生产缺陷：
- 🟠 **浮层打开时，连浮层自己的播放队列也滚不动了**。Toolbar.svelte:235-239 在 window 捕获阶段对所有滚轮 preventDefault，没有排除浮层内部。
- 实测：14 首曲目时队列 scrollHeight 362、clientHeight 160，鼠标在队列上滚 300，scrollTop 仍是 0。
- 官方：NowPlayingOverlay 的播放列表是 OsuScrollContainer（Overlays/Music/Playlist.cs:25）。子节点先于 OsuFocusedOverlayContainer.OnScroll 收到滚轮，所以浮层里的列表照样能滚，被吃掉的只是浮层外面的滚轮。
- 改法：handleWheelCapture 里目标在 anchorEl 内就直接返回；如需防止滚到头后带动背后页面，给 .queue 加 overscroll-behavior: contain。再补一条「队列可滚」端到端并拔线。

## 一、频谱环几何（轮 8 条目 1 / 2）——✅（附一处代理值口径 🟡）
- 屏幕像素实测（p12，getScreenCTM，预测先落盘 predictions-p12.txt）：
  - SVG 缩放 1.000（用户单位 = CSS 像素）。
  - 主菜单 D=200：根部 100.0px = 球半径；非 kiai 最长条 65.22 → 尖端 165.22px；kiai 130.43 → 230.43px。两者都等于 100 + (600/460)·200·amp，比值 2.0。
  - 选歌页 D=48：根部 24.0px。
- 官方 size 取的是哪个尺寸（OsuLogo.cs:159-177）：
  - logoBeatContainer 按 logo 贴图（尺寸记为 S）自动撑开；
  - visualizer 是 RelativeSizeAxes、Size = SCALE_ADJUST(0.94)，所以 size = 0.94·S；
  - 粉色彩球 logoContainer 也是 Scale = SCALE_ADJUST，直径同为 0.94·S。
  - 所以官方 size = 彩球直径。本仓的 D 取球的直径，根部落在球边缘、条宽也按 D 算，两者一致 ✅。
- 🟡 口径不一致（观察）：BAR_RATIO = 600/460 借的是 IntroSequence.logo_size（:21「460 //todo: this should probably be 480」）。这个值对应的是整个 logo S，不是 0.94·S。若按同一口径，条长比应是 600/(0.94·460) = 1.388（S 取 480 则是 1.330），本仓用 1.304，条形偏短约 2–6%。S 取决于版权贴图，无法定值；只影响条长，不影响根部和条宽。
- 拔线（整份 kiai spec，16 条）：
  - MutCss（盒子 200% 改 60%）⇒ :342、:371、:442、:461 红，12 绿。条宽用例也红，因为它同样依赖缩放，属正当的共享依赖。
  - 我补的 MutViewBox（改回修复前 1.804D 的 viewBox）⇒ 同样 4 条红、12 绿，第 6 轮那个旧缺陷现在有守护了。

## 二、不透明度与加法混合（轮 8 条目 3）——主菜单 ✅；选歌页小 logo 🟡
- 计算值：svg opacity 0.5、plus-lighter；rect opacity 0.2、plus-lighter、白色。
- 主菜单原位实测（p12 BLEND）：无曲目时手动设置 0° 槽上 5 轮条形的高度 150/130/110/90/70，在 r = 160/180/200/220/240 处分别叠 k = 5/4/3/2/1 根；有条 / 无条两张截图逐像素相减（x = 639 与 640 两列，三通道一致）。

  | k | 实测增量 | 官方加法 25.5k | 普通 alpha 饱和曲线 |
  | --- | --- | --- | --- |
  | 1 | 26 | 25.5 | 25.5 |
  | 2 | 51 | 51 | 45.9 |
  | 3 | 77 | 76.5 | 62.2 |
  | 4 | 101 | 102 | 75.3 |
  | 5 | 126 | 127.5 | 85.7 |

  与官方逐位吻合。每根 25.5 = 255 × 0.2（transparent_white）× 0.5（visualizer_default_alpha）。
- 🟡 选歌页小 logo（p13 同法，D=48，k=5..1）：两列像素增量之和为 84/70/54/36/18。
  - 按「组内线性相加、再普通 alpha 叠到背景」预测（覆盖率 0.754）为 85.6/69.7/53.2/35.6/17.9，全部吻合在 ±1.6 以内；
  - 按官方加法预测应为 96/77/58/38.5/19.2。
  - 说明选歌页里组内求和是对的，但对外那层没有做成 additive（背景约 18–28 时，每根暗约 2–3 个色阶）。我在 body 层做的克隆对照（固定定位灰底盒子）也是同样的非 additive。
  - 所以 LogoVisualiser.svelte 注释里「两层都挂，最终结果精确对齐官方」只在主菜单成立（那里 SVG 与菜单背景同处 main-menu 的 isolation 组内）。背景很暗时肉眼看不出差别，列为次要。

## 三、条宽（轮 9）——✅
- 实测：大 logo 3.1415px（200 × 0.0157073）、小 logo 0.754px（48 × 0.0157073）。宽边中点到径向线的垂直距离 0.0000px，条形以根部为中心横向居中，与官方 :222 bottomOffset 一致。
- 拔线 MutBarWidth（改回 x = -2.5、width = 5）：
  - 第一次 ⇒ :442、:461 红，另有 :371 红（kiai 尖端只量到非 kiai 的 64.73，与条宽无关）；
  - 原样重跑 ⇒ 只有 :442、:461 红，14 绿。
  - 两次都记下：:371 在高负载下偶发量到非 kiai 值，疑为 seek 与起播的竞态。压力 3 轮 × 4 道里它没有再红。
- 0.75px 的观感：
  - 1x 截图（small-logo-select.png）里是一圈很淡的细刺；
  - 2x 截图（small-logo-2x.png）是一圈清楚的发丝状放射线，从球边缘长出。
  - 官方 DrawQuad 传了按 1 屏幕像素算的 inflation（LogoVisualisation.cs:202 / :240）做边缘平滑，亚像素条同样表现为约 1px 的淡线，与浏览器的抗锯齿方向一致。判断：可接受，不另开缺陷。

## 四、浮层输入（轮 8 条目 4）——逐条对照官方
- 任意键外部按下抬起关闭 ✅。官方 OsuFocusedOverlayContainer.cs:78-90 的 OnMouseDown / OnMouseUp 不看是哪个键，任何键都关。
  - 实测：真实右键 ⇒ 关闭，且 contextmenu 被 preventDefault。
  - 合成两种顺序（down→contextmenu→up、down→up→contextmenu）⇒ 都关闭，与顺序无关 ✅。
  - 中键在外 ⇒ 关；中键外按内抬 ⇒ 不关 ✅。
  - 🟡 右键「外按、contextmenu 落在外、内抬」（Linux / macOS 在按下时就发 contextmenu）⇒ 本仓关闭；官方抬起在里面就不关。Windows 的顺序（contextmenu 落在里面）下本仓不关、与官方一致。
- 标志每次复位 ✅。官方 closeOnMouseUp 每次按下重新赋值。本仓在 pointerdown 时清 upOutside，处理完 click / contextmenu 后两个都清；修复方的 4(b) 用例覆盖了这一点。
- 滚轮吃掉、Alt 例外 ✅。官方 OsuFocusedOverlayContainer.cs:93-99 OnScroll：「allow for controlling volume when alt is held」，Alt 时返回 false，否则 true。实测：浮层外滚轮不滚选歌列表（0）；按住 Alt 滚了 338px。但浮层自己的队列也被吃掉了，见结论。
- 焦点陷阱：官方没有 Tab 循环这回事。osu!framework 的 FocusedOverlayContainer 打开时请求焦点（RequestsFocus / AcceptsFocus），OsuFocusedOverlayContainer.cs:26 BlockNonPositionalInput = true 挡住下层的键盘输入，也就是「键盘到不了下面」。本仓用 Tab 圈在锚点内来近似这一点，属于 Web 适配，与官方不冲突。
  - 实测：Tab 顺序 toggle → shuffle → close → toggle 循环；首个元素上 Shift+Tab 到最后一个；从 BODY 按 Tab 回到第一个；Ctrl+T（全局动作）照常生效并关闭浮层 ✅。
- 拔线（整份 overlay-gating，27 条，我跑了 4 条）：MutRight ⇒ :589、MutMiddle ⇒ :624、MutWheel ⇒ :688、MutTrap ⇒ :741，各自只红这一条，26 绿。

## 五、视觉
- r11 predictions 12:26 早于 PNG 14:35；r12 predictions 15:17 早于 PNG 15:41 ✅。r11 的 1-non-kiai.png（那时条宽还是 5px，偏粗）、r12 的 2-song-select-bar-width.png 都看了，与 meta 数值一致。
- 我拍的一轮（.tmp/v-05b-r7-work/shots/r1/）：
  - big-nonkiai.png：条形从球边缘放射，半透明白，重叠处更亮；
  - big-kiai.png：条更长、更密，两侧喷泉；
  - small-logo-select.png / small-logo-2x.png 见三；
  - wheel-queue.png：浮层下压暗、队列被截断且滚不动。
  - 与官方观感一致：从球边缘放射、kiai 更长、半透明加法。

## 六、回归面
- 39c-catch：在「HEAD 测试 + 05b 的 navigation.ts + 05b overlay」上，HEAD 版整份 15 条里只有 :1090「刷新后皮肤仍生效」红（裸 page.reload() 后等 song-select）。副本只改两行（:33 import 加 reloadToSongSelect、:1096 换成 reloadToSongSelect）⇒ 15/15 全绿。结论：只因裸 reload。这一行在 8651459 上没变。
- ≥5 份非 05b spec（同配置，overlay）：smoke 1、results-screen 2、song-select-lastplayed-search 2、gameplay-pause-fail 5、32b-settings-reach-game 16，全绿。同一批里 HEAD 版的 local-scores:181、39b:618、39c-skin-manage 的 5 条红，全部是「裸 reload 后等 song-select / beatmap-row」，正好就是 05b 已在工作树改好的那几处。纯 HEAD 同一组 54/54。
- 两种构建基线：overlay 103/103（13.8m）；纯 HEAD 既有 6 份 51/51（2.7m）。
- 本机 npm run check EXIT 0：style-blocks 47 个文件 ok、svelte-check 1083 个文件 0 错 0 警告、tsc 通过、test:unit 1940/1940。
- changedExistingAssertions 两条都在报告里（E3(a) 改 .focus()、删除第 7 轮 >50px）；既有 spec 本两轮没有再动（mtime 均早于 09-25）✅。

## 七、提交时 leader 必须一起带上的跨道改动
1. 已在工作树、属 05b 的既有测试改动：
   - tests/helpers/navigation.ts（gotoSongSelect 兼容 Intro / 主菜单、reloadToSongSelect、clickToolbarHomeAndReachSongSelect）；
   - library-management.spec.ts（原 :142/:170/:283 三处 reload 与 N4 检查点）；
   - shell-toolbar-jukebox.spec.ts（:579）；
   - local-scores.spec.ts（原 :243）；
   - 39b-imported-skin-gameplay.spec.ts（原 :627）；
   - 39c-skin-manage.spec.ts（原 :144/:193/:235/:317/:389）。
   - 缺任何一处，HEAD 版会像上面那样红。
2. 还没改、属别道文件：tests/39c-catch-gameplay.spec.ts :33（import 加 reloadToSongSelect）与 :1096（page.reload() 换成 reloadToSongSelect(page)），两行，已实测够用。
3. 05b 自身：src/screens/menu/**、tests/05b-*.spec.ts、tests/helpers/menu05b.ts（未跟踪），以及 src/App.svelte、SongSelect.svelte、settings/**、shell/**。

## 八、关票条件逐条
| 条件 | 判定 |
| --- | --- |
| 票面验收 1–10，每个接线点有能证伪的端到端守护 | 成立（MutCss / MutViewBox / MutBarWidth / MutRight / MutMiddle / MutWheel / MutTrap 都精确红） |
| 浮层与工具栏键盘不被主菜单截走 | 成立 |
| gotoSongSelect / reloadToSongSelect 两头兼容 | 成立（纯 HEAD 54/54，overlay 上 05b 版全绿） |
| 两种构建上既有 spec 均绿 | 成立：overlay 103/103，纯 HEAD 51/51 |
| 同区域既有 spec 回归 | 成立：见六；非 05b 的红全部归因到裸 reload（已列清单）或 gen 超时（HEAD 同样红） |
| 并发下零假红 | 成立：每轮 6 道同时跑（4 道 overlay 各 103 条 + 2 道纯 HEAD 各 51 条）× 3 轮，18/18 次全过，零 failed、零 flaky（HEAD 8651459） |
| 视觉三态与设计稿 / 官方结构一致 | 成立 |
| 无新的生产缺陷 | ❌ 浮层队列滚轮被吃掉（轮 8 条目 4(c) 引入） |
| 本机 npm run check 0 红 | 成立 |

## 九、证据路径
- 基线：.tmp/v-05b-r7-work/logs/base-overlay.log、base-head.log。
- 变异：logs/mut-batch1.out、mut2.out、mut-*.log；脚本 scripts/cloud-mut-r7.sh。
- 探针：shots/p12.tmp.mjs、p13.tmp.mjs、predictions-p12.txt（先于运行）、shots/r1、shots/r2。
- 像素：scripts/blendstat.tmp.mjs、smallblend.tmp.mjs。
- 回归：logs/reg-ovl.log、reg-head.log、gen-ovl.log、gen-head.log；脚本 scripts/reg-r7.sh。
- 压力：logs/stress.out（逐道日志未拉回，见清理说明）；脚本 scripts/stress-r7.sh。
- check：logs/check.log。断点：notes.txt。
- 清理：v-05b-r7s 用完即删（两次）；v-05b-r7、v-05b-r7h 逐个远端清理后 rm -rf（r7h 的远端清理因 ssh 断连返回 255，rm 成功）；v-05b-r7-scripts 已删。复查 NONE_LEFT、无残留进程，df 余 6.3G。压力的逐道日志在 ssh 断连中没拉回，结果以服务器 stress.out 汇总为准（已拉回 logs/stress.out）。
