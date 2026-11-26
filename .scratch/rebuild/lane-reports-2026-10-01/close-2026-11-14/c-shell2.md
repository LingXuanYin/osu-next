# c-shell2：132 点唱机进度条与播放列表开关、130 44e K1 远端红

分支 `impl/c-shell2`，起点 2e9eadbc。证据在同名子目录 `c-shell2/`（`132/`、`130/`），临时分支 `tmp/c-shell2-*` 只用来投远端，不并入。

## 132 点唱机浮层补进度条和播放列表开关：做了

### 核对
brief 的说法与官方一致：`NowPlayingOverlay.cs:46,52,195,205`。读的官方源：`NowPlayingOverlay.cs`、`PlaylistOverlay.cs`、`Playlist.cs`、`PlaylistItem.cs`、`ProgressBar.cs`（osu）、`SliderBar.cs`（osu-framework `pinned-framework-2026.629.0`）、`MusicController.SeekTo`。
当前代码没有这两个控件，队列常驻显示（官方是列表钮开合、默认收着），所以「默认收着」是行为改变，连带改了 6 份存量 spec（见下）。

### 做了什么
- `src/shell/jukeboxProgress.ts`（新，纯函数 + `SeekGate`）：指针比例、填充比例、键盘步长 = 总长 / 20、10 单位的点击/拖动分界与「竖向位移更大放弃」、`onSeek` 40 ms 节流与 `onCommit` 去重（`NowPlayingOverlay.cs:227-248`）。
- `src/shell/jukebox.ts`：新增 `currentLengthMs()`、`seekTo(ms)`（带官方 `MusicController.SeekTo` 的 `AllowTrackControl` 守卫，选中被锁不挡），`JukeboxAudioHost` 的元素接口加 `duration`。
- `src/shell/JukeboxPopover.svelte`：
  - 进度条：贴播放器底边，高 5、悬停 10（500 ms OutQuint），底 #cc6600 50%、填充 #ffcc22，scaleX 逐帧推进；点击 seek、拖动期间读数跟指针、松手提交；键盘左右键只在指针停在条上或条有焦点时生效（`role=slider`，有 aria 值）。
  - 播放列表：默认收着；右下列表钮（Bars 图标）开合，展开高度 0 → min(…, 510·s1) 600 OutQuint + 透明 0 → 1 600 OutQuint，收起高度 → 0 600 OutQuint + 透明 → 0 600 线性，走完才撤；开着时列表钮变黄（200 ms）；行高 20、标题 + 艺术家（14 粗体 #999）、当前曲目那行变黄（100 ms）；浮层收起再弹出，列表状态保留；选中被锁 / 不允许控制音轨时收起列表并禁用列表钮（沿用 38g 的锁）。
  - i18n：`shell.jukebox.playlist`、`shell.jukebox.seek`（en / zh / ja / ko）。
- 存量 spec 随「列表默认收着」改：新增 `tests/helpers/jukeboxPlaylist.ts`（`openJukeboxPlaylist`，展开并等高度停稳）；`05b-main-menu-overlay-gating`（队列滚动用例：队列 14 → 40 首，14 行 × 20 已不够溢出 510 高的列表）、`05b-menu-bootstrap-pick`（行文字现在带艺术家，改读 `jukebox-queue-item-title`）、`43m-c-global-selection`、`shell-toolbar-jukebox`（2 处）、`38g`（锁定态加「整个播放列表收起 + 列表钮禁用」，解锁态先点开；前置里列表开着，锁定后看到它收起才算证明了 `playlist?.Hide()`）。

### 先红
- 单测：`jukeboxProgress.test.mts`（7 条）与 `jukebox.test.mts` 新增 3 条，实现前红（模块不存在 / 方法不存在）。
- e2e：`tests/132-jukebox-progress-playlist.spec.ts`（7 条 + 3 条只在设了 `OW_132_SHOT_DIR` 时跑的视觉取证）。在 2e9eadbc + 只加 spec 与 helper 上远端跑（`360560d4`，标签 `c-shell2-132-red`）：7 条全红（`jukebox-progress` 不存在，等到 150 s 用例超时）。证据 `132/_c-shell2-132-red-1.txt`。

### 改后
- 远端 `c-shell2-132-b`（`d0e50add`，×3）：21/21 绿。第一轮（`c-shell2-132-a`）2 条红，是我测试写错，不是产品：① 拖动用例以为「轨道在指针处前进」，实际官方节流（40 ms）会吞掉拖动尾段、最后一个目标到松手才 seek，所以轨道比指针慢；改成断言「读数停在指针处不动、同一段时间轨道在前进」；② 队列顺序按库存储序，不是导入序，改成不依赖顺序。
- 单测：`npm run check` 退出 0，9553/9553（尾 20 行 `132/check-tail.txt`）。
- 动效采样（远端，60 Hz 左右，读数 JSON 在门禁拉回的 `OW_ARTIFACT_DIR/118/`）：进度条悬停长高 / 收回、列表展开 / 收起的高度与透明度，对官方缓动的最大误差 ≤ 6%（断言阈值），起点偏移在 `fitCurve` 容差内。
- 截图三轮（DPR 2，本机 `--gpu`，`132/shots-dpr2/` 是第二轮，1280×720 / 1920×1080 / 800×600 各一张条悬停 + 一张列表开着）：第一轮发现「导入完成」通知卡盖住浮层标题，是取证用例没等通知收走（产品行为，通知本来就在那个位置），取证用例加了 8 s 等待；第二轮三个视口：条 5/10 高、黄 / 暗橙底、列表钮开着变黄、当前行黄且艺术家被乘成 #997a14、列表底沿在 800×600 也完整落在窗口内；第三轮再看 1920 的条悬停图，确认条高、填充、光标。肉眼看不出问题。
- impeccable：`detect --json` 对 `JukeboxPopover.svelte` 输出 `[]`（只跑了静态模式，`132/impeccable-detect.json`）。

### 与官方不同的取舍
- 列表终高多扣一个工具栏高（`min(100dvh − 工具栏 − 160·s1, 510·s1)`；官方是 `Parent.DrawHeight − 30 − 130` 与 510 取小，工具栏在时列表底沿会落到窗口外 40 单位，最后几行点不到）。
- 过长的标题 / 艺术家用省略号，没做官方的 `MarqueeContainer` 滚动（顶部标题和列表行都是）。
- 播放 / 暂停 / 上一首 / 下一首 / 随机仍是 118 留下的文字钮，列表钮放在右侧与随机钮对称，用的是官方的 Bars 图标，没把整排改成图标（不在本票范围）。
- 空队列时列表里显示「播放列表是空的」（官方是空面板），原有文案保留。
- 选中点击当前曲目：`jukebox.play(id)` 重新开始该曲，与官方 `ItemSelected`「同一首 → Seek(0)」等价。

### 受影响的 spec 面
`05b-main-menu-overlay-gating`、`05b-menu-bootstrap-pick`、`43m-c-global-selection`、`shell-toolbar-jukebox`、`38g`、`44e`（J1）、`118-shell-overlays`（A-07）、`44a`、`38c`、`43s`、`28b-2`、`38f`、`05b-marquee-next-track`、`33a-i18n`、`46f-icon-fonts`、新增 `132`。远端回归结果见文末。

## 130 44e K1 在 16497609 远端红：核对不成立（已被 <pruned> 修掉），跳过

### 核对
- 失败现场（`130/original-red-error-context.md`）：键位子面板的搜索框里是 `xx`，「没有匹配的键位」，冲突框没出现：点击没落在按键槽上，`x` 键被打进了搜索框。不是产品把 `x` 吞了。
- `<pruned>`（118 的远端回归跟进，在 130 开票时已经在集成分支上，不是 16497609 的祖先）已经把 44e 的 `hoverOver` 改成「先等控件停稳（相隔 100 ms 两次包围盒相同）再移指针」，提交信息明写「K1 在 16497609 的基线上也偶发红」。130 的「原因还没查」是在这个修复之前写的。
- 集成分支当前的 K1（现在在 `:502`）远端 ×10：10/10 绿（`130/c-shell2-k1-head-1.txt`）。16497609 上的 K1（`:482`）远端 ×10 也是 10/10 绿，所以是低概率偶发，不是稳定红。

### 因果证据（让偶发变成确定）
在 K1 里 `openSettings` 之后用 CDP `Animation.setPlaybackRate = 0.25` 把滑入放慢 4 倍（等于一台慢机器），远端各 ×3：
- 16497609 的 spec（`4ba9f0e8`）：2/3 红，同一个错 `keybinds-conflict-dialog not visible`（`130/c-shell2-k1-base-cdp-1.txt`）；
- 加上 <pruned> 的 spec 改动（`7ac797e5`）：3/3 绿（`130/c-shell2-k1-fix-cdp-1.txt`）。
- 另试过把页面里所有 `Element.animate` 放慢 4 倍：基线上不红（该处 16497609 时的子面板还不是 WAAPI，是 CSS 过渡），不作为证据，文件留在 `130/` 里。

### 处置
测试缺陷、已修、不动代码。「先红」= 上面的慢机探针（临时分支，不入库）。没有改任何文件，只留证据。

## 回归
远端 `c-shell2-reg-a`（`1b4ae5ec` = 本段代码，16 份受影响 spec）：共 190 条里 188 过、3 skip（视觉取证）、2 红，两条红在起点 2e9eadbc 上同样红，不是本段引入：
- `38c-jukebox-next-plays.spec.ts:337`、`43s-songselect-return-jukebox.spec.ts:186`（①b）。错误都是前置「进入游玩时点唱机的加载必须还被拖在窗口里，否则测的不是加载窗口」。
- 对照：`c-shell2-flaky-base`（2e9eadbc）×5 与 `c-shell2-flaky-head`（1b4ae5ec）×5，两条用例两边都是 10/10 红、错误逐字相同（`gate/c-shell2-flaky-*-1.log`）。是 38e 加载窗口夹具的时序前提在远端不再成立（开始游玩时那次 IndexedDB 读已经不在 4 s 窗口里被拖住了），原因没有查，范围外，见返回里的范围外发现。

## 范围外发现
- 官方 `NowPlayingOverlay.DragContainer`（`NowPlayingOverlay.cs:501-523`）：整个浮层可拖动，橡皮筋位移（距离 ^0.7 衰减）、松手 800 ms OutElastic 回原位。本仓没有。
- 官方浮层顶部标题与艺术家是 `MarqueeContainer`（`:112-143`），过长文字横向滚动；本仓是省略号。
- 官方背景是当前谱面的背景图（`Background`，灰 150、底部 55 高黑 50% 遮罩，换曲时左右滑动 500 ms OutCubic，`:460-499`）；本仓播放器是纯色底。
