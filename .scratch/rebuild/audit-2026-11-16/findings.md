# UI/UX 模块级自查（2026-11-16，基准提交 3092b00f）

6 个审计员（opus xhigh）按模块查：元件级 DPR 2 截图、逐帧采样对照官方时长与缓动、本机 --gpu 帧间隔与性能 trace、交互边界脚本。只查不修。
证据文件在本机 `.tmp/audit-2026-11-16/<模块>/`（未入库）。leader 抽查了 A-01、A-02、B-01、C-01、C-02、E-01，代码与截图都对得上。

| 模块 | 高 | 中 | 低 | 合计 |
|---|---|---|---|---|
| A 主菜单与外壳 | 3 | 12 | 6 | 21 |
| B. 选歌页 | 2 | 7 | 4 | 13 |
| C. 游玩前后 | 4 | 4 | 3 | 11 |
| D. 游玩中 HUD 与四模式画面 | 0 | 5 | 1 | 6 |
| E. 设置抽屉、皮肤与导入 | 1 | 11 | 5 | 17 |
| F. 横向：动画流畅度与屏幕过渡时序 | 2 | 5 | 1 | 8 |

## A 主菜单与外壳（片头、首次运行向导、主菜单 logo/按钮行/跑马灯/提示条/背景、工具栏与点唱机、通知、OSD 与音量、确认对话框、全局光标、进出主菜单的转场与快捷键）

### A-01（高 · layout · 已证实）主菜单整块不随视口缩放：logo、按钮、搁板、提示条在 1920×1080 和 800×600 下都是同样的 px，旁边的工具栏却在等比缩放，大屏显得又小又空，小屏显得太挤，两者比例对不上

- **位置**：主菜单整屏（Initial 与展开两态）。src/screens/menu/menuLogoLayout.ts:14（MAIN_MENU_LOGO_DIAMETER = 200）；src/screens/menu/MainMenuButton.svelte:433（height: 100px）、:468（width: 160px）；src/screens/menu/MainMenu.svelte:1027（搁板 height: 100px）。主菜单下的文件都没有用 --s1。
- **官方**：osu.Game/OsuGame.cs:940 定 ScalingContainerTargetDrawSize = 1024×768；:1108 是 ScreenContainer = new ScalingContainer(ScalingMode.ExcludeOverlays)，:942 是外层 Everything。屏幕内容（含 MainMenu 的 logo、ButtonSystem、搁板、提示条）按 s1 = min(W/1024, H/768) 等比缩放。
- **实测**：A9 几何：在 1920×1080 下 --s1 = 1.40625、工具栏高 56.3；展开态 logo 100×100、按钮 160×100、搁板高 100、提示条 520×68，和 1024×768（s1 = 1）、800×600（s1 = 0.78125、工具栏 31.3）三档完全相同。按官方，1920×1080 应是按钮 225×141、搁板 141，800×600 应是 125×78。截图：1920 下菜单只占屏幕中间一小条；800 下工具栏字约 11px，菜单按钮字却是 16px。
- **复现**：视口分别设 1920×1080 和 800×600，DPR 1，冷启动到主菜单，对比 Initial 态，再点 logo 看展开态。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A9-geo-1920.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-geo-1024.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-geo-800.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-initial-1920.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-expanded-1920.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-initial-800.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-expanded-800.png`

### A-02（高 · ux-logic · 已证实）osu! logo 悬停、按下、拖动都没有任何反馈：官方悬停放大 1.1 并弹性回弹，按下缩到 0.9，拖动会橡皮筋式跟手

- **位置**：主菜单中央 logo。src/screens/menu/MenuLogo.svelte:84-98（button.menu-logo 没有悬停、按下、拖动的处理），:102-214（样式里也没有 :hover、:active）。
- **官方**：osu.Game/Screens/Menu/OsuLogo.cs:385-391，OnMouseDown 时 logoBounceContainer.ScaleTo(0.9, 1000, Out)；:393-398，OnMouseUp 时 ScaleTo(1, 500, OutElastic)；:416-422，OnHover 时 logoHoverContainer.ScaleTo(1.1, 500, OutElastic)；:424-427，OnHoverLost 时 ScaleTo(1, 500, OutElastic)；:438-454，拖动位移 = 偏移量 × len^0.6 / len，松开后 MoveTo(0, 800, OutElastic)。
- **实测**：A1 逐帧：鼠标移入停 900ms，按住停 900ms，按住拖出 +150/+40px 停 500ms，在外面松开。全程球的 rect 恒为 [540,260,200,200]，__owLogoFrame 直径恒 200、scale 恒 1，球与包裹层的 transform 恒为 none。远端 193 帧、本机 112 帧，没有一帧变化。
- **复现**：1280×720，冷启动到 Initial，鼠标移到 logo 上停 1s，按住 1s，再按住往右拖 150px。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-interaction.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A1-logo-interaction.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-rest.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-after-drag.png`

### A-03（高 · ux-logic · 已证实）Initial 态（只有 logo 的标题画面）工具栏常驻；展开时工具栏不会延迟滑入，Ctrl+T 收起和展开都是一帧瞬切

- **位置**：顶部工具栏。src/App.svelte:1621（hidden 只看 inGameplay、intro、toolbarHidden、restartToolbarHidden、offsetWizardOpen、firstRunState.open，不看主菜单 stage）；src/shell/Toolbar.svelte:415（{#if !hidden} 直接挂载、卸载，没有过渡）。
- **官方**：osu.Game/Screens/Menu/MainMenu.cs:56，HideOverlaysOnEnter = Buttons.State == Initial；ButtonSystem.cs:462-475，回到 Initial 时延迟 buttonArea.Alpha×150ms 后 Toolbar.Hide()；:488-505，从 Initial 展开 200ms 后（与 Impact 同时）Toolbar.Show()；Overlays/Toolbar/Toolbar.cs:287-298，PopIn 是 MoveToY(0, 500, OutQuint) + FadeIn(125, OutQuint)，PopOut 是 MoveToY(-H, 500, OutQuint)。
- **实测**：A7：片头结束、主菜单以 Initial 挂上的同一帧，工具栏就挂上了（3473ms 时 toolbar 0→1）；A1、A9 的 Initial 截图里工具栏都在。A2：展开全程工具栏 rect 不变，没有 200ms 后滑入。A4：Ctrl+T 后下一采样帧工具栏直接消失（643ms 时为 null），再按一次也是一帧出现（1561ms）。A8：关闭向导时，工具栏在 Esc 后 19ms 直接出现，而向导还在做 500ms 淡出。
- **复现**：冷启动看片头结束后的 Initial 画面；点 logo 展开，按 Esc 收起；按 Ctrl+T 两次。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A1-initial-full-1280.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-initial-1920.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A7-intro.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A2-expand-hover-collapse.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A4-toolbar.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A8-first-run.json`

### A-04（中 · animation-timing · 已证实）从选歌页返回主菜单的头几帧整屏发黑：主菜单背景被包在菜单里，跟着菜单从 0 淡入；选歌页又是瞬间卸掉的

- **位置**：选歌页按 Esc，或点工具栏「主菜单」回到主菜单时。src/screens/menu/MainMenu.svelte:821（style:opacity 接管整个 .menu-stage），:827-837（.mm-background 在 stage 里面），:751-772（返回进场的 rAF）；src/App.svelte:1554（选歌页立即卸载）。
- **官方**：MainMenu.cs:289-297 只对主菜单屏做 FadeIn(300, OutQuint)。背景 BackgroundScreenDefault 在独立的背景屏幕栈里，不跟着淡：选歌页背景退场是 BackgroundScreen.cs:72-80 的 FadeOut + MoveToX(50)（TRANSITION_LENGTH，OutExpo），默认背景回来是 :83-87 的 MoveToX(0, TRANSITION_LENGTH, OutExpo)。任何时刻都不会黑屏。
- **实测**：A11 定格（冻结交接时钟后按 Esc）：t=0 时选歌页已卸载（count 0），.menu-stage opacity 0，body 底色 rgb(14,14,17)，截图上除工具栏、通知、右下角正在退场的 logo 外整屏纯黑。t=40ms 时 opacity 0.51，t=100ms 时 0.87。A3 用真实时钟测：选歌页在 Esc 后第一个采样帧（31ms）就已经不在了。
- **复现**：1280×720，导入一份谱面，进选歌页，按 Esc（或点工具栏「主菜单」），看前 100ms。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A11-select-before-esc.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-resume-t000.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-resume-t040.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-resume-t100.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-freeze.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A3-exit-resume.json`

### A-05（中 · animation-timing · 已证实）确认对话框完全没有进出场动画（一帧出现、一帧消失），也不压暗主内容；框宽和警示环都只有官方等比尺寸的约 3/4 和 2/5

- **位置**：所有确认框（如选歌页删除谱面集、清成绩、设置页）。src/scores/ConfirmDialog.svelte:253-305（{#if open} 直接挂卸，没有 transition），:364-372（遮罩一次到位 0.6 黑），:374-381（宽 min(360px, …)），:391-394（环 40px）。
- **官方**：osu.Game/Overlays/Dialog/PopupDialog.cs:304-322，PopIn：content 从 0.7 ScaleTo(1, 750, OutElasticHalf) + FadeIn(500, OutQuint)，ring 从 20 ResizeTo(100, 750, OutQuint)，icon Delay(100) 后 ScaleTo(1, 750, OutQuint)；:324-334，PopOut：ScaleTo(0.7, 500, Out) + FadeOut(500, OutQuint)。DialogOverlay.cs:54 宽 500。主内容压暗：OsuFocusedOverlayContainer.cs:144 → OsuGame.cs:276-277 FadeColour(Gray 0.5, 500, OutQuint)。
- **实测**：A10：点删除钮后，对话框第一帧就是 opacity 1、transform none，遮罩一帧到 rgba(7,7,13,0.6)；按 Esc 后下一采样帧（41ms）整体消失；document.getAnimations() 计数开合前后基本不变（16→16/17）。1280×720 下对话框 360×333、警示环 40px；按官方等比应约 469 宽、环约 94。
- **复现**：进选歌页，导入一份谱面，打开删除谱面集的确认框，再按 Esc。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A10-confirm.json`；`<repo>/.tmp/audit-2026-11-16/A/remote2/A10-confirm.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A10-confirm-dialog.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A10-confirm-dialog-full.png`

### A-06（中 · animation-timing · 已证实）通知没有任何动效：新卡不滑入不淡入，旧卡被挤下去时一帧跳位，关闭一帧消失，托盘开合是瞬切

- **位置**：右上通知托盘与弹出卡片。src/shell/NotificationTray.svelte:202-226（{#each items} 没有 in:、out:、animate:）。
- **官方**：Overlays/Notifications/Notification.cs:257-267，LoadComplete 时 FadeInFromZero(200)，MainContent 从 DrawSize.X MoveToX(0, 500, OutQuint)，initialFlash FadeOutFromOne(2000, OutQuart)；:269-285，Close 时 FadeOut(100)（fling 时 600 In）。NotificationOverlayToastTray.cs:81-82，toastFlow LayoutDuration 150、OutQuart（其余卡片平滑让位）；:147-148，转入托盘时 MoveToOffset(400,0) + FadeOut 500 OutQuint。NotificationOverlay.cs:230-247，托盘 PopIn/PopOut 是 MoveToX 500 OutQuint 加淡入淡出。
- **实测**：A5：新卡第一帧 opacity 1、x 恒为 998.75，全段没有位移；插入第二条时旧卡 y 从 56 一帧跳到 161；点 ✓ 后 62ms 卡片已从 DOM 消失，其余卡片同一帧跳位；托盘开合在 34ms 内整块出现或消失。
- **复现**：1280×720，主菜单上连推 3 条通知（__owPushTestNotification），悬停一张，点它的 ✓，再点工具栏「通知」两次。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/remote1/A5-notifications.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A5-notifications.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A5-tray-3.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A5-tray-hover.png`

### A-07（中 · animation-timing · 已证实）点唱机浮层贴在左上按钮下面、宽 288px、只下移 8px 淡入，关闭时一帧卸掉（底下的压暗层却还在淡出）；官方是屏幕右上 400×130 的播放器，带弹性缩放进出

- **位置**：工具栏「点唱机」浮层。src/shell/JukeboxPopover.svelte:153-157（absolute、left:0、width 18rem），:172-183（jukebox-pop-in 动画：300ms、translateY(-0.5rem)，没有退场）；src/shell/Toolbar.svelte:437-439（{#if jukeboxOpen} 直接卸载）。
- **官方**：osu.Game/OsuGame.cs:1240-1244，NowPlayingOverlay 的 Anchor/Origin 都是 TopRight（右上角）；Overlays/NowPlayingOverlay.cs:38-43，宽 400、播放器高 130、进度条 10、margin 10；:289-300，PopIn 是 FadeIn(500, OutQuint) + ScaleTo(1, 500, OutElasticHalf)，PopOut 是 FadeOut(500, OutQuint) + ScaleTo(0.9, 500, OutQuint)。
- **实测**：A4：浮层左上贴在「点唱机」按钮下（模块截图），进场 300ms 位移 8px；按 Esc 或再点按钮关闭时，浮层在下一采样帧就不在 DOM 里，而 App.svelte 的 screen-dim 仍在走 500ms 淡出。本机打开浮层那一帧有 1 次掉帧（63ms）。
- **复现**：1280×720，主菜单点工具栏「点唱机」，再按 Esc。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A4-jukebox-popover.png`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A4-toolbar.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A4-toolbar.json`

### A-08（中 · ui-detail · 已证实）点 logo 的冲击环被裁在球里：变成一圈很粗的白色「甜甜圈」，而不是从球边向外扩散；涟漪也几乎全被裁掉

- **位置**：主菜单 logo，点击展开后约 200ms。src/screens/menu/MenuLogo.svelte:113-118（.menu-logo 设了 overflow:hidden + border-radius 50%），:94、:98（ripple 和 impact 是它的子元素），:206-214（impact 边框固定 10px，不随球径缩放），:167-176（ripple 是 2px 描边）。
- **官方**：OsuLogo.cs:172-179，被遮罩的只有 logoContainer（CircularContainer，Scale 0.94，Masking）；:133-148 的 rippleContainer（整张 logo 贴图的拷贝）和 :221-236 的 impactContainer 都在遮罩之外。BorderThickness 10 是 logo 的局部单位，会随 logo 的 0.5 倍一起缩小。:429-433，Impact 从 0.94（正好是可见球边）线性扩到 1.12，用时 250ms，FadeOutFromOne(250, In)。:325-329，ripple 从 1.02 扩到 1+0.04·amp，alpha 0.15·amp。
- **实测**：A11 定格：冲击环在点击后 220ms 开始（时机与官方 200ms 一致），此时 scale 0.954、alpha 0.99，球 100×100，环宽 10px，占半径的 20%，整圈落在球内，外面还露一圈粉边（见放大图）。scale 超过 1 的部分全被 overflow:hidden 裁掉，所以看不到向外扩散。ripple 是 2px 描边，scale 1.0066–1.036，超过约 1.02 就整圈被裁，只剩极细的内缘。
- **复现**：1280×720，Initial 态点 logo，看展开后 200–450ms 球的边缘（可用 __owHandoffClock 定格）。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A11-impact-f5.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/zoom/A11-impact-f5-x3.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-freeze.json`；`<repo>/.tmp/audit-2026-11-16/A/remote2/A11-freeze.json`

### A-09（中 · animation-timing · 已证实）logo 随节拍的「心跳」实际看不见：缩放写在一个空的透明层上，球本身从不随拍收缩；曲线也是对称余弦，不是官方的「快压慢弹」

- **位置**：主菜单 logo。src/screens/menu/MenuLogo.svelte:95（.menu-logo-pulse 是空 span），:141-162（只给它 transform，没有背景、边框、内容）；src/shell/beatSync.ts:75-77（beatPulse 是对称余弦）。
- **官方**：OsuLogo.cs:299，amplitudeAdjust = min(1, 0.4 + 最大振幅)；:321-323，logoBeatContainer（包着球和频谱环）先 ScaleTo(1-0.02·adj, 60, Out)，再 Then().ScaleTo(1, 2·beatLength, OutQuint)；:364-381，logoAmplitudeContainer 随振幅缩放。
- **实测**：A1：.menu-logo-pulse 的 childCount 0、背景 rgba(0,0,0,0)、border 0、无阴影、::before/::after 都是 none。它的 transform 每帧在 0.98–1.0 之间变（110 个不同值），但缩放的是一个透明层；同期球的 rect 恒为 200×200，logoFrame 的 scale 恒为 1。
- **复现**：1280×720，主菜单 Initial 态有曲目播放时，盯 logo 边缘几拍。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/remote1/A1-logo-interaction.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-interaction.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-rest.png`

### A-10（中 · ui-detail · 已证实）展开态按钮行的斜切按钮转角露出浅灰三角（浏览器默认按钮底色），「开始游玩」右下和「设置」左上各一块，三档视口都有

- **位置**：主菜单展开态的按钮行。src/screens/menu/MainMenuButton.svelte:428-444（.mm-button 没有重置 background，appearance 仍是 auto），:490-497（斜切的 .mm-button-fill 盖不满矩形）；src/app.css:1116（color-scheme: dark，所以 UA 按钮底是 rgb(107,107,107)）。
- **官方**：osu.Game/Screens/Menu/MainMenuButton.cs:104-110、:167-175：背景是 Shear 的遮罩容器，按钮本身没有矩形底色，斜边外面直接是搁板。
- **实测**：A13（远端 DOM）：两颗 .mm-button 的计算背景都是 rgb(107,107,107)；在 rect 的右下角和左上角往里 3px 做 elementFromPoint，命中的都是 button 本身。截图：「开始游玩」紫色斜边右下、「设置」灰色斜边左上各有一块比搁板亮的灰色楔形，1280、1920、1024、800 四张展开图都有（放大图可见）。
- **复现**：任意视口，点 logo 展开，看两颗按钮外侧的斜边。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/remote4/A13-wedge-corners.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/zoom/A2-row-right-edge-x3.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/zoom/A2-row-left-edge-x3.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A2-expanded-full-1280.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-expanded-800.png`

### A-11（中 · input · 已证实）Alt+Home（回主菜单）绑定了，设置里也能改，但按下去什么都不发生

- **位置**：全局快捷键。src/settings/keybinds.ts:294（home 绑定为 Alt+Home）；src/shell/globalHandlers.ts:80-121（处理表里没有 home）。
- **官方**：Input/Bindings/GlobalActionContainer.cs:99，Alt+Home 对应 GlobalAction.Home；Overlays/Toolbar/ToolbarHomeButton.cs:16，Hotkey = GlobalAction.Home；ToolbarButton.cs:194-200，OnPressed 触发 TriggerClick，等于点工具栏「主菜单」。
- **实测**：A12（本机与远端一致）：在选歌页按 Alt+Home，1.5s 后仍在选歌页（song-select 1 个，main-menu 0 个）。
- **复现**：进选歌页，按 Alt+Home。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A12-logic.json`；`<repo>/.tmp/audit-2026-11-16/A/remote3/A12-logic.json`

### A-12（中 · input · 已证实）展开态按钮没有字母热键：按 P 不进「开始游玩」，按 O 或 S 不开设置（老玩家习惯连按 P 进选歌）

- **位置**：主菜单展开态。src/screens/menu/MainMenu.svelte:356-398（handleStageKeydown 在 topLevel 只处理 Esc 和左右方向键）。
- **官方**：osu.Game/Screens/Menu/ButtonSystem.cs:112，设置按钮的 triggerKeys 是 Key.O、Key.S；:178，Play 的 triggerKeys 含 Key.P、Key.M。MainMenuButton 处于展开态时，OnKeyDown 命中 TriggerKeys 就触发。
- **实测**：A12（本机与远端一致）：展开态、焦点在 body 时按 p，1.5s 后仍是 topLevel，没进选歌页；按 o，设置没打开（settings 为 false）。
- **复现**：主菜单点 logo 展开，鼠标移开，按 P；再按 O。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A12-logic.json`；`<repo>/.tmp/audit-2026-11-16/A/remote3/A12-logic.json`

### A-13（中 · animation-timing · 已证实）片头节奏与官方不同：模式图标行是平滑放大（官方是踩拍瞬切 1→2→4 且间距骤收），lazer logo 是淡入放大后停住（官方先放大再 InQuint 收缩进 logo），欢迎文字字距不变

- **位置**：片头。src/screens/menu/introTimeline.ts、src/screens/menu/Intro.svelte。
- **官方**：IntroTriangles.cs:204-208，text_4 起欢迎文字 Spacing 从 5 线性加到 50（5000ms，字号 42 Light）；:216-231，模式图标行在 1450/1650/1850ms 瞬切 Scale 1/2/4 并瞬切 Spacing 200/30/10，外层 rulesetsScale 先 1000ms 到 0.8、再 1000ms 到 1.3；:233-240，lazer logo FadeIn 并 Scale 1.2，644ms 后用 InQuint 在 276ms 内缩到 0.4，外层同时 1.2→1.0（InQuad，920ms），Progress 0→1（logo 逐笔画出）；三角故障层 :212-213、:221 是瞬时出现和消失。
- **实测**：A7 本机逐帧：欢迎文字 letter-spacing 恒为 8px；三角层 1074–1167ms 淡入约 100ms，1480–1573ms 淡出约 100ms；模式图标行 1480ms 出现时 scale 0.8，1667–1855ms 线性放大 0.99→2，1886–2073ms 线性放大 2.3→4，column-gap 恒为 24px；lazer logo 在 2104ms 以 scale 0.75、opacity 0.39 出现，约 350ms 放大到 1、透明度到 1 后静止，到 3000ms 都没有收缩。
- **复现**：冷启动，看片头 0–3.0s。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A7-intro.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A7-intro.json`

### A-14（中 · ui-detail · 已证实）logo 球面只有一块渐变加「osu!」字样，没有三角纹，节拍也不会推动三角

- **位置**：主菜单 logo 球面。src/screens/menu/MenuLogo.svelte:84-98、:113-138（只有 linear-gradient(#ff66ab→#cc5289)）。仓内已有三角原语 src/shell/Triangles.svelte 与 triangles.ts。
- **官方**：OsuLogo.cs:181-199，colourAndTriangles 里是 TrianglesV2（Thickness 0.009、ScaleAdjust 3、SpawnRatio 1.4）；:346，每拍 Velocity += amplitudeAdjust × (kiai ? 6 : 3)；:375-379，用 Damp 回落到暂停速度。三角是代码绘制，不是受版权保护的贴图。
- **实测**：A1、A9 各视口截图：球面只有竖向渐变和文字，没有任何纹理或运动。
- **复现**：冷启动看主菜单 logo。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A1-logo-rest.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A9-initial-1920.png`

### A-15（中 · ui-detail · 已证实）工具栏结构与官方不同：分组顺序不同，没有时钟，没有悬停说明和热键提示，点击没有闪光，按下有一个官方没有的缩小

- **位置**：顶部工具栏。src/shell/Toolbar.svelte:420-458（顺序：左「主菜单」「点唱机」，右「设置」「通知」），:504-525（hover 背景 --duration-fast OutQuint 双向；:active 时 scale(0.96)）。
- **官方**：Overlays/Toolbar/Toolbar.cs:100-108 左侧依次是 Settings、Home（:118 起是模式选择器）；:172-179 右侧依次是 Music、User、ToolbarClock、Notifications。ToolbarButton.cs:174-178，OnClick 时 flashBackground FadeIn(50).Then().FadeOutFromOne(800, OutQuint)；:181-192，悬停 HoverBackground FadeIn(300, OutQuint)，离开 FadeOut(200, Out)，同时 tooltipContainer 显示 TooltipMain/TooltipSub 与键位；:172 OnMouseDown 返回 false，没有按下形变。
- **实测**：A1、A4 截图：左「主菜单」「点唱机」，右「设置」「通知」，没有时钟。A4：悬停 0.9s 没有出现任何 tooltip（tooltip 计数 0）；悬停背景淡出约 280ms，是 OutQuint 形；按下 scale 0.96；点击无闪光。模式选择器（Toolbar.svelte:16-23 已有裁定）和用户按钮（无账号）不计入本条。
- **复现**：1280×720，悬停工具栏各按钮 1s，点「主菜单」。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A1-toolbar-rest.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A4-toolbar-hover-home.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A4-toolbar-left-zoom.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A4-toolbar-right-zoom.png`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A4-toolbar.json`

### A-16（低 · animation-timing · 已证实）按 Esc 收起时，logo 下一帧就开始回中，没有等官方的 150ms

- **位置**：主菜单展开态按 Esc。src/screens/menu/mainMenuState.ts（collapseMenu）、src/screens/sharedLogo/SharedLogo.svelte（回位时间轴）。
- **官方**：ButtonSystem.cs:462-475，回到 Initial 时用 Scheduler.AddDelayed 延迟 buttonArea.Alpha × 150ms，再 MoveTo(0.5, 800, OutExpo) + ScaleTo(1, 800, OutExpo)；TopLevel 时 ButtonArea 的 Alpha 恒为 1（ButtonArea.cs:27-48）。按钮、搁板则是立即收起。
- **实测**：A2：本机 Esc 在 695ms，logo 的 scale 和 cx 在 729ms（34ms 后，下一帧）就开始变，与按钮、搁板同一帧；远端同样约 35ms。
- **复现**：展开后按 Esc，看 logo 与按钮是否同时动。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A2-expand-hover-collapse.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A2-expand-hover-collapse.json`

### A-17（低 · ui-detail · 已证实）工具栏「点唱机」按钮随节拍闪烁或发光（无曲目时透明度 0.85↔1，每秒一次），官方没有这个效果；官方音乐按钮上的音量条也没有

- **位置**：工具栏「点唱机」按钮。src/shell/Toolbar.svelte:137-148（attachBeatSync，注释依据的是 CLAUDE.md「界面不允许彻底静止」，这条在现行 CLAUDE.md 里已经没有了），:545-555（idle 时 opacity 0.85+0.15·pulse；beat-live 时紫色外发光）。
- **官方**：Overlays/Toolbar/ToolbarMusicButton.cs:22-60 没有任何节拍效果，按钮上是一根音量条（:40-60；音量变化时 :81 ResizeHeightTo(v, 200, OutQuint)）。按 Q8「官方没有的不做」，这个效果不该有。
- **实测**：A4 逐帧：无曲目时按钮 opacity 在 0.85–1.0 间以 1000ms 周期往复（0.975→1→0.85→1）。A4 放大图里「点唱机」明显比「主菜单」暗。有曲目时（A3、A10、A11 截图）按钮外面一圈紫色光晕在随拍闪。
- **复现**：主菜单静置，盯工具栏「点唱机」几秒；导入谱面让音乐播放后再看。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/remote1/A4-toolbar.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A4-toolbar-left-zoom.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A3-resumed-full-1280.png`

### A-18（低 · animation-timing · 很可能）换曲时跑马灯开始淡出晚了 400ms（4400ms 才开始，官方是 4000ms）

- **位置**：主菜单右上跑马灯。src/screens/menu/MainMenu.svelte:651-655（setTimeout(…, 400 + 4000)）。
- **官方**：Screens/Menu/SongTicker.cs:104-106，FadeInFromZero(400).Delay(4000).Then().FadeOut(800)。Delay 从序列起点算，Then 取 max(当前时间, 已有变换结束时间) = max(4000, 400)，所以 4000ms 开始淡出（framework TransformSequence 的 Append/Delay/Then 语义）。
- **实测**：A12：换曲后跑马灯约 400ms 线性淡入，与官方一致。淡出起点按代码是 4400ms，用例只采样了 2.5s，淡出没有实测。
- **复现**：主菜单打开点唱机，点「下一首」，从换曲起计时看跑马灯何时开始淡出。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A12-logic.json`

### A-20（低 · a11y-contrast · 很可能）主菜单按钮的键盘焦点环是直角矩形：上下伸出搁板、从 logo 底下穿过；先按 Esc 再用鼠标点 logo，「开始游玩」宽度还是 0 时就已经在 logo 旁画出一个空框

- **位置**：主菜单按钮行。全站 :focus-visible（src/app.css:1945 起）套在矩形的 .mm-button 上；MainMenu.svelte 的 handleActivateLogo 展开时把焦点送到「开始游玩」。
- **官方**：官方没有键盘焦点环（无对应物）。本仓为无障碍加的环，应贴合斜切形状，并且不该在按钮还没长出来时就显示。
- **实测**：A2-focus-ring.png：「设置」的环是 160×100 的矩形，上下各超出搁板约 3px，右边从 logo 下面穿过。A11-impact-f1/f2/f3：先 Esc 收起、再用鼠标点 logo，展开的前 150ms 内按钮宽度为 0，旁边已经有一个淡紫色空框，之后跟着按钮长大。
- **复现**：展开后按 Esc，再用鼠标点 logo；或展开后按左方向键。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/run1/A2-focus-ring.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-impact-f1.png`；`<repo>/.tmp/audit-2026-11-16/A/run1/A11-impact-f3.png`

### A-21（低 · animation-smoothness · 存疑）关于 94 号票的新信息：远端「展开后 logo 第 4 帧才开始收缩」，读数上对应点击后紧跟的一个约 142ms 的无脚本长帧；本机 --gpu 下 logo 第 2 帧就开始动，且没有掉帧（已有票：94）

- **位置**：主菜单 Initial 态点 logo 展开。tests/05d-main-menu-expand-delay.spec.ts:221 的读数窗口；产品侧对应 src/screens/sharedLogo/SharedLogo.svelte 的展开时间轴。
- **官方**：ButtonSystem.cs:488-505：点击后 logo 立即 ScaleTo(0.5, 200, In)，并开始 200ms 的跟踪移动。
- **实测**：远端（60Hz）A2 展开段：在点击后 79ms 和 241ms 各有一个 long-animation-frame（142ms、146ms），没有脚本归因、render 8ms，帧间隔最大 149ms 和 144ms。同类长帧在远端还出现在悬停结束（283ms）、Alt+↑（378ms）、向导打开（678ms）。本机 --gpu（32Hz）：展开段最大帧间隔 31.9ms，logo 在 44ms（第 2 帧）开始缩放，到 232ms 完成，与官方 In 200 吻合；以上远端长帧本机都没有复现。这说明 94 号票的远端红更像远端渲染的长帧加上 51.1ms 的上界太紧，而不是产品时间轴错了。不过这些无归因长帧的来源没有查清，所以标 suspect。
- **复现**：远端用 gate 跑 audit-a-1；本机用 e2e --gpu 跑同一条 A2。
- **证据**：`<repo>/.tmp/audit-2026-11-16/A/remote1/A2-expand-hover-collapse.json`；`<repo>/.tmp/audit-2026-11-16/A/run1/A2-expand-hover-collapse.json`；`<repo>/.tmp/audit-2026-11-16/A/remote2/A8-first-run.json`；`<repo>/.tmp/audit-2026-11-16/A/remote1/A6-osd-volume.json`

**覆盖**

- 方法总述：一次性 spec（14+1 条用例），页内 rAF 采样器逐帧读计算样式、布局 rect、__owLogoFrame 等钩子，同时记 longtask 与带脚本归因的 long-animation-frame；需要看单帧画面的地方用可注入交接时钟 __owHandoffClock 定格后截图。截图都按模块 locator/clip 截，DPR 2，每张 PNG 都看过，细节处另做了 3 倍最近邻放大裁切（zoom/）。本机 --gpu 全部 14 条通过（method/local-run1.log）；远端 RTX 4090 D 跑 4 批（gate audit-a-1..4），结果作 60Hz 对照与 DOM 命中测试。spec 与分析脚本存档在 <repo>/.tmp/audit-2026-11-16/A/method/。
- 片头 Intro：逐帧读欢迎文字与字距、三角故障层透明度、模式图标行变换与间距、lazer logo 变换与透明度、全屏闪光、主菜单与工具栏挂载时刻，对照 IntroTriangles.cs:185-260 的绝对时序。另查了片头期间的流畅度。
- 首次运行向导：逐帧记录打开、下一步、Esc 退回一步、Esc 关闭四段；分模块截了头部、面板第 1 步、面板第 2 步、页脚，以及关闭后的整屏。时长抽查与组件头注释所列官方值一致，未报问题。
- 主菜单 logo：静态截图看了初始态 200px 球和展开态；悬停、按下、拖动三段逐帧读 rect 和 logoFrame；节拍层的计算样式；定格 6 帧看点击闪光、冲击环、涟漪（含放大）；对照 OsuLogo.cs 的层级与时长。
- 按钮行：展开、悬停、收起逐帧对照官方缓动（logo 先 In 200，按钮 OutExpo 500 并延迟 150，搁板 OutQuint 400，悬停 OutElastic 500，收起 InSine 300），偏差以归一化误差给出。另截了焦点环，在三档视口截了展开态，放大裁切了按钮转角，并在远端做了 elementFromPoint 与计算背景色检查（A13）。
- 转场：主菜单到选歌页（InSine 400）、选歌页按 Esc 回主菜单（OutQuint 300）、工具栏「主菜单」回主菜单三条路径逐帧；返回路径定格 t=0、40、100ms 截整屏。
- 跑马灯与提示条：换曲时跑马灯淡入逐帧；跑马灯和提示条分模块截图；淡出时长与提示条行为对照 SongTicker.cs、MenuTipDisplay.cs 读代码。
- 背景与视差：用例开着 parallaxOffAtBoot，没有用真实鼠标量视差；只静态核对了 parallax.ts 的常数（0.02/100/1000/OutQuint）与官方 ParallaxContainer 一致。
- 工具栏：截了整条、左右两半放大、悬停、焦点环、角标；逐帧量了悬停背景、点唱机按钮透明度、Ctrl+T 收起展开；记录了 Tab 顺序；点唱机浮层的开关逐帧并截模块图；快捷键 F6、Ctrl+O、Ctrl+N、Alt+Home 逐个按过看行为。
- 通知：连推 3 条，逐帧记录出现、堆叠让位、悬停、点 ✓ 关闭、点卡片激活、托盘开合；截了托盘模块图（3 条、悬停）。
- OSD 与音量：F10 逐帧，进 500、停留、1500 InQuint 出，连按保持显示，均与官方一致，未报。Alt+↑ 音量浮层逐帧，FadeIn 100、停 1000、FadeOut 100，与 VolumeOverlay.cs:156-193 一致，未报。两者都截了模块图。
- 确认对话框（选歌页删除谱面集）：开关逐帧，同时记 document.getAnimations() 计数；截了模块图与整屏，量了对话框与警示环尺寸。
- 全局光标：片头期间逐帧读光标透明度，MenuCursor 常数与官方一致（静态核对），未报。
- 操作逻辑：展开态按字母 P、O；Initial 态按 Esc、Enter；全局快捷键 F6、Ctrl+O、Ctrl+N、Alt+Home、Ctrl+T；点唱机「下一首」换曲。远端与本机两次结果一致。
- 版式：1280×720 DPR2；1920×1080、1024×768、800×600 DPR1，Initial 与展开两态各截整屏并取几何（logo、按钮、搁板、工具栏、提示条、--s1）。
- 流畅度（以本机 --gpu 为准；本机走 RDP，rAF 约 32Hz，p50≈31.3ms）：全部 25 个测量段 p95 ≤ 34.1ms。只有两处各掉 1 帧，打开点唱机浮层 63ms、向导点下一步 60ms；启动时有一个 59ms 长任务，发生在片头挂载之前。结论是，A 区的「卡」本机测下来不是主线程掉帧，而是该有过渡的地方在瞬切，见 A-03/05/06/07/17。远端 60Hz 有几处无脚本归因的长帧（展开点击 142/146ms、悬停结束 283ms、Alt+↑ 378ms、向导打开 678ms），本机均未复现，见 A-21。

**没查到**

- kiai 侧翼闪光、星星喷泉、频谱环在 kiai 段的表现：测试夹具没有 kiai 段，没触发。频谱环死区已有 112 号票，没有重复测。
- 真实鼠标驱动的背景与按钮视差：全部用例都开着 parallaxOffAtBoot，只核了常数。
- 60Hz 下短于 32ms 的顿挫：本机 RDP 会话的 rAF 只有约 32Hz，60Hz 数据只来自远端，而远端截图拉不回来。
- 有背景图的真实谱面从选歌页返回时的黑场观感：夹具没有背景图，A-04 的黑场是在默认深色底上测的；有亮背景图时会更刺眼，这一点是推断。
- 皮肤（.osk）替换主菜单背景、logo、按钮后的样子；拖放导入遮罩；右键菜单。
- 主菜单进入选歌页时官方 OnSuspending 的底部元素组缩放：menuExitTimeline.ts 头注释已登记为没做，没有复测。
- 通知卡片的配色、图标、粉色描边，没有和官方逐项比；屏幕阅读器播报与系统性的对比度检查没做，只看了截图。
- 工具栏的模式选择器、用户按钮：前者是 Toolbar.svelte:16-23 已记录的裁定，后者属于无账号的范围外，都没有计入问题。

## B. 选歌页

### B-01（高 · ui-detail · 已证实）每个集合面板左下角都多出一块亮三角：谱面背景上那层暗色遮罩的斜切方向反了

- **位置**：选歌页轮播·集合面板背景；src/screens/PanelBackground.svelte:65-82（:72-73 `transform-origin: 0 0; transform: skewX(38.66deg)`）
- **官方**：osu.Game/Screens/Select/PanelSetBackground.cs:94-128：遮罩 Box 带 Shear。按 osu-framework DrawInfo.cs:46-50 → MatrixExtensions.cs:86-91（ShearFromLeft），变换是 x' = x − shear·y，底边向左移（『/』形），遮罩把左缘整列盖住。
- **实测**：CSS 的 skewX(+38.66°) 是 x' = x + tan(38.66°)·y，底边向右移（『\』形），遮罩底部离开左缘，左下角露出一个没被遮住的直角三角：高等于面板高（72 单位），底宽约 72×0.8 ≈ 58 单位，比面板其余部分明显亮。三档视口、有没有背景图、悬停与否都一样。
- **复现**：任意视口，DPR 1 或 2；导入任意谱面进选歌页，看任何一个折叠的集合面板的左下角。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/static-1280/03-carousel.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1280/11-set-collapsed.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1280/14-set-hover.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1920/03-carousel.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1024/03-carousel.png`

### B-02（高 · animation-timing · 已证实）展开或换选谱面集时，难度行一帧内硬切出现、硬切消失，没有淡入淡出，也没有向右滑出

- **位置**：轮播面板的挂载与卸载；src/screens/SongSelect.svelte:5052 起的 `{#each visibleItems}`（面板直接挂卸，没有 in/out 过渡）
- **官方**：Panel.cs:253：PrepareForUse 时 FadeIn(400, OutQuint)。Carousel.cs:1148-1158：expirePanel 先 FadeOut(150, OutQuint)，同时 MoveToX(+100, 200, Out)，之后才回收。Carousel.cs:1121-1146：新面板从前一个面板的 DrawY 出发（这一项本仓做对了）。
- **实测**：本机 --gpu 逐帧采样。M3 点另一个集合：旧集合的 3 个难度行在第 75 ms 那一帧从 opacity 1 直接消失（消失前一帧仍是 1，没有位移）；新集合的 Birch-E/H 在同一帧以 opacity 1 出现，只有 y 方向的阻尼移动（473→391 px）。M1 进入时 14 个面板在第一帧全部是 opacity 1。照官方，出现后约 100 ms 时 opacity 应约 0.8，消失要经过 150 ms 淡出加右移 100。
- **复现**：1280×720。点一个折叠的集合，等它展开后再点另一个集合；逐帧读 [data-panel-kind] 的 opacity 与 rect。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/motion/M3-click-other-set.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M2-click-set.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M1-enter.json`；`<repo>/.tmp/audit-2026-11-16/B/remote1/motion__M3-click-other-set.json`

### B-03（中 · animation-timing · 已证实）进入选歌页时，左侧楔形、筛选栏、页脚都是硬切出现，没有官方的左右滑入

- **位置**：src/screens/SongSelect.svelte:4734（title-wedge）、4874（song-select-controls）、5388（footer）；三处都没有入场过渡
- **官方**：SongSelect.cs:663-669：OnEntering 调 onArrivingAtScreen，在 :835-837 对三处调用 Show()。BeatmapTitleWedge.cs:207-216：PopIn 为 MoveToX(-150→0, 600, OutQuint) 加 FadeIn(200, In)。FilterControl.cs:365-375：从 +150 滑入，同样 600 / 200。ScreenFooter.cs:169-185：页脚按钮错峰上浮。
- **实测**：从主菜单进选歌页，第一帧采样（动作后 108 ms）时 title-wedge、controls、footer 的累乘 opacity 已经是 1，x 已在终点，之后位移为 0。远端 60 Hz 复测结果相同。
- **复现**：1280×720。从主菜单进入选歌页，逐帧采样三块的 rect 与累乘 opacity。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/motion/M1-enter.json`；`<repo>/.tmp/audit-2026-11-16/B/remote1/motion__M1-enter.json`

### B-04（中 · animation-timing · 已证实）按开始后选歌页在一帧内消失，接着卡一帧 213 ms，过渡屏以满不透明直接出现

- **位置**：src/screens/SongSelect.svelte:4349 的 start() → 切换屏幕（选歌页直接卸载）
- **官方**：SongSelect.cs:691-695：OnSuspending 执行 this.FadeOut(fade_duration, OutQuint)，fade_duration = 300（:79），并调 onLeavingScreen 收起楔形。
- **实测**：本机 --gpu，M13：按 Enter 后 46 ms 的那一帧，song-select、楔形、页脚已全部卸载，player-loader 的累乘 opacity 直接是 1。紧挨着的帧间隔是 213.4 ms，对应一个 204 ms 的 LoAF（blocking 153 ms，脚本 invoker 为 import.then，耗时 191 ms）；其余帧约 31 ms。远端 P8 同样是一帧切走。
- **复现**：1280×720，选中一个难度后按 Enter；逐帧采样 song-select 和 player-loader 是否存在、累乘 opacity，同时开 LoAF 观察器。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/motion/M13-start.json`；`<repo>/.tmp/audit-2026-11-16/B/remote2/perf__P8-start.json`

### B-05（中 · animation-timing · 已证实）在详情和排行榜两个页签之间切换时，内容区瞬间替换，没有淡入淡出

- **位置**：src/screens/SongSelect.svelte:4810、4833（`{#if detailsTab === ...}` 直接切换）
- **官方**：BeatmapDetailsArea.cs:75-98：先 currentContent.Hide() 再 Show()。BeatmapMetadataWedge.cs:259-275：PopIn / PopOut 为 Fade 300 OutQuint 加 MoveToX(0 / -100, 300, OutQuint)。BeatmapLeaderboardWedge.cs:207-215：FadeIn / FadeOut 300 OutQuint。
- **实测**：M9：点排行榜后，下一帧详情内容已卸载，排行榜内容第一帧 opacity 就是 1；切回详情也一样，没有 300 ms 的交叉淡化，也没有左移。页签下划线的 300 OutQuint 和排行榜控件的淡入是对的。
- **复现**：1280×720，在详情和排行榜之间来回点，逐帧采样两块内容的累乘 opacity 与 x。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/motion/M9-to-ranking.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M9-to-details.json`

### B-06（中 · layout · 已证实）左上标题楔形里的星级、长度、BPM 只是一行纯文字，缺官方按星级着色的胶囊、难度子楔形和统计胶囊

- **位置**：src/screens/SongSelect.svelte:4734-4760（:4749 .ss-star-badge）；CSS :7466-7529（:7524 星级只是 accent 色文字）
- **官方**：BeatmapTitleWedge.cs:104-217：状态胶囊、标题、艺术家，以及 statisticsFlow（游玩次数、收藏、长度、BPM 各是一个 Statistic 胶囊，见 BeatmapTitleWedge.Statistic.cs）。BeatmapTitleWedge.DifficultyDisplay.cs:60-260：下方挂一块 Background5 底色的难度子楔形，内有按星级着色的 StarRatingDisplay 胶囊、难度名、mapped by。
- **实测**：截图里是两行灰白文字：『长度 00:11 BPM 100』和『1.01★ Ash-E 谱师 Cr-Ash』。1.01 星和 6.86 星都是同一种紫色文字，没有子楔形底色，长度和 BPM 也不是胶囊。三档视口都这样。
- **复现**：任意视口，选中任意难度，截 [data-testid=title-wedge]。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/static-1280/01-title-wedge.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1024/01-title-wedge.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1920/30-details-ranking.png`

### B-07（中 · layout · 已证实）轮播被关在一个带描边、圆角、会裁剪的框里：面板到框边就被切断，不延伸到筛选栏下和页脚后，右侧也没有渐变底

- **位置**：src/screens/SongSelect.svelte:6203-6211（.ss-list 的 border 与 overflow）
- **官方**：SongSelect.cs:276-277：轮播 BleedTop = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5、BleedBottom = ScreenFooter.HEIGHT + 5，面板会滑进筛选栏下方和页脚后面。SongSelect.cs:257-261：rightGradientBackground（黑 0→0.5 的横向渐变）。轮播没有边框。
- **实测**：三档视口的整屏截图里，轮播都是一个 1px 描边的圆角框。面板在框顶和框底被硬切（1280 下『43m 05 Elm』、1920 下『43m 04 Dogwood』都被框底切掉一半），右侧是平的底色，没有渐变。
- **复现**：任意视口进选歌页，看整屏截图里轮播的上下边缘。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/static-1280/00-fullscreen.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1280/03-carousel.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1920/00-fullscreen.png`

### B-08（中 · input · 已证实）搜索框每敲一个字就立刻重筛整个轮播，没有官方的 250 ms 防抖，库大时打字卡顿、列表连续跳动

- **位置**：src/screens/SongSelect.svelte:4893 的 `bind:value={searchQuery}` → :741-748 的 filteredRows（`$derived` 直接依赖 searchQuery）
- **官方**：SongSelect.cs:868-884：criteriaChanged 里 filterDebounce = Scheduler.AddDelayed(() => carousel.Filter(...), isFirstFilter ? 0 : filter_delay)；:870 定义 filter_delay = 250。
- **实测**：行为偏离有代码佐证，每次按键列表都换内容，算确认；卡顿程度目前只有远端数据。远端（4090，60 Hz）用 150 集 × 3 难度的库，按 70 ms 间隔输入 9 个字：每个 input 事件都同步重筛，INPUT.oninput 脚本耗时 44 / 16 / 13 / 12 ms，LoAF 为 55 / 185 / 91 / 105 ms，帧 p95 59.5 ms、最大 185.9 ms；列表在 70 / 292 / 540 / 630 ms 连续换了 4 次内容，官方会在停手 250 ms 后只换 1 次。本机用 13 集的合成库没有长帧（库太小），大库在本机没量到。
- **复现**：导入约 150 集，焦点在搜索框，用 70 ms 间隔输入『bulk jade』；采样帧间隔、LoAF，以及轮播面板 key 的变化。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/remote2/perf__P4-type.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M10-type.json`

### B-09（中 · ux-logic · 已证实）搜不到结果时，轮播框左上角只有一行 16px 小字，没有官方居中的占位，也没有『清除搜索 / 去掉星级筛选』这类可点的建议

- **位置**：src/screens/SongSelect.svelte:5049-5050（p.feedback.ss-no-results）；CSS :6686-6688
- **官方**：NoResultsPlaceholder.cs（由 SongSelect.cs:284 放在轮播区）：居中，宽 300；50×50 的 GhostIcon 上下浮动（:78、:111，MoveToY -10，2000 ms InOutSine 循环）；Title 字号的『No matching beatmaps』（:89）；下面逐条给出带链接的建议，如 :157『Try clearing your current search criteria』、移除星级筛选、显示转谱等。PopIn 为 FadeIn(600, OutQuint)（:119），每次筛选条件变化做一次 ScaleTo 0.9→1、1000 ms OutQuint（:134）。
- **实测**：远端 1280×720 DPR 2：文字『没有匹配当前筛选条件的谱面。』，16px，位于轮播框内左上角（x=659、y=205，框的 y 范围 188–671），没有图标、没有标题层级、可点项数为 0，出现时没有过渡。
- **复现**：1280×720，在搜索框输入 zzzzzzzzzz。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/remote6/static2-1280__40-no-results-full.png`；`<repo>/.tmp/audit-2026-11-16/B/remote6/static2-1280__41-no-results-list.png`；`<repo>/.tmp/audit-2026-11-16/B/remote5/static2-1280__state.json`

### B-10（低 · animation-timing · 已证实）集合面板悬停多了一层 120 ms 线性的背景提亮，鼠标移开时亮度大半在 120 ms 内掉光，和难度行 1 秒 OutQuint 的拖尾不一致

- **位置**：src/screens/PanelBackground.svelte:35、:85-95（.panel-bg-hover，transition 120ms linear）
- **官方**：Panel.cs:338-348：悬停层 FadeIn(100, OutQuint)，FadeOut(1000, OutQuint)。PanelSetBackground.cs 没有额外的悬停提亮。
- **实测**：M12 和 M3 的 getAnimations：悬停进入时 pl-hover（100 ms OutQuint）和 panel-bg-hover（120 ms linear）同时跑；移开时 pl-hover 按 1000 ms OutQuint 慢慢退，panel-bg-hover 120 ms 线性直接退完，看起来是『先猛掉一截，再拖个尾巴』。难度行没有这一层，退场只有 1000 ms 的拖尾。
- **复现**：1280×720，鼠标移到一个折叠的集合面板上停 300 ms 再移开，逐帧读两层的 opacity。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/motion/M12-hover-in.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M12-hover-out.json`；`<repo>/.tmp/audit-2026-11-16/B/motion/M3-click-other-set.json`

### B-11（低 · copy · 已证实）页脚 Mods 按钮文字带计数『Mods (2)』，和按钮上方已有的 mods 概要条重复

- **位置**：src/screens/SongSelect.svelte:5437（`{t(SongSelectStrings.mods)}{activeMods.length ? ` (${n})` : ''}`）
- **官方**：osu.Game/Screens/Select/FooterButtonMods.cs:95：Text = SongSelectStrings.Mods，文字固定；数量只在上方的 mod 显示里出现（:340，溢出时显示『N MODS』）。
- **实测**：选了 HD+DT 后按钮显示『Mods (2)』，按钮正上方已经有『HD DT 1.28x』概要条。
- **复现**：1280×720，打开 Mods，选 HD 和 DT，按两次 Esc 关闭。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/static-1280/55-after-esc-from-mods.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1280/56-footer-with-mods.png`；`<repo>/.tmp/audit-2026-11-16/B/static-1280/state-after-mods.json`

### B-12（低 · ux-logic · 已证实）面板右键菜单开着时滚一下滚轮，菜单直接关掉；官方的菜单会留着并跟着面板移动

- **位置**：src/shell/ContextMenu.svelte:125-130（scroll、wheel、resize 都会 dismiss）；由 src/screens/SongSelect.svelte:2458 的 openPanelMenu 打开
- **官方**：osu-framework ContextMenuContainer.cs:68-98：只有非右键的鼠标按下才 cancelDisplay。:107-131 的 UpdateAfterChildren 每帧把菜单位置换算到目标面板上（菜单跟着面板走），目标不在场时才关。
- **实测**：远端：右键一个集合面板，菜单 opacity 到 1 之后 mouse.wheel(0, 120)，400 ms 后菜单已卸载（present: false），列表 scrollTop 变为 328。
- **复现**：1280×720，右键一个集合面板的标题，等菜单出现后滚一格滚轮。
- **证据**：`<repo>/.tmp/audit-2026-11-16/B/remote5/logic__L6-context-menu.json`；`<repo>/.tmp/audit-2026-11-16/B/remote6/static2-1280__11-set-menu.png`

**覆盖**

- 轮播（集合 / 难度 / 分组面板）：静态细节用三档视口（1280×720、1920×1080、1024×768）DPR 2 的模块截图逐张看（static-*/03、10–15、20–21；远端分组 31/32），并对照 PanelSetBackground.cs、Panel.cs、PanelBeatmap.cs。动画时序用 rAF 逐帧采样各面板的 rect、opacity、累乘 opacity 和 scrollTop，同时抓 getAnimations 的时长和缓动（M1–M6、M12），再和 Carousel.cs:996-997、1121-1158 以及 Panel.cs:253、320-348 比。核对通过的有：滚到选中项的衰减与官方 0.01/ms 一致；选中位移是 400 OutQuint；悬停层是 100/1000 OutQuint；激活闪光 1000 OutQuint；新面板从前一个面板的 DrawY 出发。
- 轮播交互：用 CDP 发真实 autoRepeat 的 ↓（30 次），结果和官方 Carousel.cs:602-637 的取模遍历、1014-1026 的『滚动跟键盘光标』一致：走到末尾回绕，光标经过的折叠集合只移动光标、不激活。还测了：展开动画进行中缩放窗口（选中项保持居中）、快速连点集合（第二下点到别的面板，原因是布局在动，官方同样如此）；右键菜单在静止时点面板中心和标题都能打开，并另测了打开后滚滚轮的情况（见 B-12）。
- 标题楔形与详情 / 排行榜页签：做了三档视口的模块截图，并对照 BeatmapTitleWedge*.cs。页签切换做了逐帧采样（M9）：页签下划线 300 OutQuint、排行榜控件淡入是对的，内容区切换不对（B-05）。
- 筛选栏（搜索、星级条、排序 / 分组下拉）：做了模块截图，排序下拉展开时斜切方向和官方一致。搜索打字的帧间隔与 LoAF：本机用小库（M10），远端用 469 个难度（P4）。另核了：在选歌页直接打字会进搜索框，Esc 先清搜索词。
- 页脚与 Mods 浮层 / 选项弹层：截了模块图。开 / 关的逐帧时序（M7/M8）与官方 400 OutQuint 入场、500 出场一致，起播晚 1–2 帧。Mods 浮层里的 Esc 顺序（先收起定制 → 再清搜索 → 最后关闭）正确。连按、点暗幕、关闭动画中重开（L2）都没有出错。Mods 面板改成页脚卡片网格这一点是 43j 已接受的偏离，没有报。
- 进出场：主菜单 → 选歌（M1，本机加远端）；开始 → 过渡屏（M13 本机，P8 远端真实时钟）。
- 流畅度：结论只取本机 --gpu。本机经 RDP 刷新率 32 Hz，各交互帧间隔中位 31 ms，除按 Enter 开始那一帧和打开选项那一帧（63 ms）外，没有超过 50 ms 的 LoAF。远端 4090 的数据只用来量每次输入的脚本耗时，不用来下流畅度结论。
- 空闲开销：R1–R3 用 rAF 包装器加 MutationObserver 统计每帧的 DOM 写入（远端）。
- 真实谱面：static-1280 混入了本机 test_map 的谱面，看了带背景图的集合面板（B-01 在有背景图时同样可见）。

**没查到**

- 本机 --gpu 没跑成 perf / raf / real / logic 四个 spec：全机浏览器锁前面一直排着 audit-c/e/a/d，等了 20 多分钟后放弃，这几项只有远端数据。所以大库（469 难度）下本机的帧率没有量到，B-08 的卡顿程度来自远端。
- 真实谱面的专项截图没做：长标题（官方用跑马灯）、按难度排序后单独成行的面板、『仅看这一集』横幅、删除确认框、DT+DA 定制面板、1024 下的真实谱师名。test_map 不能上远端，本机又没轮到锁。
- 右键菜单在列表滚动动画进行中，会不会跟着面板走：那次点击没有触发滚动，没测到。
- 星级范围条的拖动手感、下拉框的键盘操作、触屏、IME 输入、皮肤 SongSelect.json 布局层、音效时序都没查；只做审计不改代码，所以没跑 impeccable detect。
- 范围外（不归 B，供分诊）：选歌页空闲时每帧的主要开销是 logo 频谱环每帧重写 5 条 path 的 d（远端约 2.3 ms/帧），以及工具栏点唱机按钮每帧 2 次样式写入，与 112、113 相关；证据 <repo>/.tmp/audit-2026-11-16/B/remote3/raf__R1-songselect-idle.json。
- 复现脚本已存档：<repo>/.tmp/audit-2026-11-16/B/specs/（audit-B-*.tmp.spec.ts、lib、分析脚本）。临时分支 tmp/audit-B 已删除，没有推送。

## C. 游玩前后（过渡屏、跳过按钮、暂停 / 失败、恢复确认门、结算页）

### C-01（高 · ux-logic · 已证实）在结算页按 Esc 或鼠标侧键（后退键）都没反应，只能点底栏「返回选歌」

- **位置**：结算页；src/screens/Results.svelte:132-142（onWindowKeydown 只处理 quickRetry 与 saveReplay），:572 返回按钮只挂 onclick；全仓处理 Escape 的只有 SongSelect、PlayerLoader、MainMenu
- **官方**：GlobalActionContainer.cs:96-97：Escape 和 ExtraMouseButton1 都绑到 GlobalAction.Back → OsuGame.cs:1379-1386 handleBackButton：当 AllowUserExit && !OnBackButton() 时调用 ScreenStack.Exit() → ResultsScreen.cs:427-436 的 OnBackButton 只在统计面板打开时先收起面板，其余情况返回 false，于是退出结算回到选歌
- **实测**：在结算页按 Escape，等 800 ms：[data-testid=results] 仍在，song-select 不在；再在成绩卡上派发 button=3 的 pointer/mouse 按下与松开，同样没有反应。本机和远端各测一次，结果相同
- **复现**：1280×720。导入合成夹具（slider 全中一局）打完进结算页，按 Esc 或鼠标侧键后退
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/R1-results-back-keys.json`；`<repo>/.tmp/audit-2026-11-16/C/remote3-R1-results-back-keys.json`

### C-02（高 · ui-detail · 已证实）结算卡的总分和准确率数字挤成一团：「203,354」字形互相压住，「62.50%」的小数点几乎被夹没，读着像 6250%

- **位置**：结算页成绩卡；src/screens/Results.svelte:757-765（.total-score 用比例数字，letter-spacing −5u）；src/screens/results/StatisticDisplay.svelte:88-101（.stat-value / .stat-max 用 tabular-nums，letter-spacing −2u）
- **官方**：TotalScoreCounter.cs:67-68 是 Torus 60 Light，fixedWidth:true，Spacing −5；AccuracyStatistic.cs:54-55 和 StatisticCounter.cs:21-22 是 Torus 20，fixedWidth，Spacing −2。fixedWidth 下每个字符占参考字符 'm' 的宽度（osu-framework SpriteText.cs:540-542、TextBuilder.cs:333），而 '.' ',' ':' 不参与等宽（SpriteText.cs:34）。所以官方的负字距是从比数字宽得多的格子里扣的，字形不会碰到。本仓照抄了 −5 / −2，但格子是比例数字或 tabular-nums（远比 'm' 窄），一扣就叠在一起
- **实测**：1920×1080、1280×720、1024×768 三档 DPR 2 截图都一样：「203,354」的 0 和 3、逗号和 3 互相压住；「62.50%」里 2 和 5 之间的小数点只剩极窄一缝，第一眼读成 6250%
- **复现**：1280×720，DPR 2。打完合成夹具 46e（tickMiss 一局）进结算页，看成绩卡上的总分和「准确率」一格
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/R2-1920x1080-card.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-1920x1080-stats.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-1280x720-full.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-1024x768-full.png`

### C-03（高 · ui-detail · 已证实）taiko / catch / mania 暂停后点「继续」，3-2-1 倒数只是屏幕上方一个小号黄字：没有官方的圆盘、进度环和弹出动画，而且一出来就开始数

- **位置**：恢复确认门（倒数门）；src/screens/ResumeGate.svelte:56-69（setInterval 666 ms，挂载当帧就显示 3）、:85（纯文字 <p>）、:96-106（.message：top 12%，1.1rem，var(--warning)）
- **官方**：DelayedResumeOverlay.cs:30-33：外圆 200、内圆 150、进度环宽 7；:105 数字用 Torus 70 Light，居中。:115-135 PopIn：外圆 0→1（200 OutQuint），内圆 0→1（400 OutElasticHalf），组件 50 ms 后用 100 ms 淡入，countdownStartTime = now + 200。:160-199：每换一档，数字 0.25→1（200 OutQuint），外圆脉冲到 1.05，底色闪 400；整门 Alpha = 0.2 + 0.8 × count / 3，进度环随时间走满。:137-151：数完后进度环放大到 2 并 300 OutQuint 淡出
- **实测**：mania 实测：点「继续」后 8 ms 出现「3」，694 ms「2」，1351 ms「1」，2007 ms 回到 playing。按官方应是 200 / 867 / 1533 ms 换数字，2200 ms 放行。截图里是贴在第 2、3 列上方、约 17 px 的橙黄小字，压在游玩画面上，没有圆盘和进度环；整门 opacity 恒为 1，数字没有缩放、淡入或淡出
- **复现**：1280×720，DPR 2。mania demo 开局 2 s 后按 Esc，点「继续」；300 ms 时截全屏，并逐帧读 [data-testid=resume-countdown] 的文字
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/P2-countdown-300ms-full.png`；`<repo>/.tmp/audit-2026-11-16/C/P2b-countdown-changes.json`；`<repo>/.tmp/audit-2026-11-16/C/remote-P2b-countdown-changes.json`

### C-04（高 · input · 已证实）osu! 暂停后点「继续」，把指针移到橙色光标上按 Z / X（游玩键）不能恢复，只能用鼠标左键点

- **位置**：恢复确认门（点击门）；src/screens/ResumeGate.svelte:17-20（头注释写明这是「已知简化」：只做鼠标 / 触摸点击），:76-82（只挂 onclick）
- **官方**：OsuResumeOverlay.cs:133-148：OsuClickToResumeCursor.OnPressed 收到 OsuAction.LeftButton 或 RightButton 时，只要光标悬停在橙色光标上就放行（并 ScaleTo 2）；:53-59 还用 OsuResumeOverlayInputBlocker 吃掉这一下按键，免得打到后面的圈
- **实测**：P1：指针停在橙色光标上按 Z，play-state 仍是 resumeGate（本机和远端一致），只有鼠标点击能放行。这个简化只写在代码注释里，没有票面裁定。多数 osu! 玩家用键盘打击，暂停回来会卡在这一步
- **复现**：1280×720。osu demo 开局后按 Esc，点「继续」，把鼠标移到橙色圆上按 Z
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/P1-pause-rows.json`；`<repo>/.tmp/audit-2026-11-16/C/remote-P1-pause-rows.json`

### C-05（中 · ux-logic · 已证实）暂停 / 失败菜单里，鼠标悬停一项、键盘选另一项时两项同时亮起；鼠标移出菜单后，最后经过的那项还保持选中并带焦点环

- **位置**：暂停层、失败层；src/screens/GameplayMenu.svelte:292-310（:hover 和 .selected 共用同一组高亮规则），:132（onmousemove 才设选中，没有离开时取消），:57-61（选中即 focus()，带出焦点环）
- **官方**：GameplayMenuOverlay.cs:280-290：按钮的 OnHover 不改选中，OnMouseMove 才设为 Selected。DialogButton.cs:262-274：OnHoverLost → NotSelected。选中由 SelectionCycleFillFlowContainer 维护，同一时刻只有一项；键盘切换时会把鼠标下那项取消。高亮只跟 State 走，不跟 hover 走（DialogButton.cs:276-290）
- **实测**：鼠标悬停「重试」后按 ↓：「重试」hover=true、selected=false，但 glow=1、色块宽 1152 px、字距 1.31 px，仍是全高亮；「退出」selected=true，同样全高亮并带紫色焦点环。随后把鼠标移到 y=60 离开菜单，「继续」（移出途中经过）selected=true、focus-visible=true，一直亮着。失败层用的是同一个组件
- **复现**：1280×720，DPR 2。osu demo 开局后按 Esc；鼠标移到「重试」上按 ↓，再把鼠标往上移出菜单
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/P1-pause-buttons-hover-retry-then-down.png`；`<repo>/.tmp/audit-2026-11-16/C/P1-pause-buttons-mouse-left.png`；`<repo>/.tmp/audit-2026-11-16/C/P1-pause-button-states.json`；`<repo>/.tmp/audit-2026-11-16/C/remote-P1-pause-button-states.json`

### C-06（中 · animation-smoothness · 已证实）过渡屏进场到约 0.65 s 时整页卡住 60–160 ms，左侧卡片和右栏设置的滑入因此从屏外一下跳到半路

- **位置**：过渡屏 → 装配游玩屏；src/screens/loader/PlayerLoader.svelte:139、:396（进场满 650 ms 通知 App 挂 Gameplay，在主线程同步装配 Svelte 和 Pixi）
- **官方**：PlayerLoader.cs:616-620：内容缩放 650 ms 结束后才 Schedule(prepareNewPlayer)；:549-564 的 prepareNewPlayer 用 LoadComponentAsync 在后台线程装配 Player，UI 线程的动画不停。:380-383、:622-628：侧栏和卡片在 750 ms 起做 500 ms OutQuint 滑入
- **实测**：本机 --gpu（RDP，rAF ≈ 32 Hz）L1：点击后 796 ms（loader t≈650）出现一个 132 ms 长任务，帧间隔 155 ms（loader t 661→819）；卡片 x 一帧从 −284.4 跳到 −136.0，alpha 0→0.26，即 OutQuint 前 68 ms 那一半行程被吞掉。L4 在同一位置连丢两帧（63 / 60 ms，t 662 / 733）。远端 4090（并行负载）同一位置长任务 318 / 823 ms，最长帧间隔 837 ms。缩放和 alpha 的曲线本身逐帧误差不超过 0.003，问题只在这一下停顿
- **复现**：1280×720。选歌页开始游玩，鼠标停在页脚空白处；逐帧采样 .loader-cards / .loader-side 的 transform 和 longtask
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/L1-loader-summary.json`；`<repo>/.tmp/audit-2026-11-16/C/L1-loader-rows.json`；`<repo>/.tmp/audit-2026-11-16/C/L4-blocked-summary.json`；`<repo>/.tmp/audit-2026-11-16/C/remote4-L4-blocked-summary.json`

### C-07（中 · ui-detail · 已证实）osu! 恢复确认门的提示字又小又靠上；门和橙色光标都是硬切出现、硬切消失，没有官方的淡入、光标从 4 倍缩回和悬停变白

- **位置**：恢复确认门（点击门）；src/screens/ResumeGate.svelte:96-106（.message：top 12%，1.1rem），:108-122（28 px 空心圈，:hover 时填成实心）；门挂载和卸载都没有过渡
- **官方**：ResumeOverlay.cs:56-68：提示字 Y=0.4，字号 30，字距 5，阴影 0.25；:72-74：PopIn / PopOut 都是 500 OutQuint。OsuResumeOverlay.cs:154-161：光标出现时 4→1（1000 OutQuint）；:163-166：悬停时 Orange→White（400 OutQuint）；:142：按下时 ScaleTo 2；:82-83：门期间显示游玩光标
- **实测**：截图里提示字在 y≈98 px（约 13.6%），约 17.6 px 高，压在圈附近的游玩区上。逐帧看：门的 opacity 第一帧就是 1，光标 transform 始终是 none；点中光标后下一帧整个门消失；悬停时光标从空心圈变成实心橙，不是变白；门期间指针显示成菜单箭头
- **复现**：1280×720，DPR 2。osu demo 开局后按 Esc，点「继续」，看门出现、悬停橙色光标、点击光标
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/P1-resume-gate-full.png`；`<repo>/.tmp/audit-2026-11-16/C/P1-resume-cursor-hover-crop.png`；`<repo>/.tmp/audit-2026-11-16/C/P1-pause-rows.json`

### C-08（中 · ui-detail · 已证实）结算页底栏的「回放 / 重试 / 返回选歌」悬停、按下都没有任何反馈，静息时边框也几乎看不见

- **位置**：结算页底栏；src/screens/Results.svelte:904-921（.bottom-button 只写了静息态和 :disabled，没有 :hover / :active）
- **官方**：回放和重试是 OsuAnimatedButton（本仓 Results.svelte 注释里也是这样引的）：OsuAnimatedButton.cs:101-111 悬停时加亮层 FadeIn 500 OutQuint，移出 FadeOut 500；:113-120 点击闪色 800；:123-126 按下缩放
- **实测**：悬停「重试」400 ms 后截底栏，和没悬停时目视没有差别：背景 rgba(0,0,0,0)，边框 rgb(57,56,66) 压在 #333 底上几乎看不见，transition 是 all，但没有任何状态会变。只有 Tab 聚焦时出现紫色焦点环
- **复现**：1280×720，DPR 2。进结算页后把鼠标移到「重试」上，再按下
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/R2-bottom-bar-hover-retry.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-1280x720-bottom-bar.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-bottom-bar-tab-focus.png`；`<repo>/.tmp/audit-2026-11-16/C/R2-bottom-buttons.json`

### C-09（低 · animation-timing · 已证实）过渡屏的「加载已暂停」层撤掉时一帧就没了，官方是 500 ms 淡出

- **位置**：过渡屏缩略图上的挡层；src/screens/loader/PlayerLoader.svelte:388-389（不再被挡时 blockedSince = null），:441（alpha 直接写 0）。loaderBlocked.ts 的头注释自己引了 FadeOut(500, OutQuint)，但代码没有实现
- **官方**：BeatmapMetadataDisplay.cs:76-77：UserBlocked=false 时 blockingLoadLayer.FadeOut(500, Easing.OutQuint)
- **实测**：本机 L4：opacity 在一帧（31 ms）内从 0.7867 掉到 0；远端从 0.8227 掉到 0
- **复现**：1280×720，真实时钟。过渡屏装配完成后，把鼠标停在右栏「音频」设置组上，等「加载已暂停」出现；然后不动约 1 s（空闲解除）或把鼠标移开
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/L4-blocked-summary.json`；`<repo>/.tmp/audit-2026-11-16/C/remote4-L4-blocked-summary.json`

### C-10（低 · ui-detail · 已证实）过渡屏的谱面标题用了粗体 700，官方是常规体，和下面艺术家一行的字重落差过大

- **位置**：过渡屏谱面信息；src/screens/loader/PlayerLoader.svelte:815-821（.loader-title font-weight: 700）
- **官方**：BeatmapMetadataDisplay.cs:116-123：标题是 GetFont(size: 36)，没指定字重，默认 Medium；Torus 没有 Medium，落到 Regular（OsuFont.cs:90，46d 票第一段审查已核）
- **实测**：截图里标题是粗黑体，艺术家一行是 400，两行字重差明显；官方两行都是常规体
- **复现**：1280×720 / 1920×1080，DPR 2。过渡屏装配后裁切 .loader-stack
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/L2-1280x720-metadata.png`；`<repo>/.tmp/audit-2026-11-16/C/L2-1920x1080-metadata.png`

### C-11（低 · a11y-contrast · 已证实）失败层声明了 aria-modal 对话框，但按 Tab 第 4 下焦点就跑出对话框，落到 BODY

- **位置**：失败层（暂停层是同一组件）；src/screens/GameplayMenu.svelte:106-113（role=dialog aria-modal=true，但没有把焦点限制在对话框内）
- **官方**：官方没有 Tab 焦点概念，没有对应物；这是网页无障碍要求：aria-modal 对话框应把 Tab 循环限制在内部（WAI-ARIA APG Dialog 模式）
- **实测**：失败层出现后连按 Tab：fail-retry → fail-quit → fail-save-button → BODY（本机和远端一致）
- **复现**：1280×720。合成的必败谱面打到失败层出现，连按 Tab 4 次
- **证据**：`<repo>/.tmp/audit-2026-11-16/C/P3-fail-rows.json`；`<repo>/.tmp/audit-2026-11-16/C/remote-P3-fail-rows.json`

**覆盖**

- 过渡屏 PlayerLoader：在本机 --gpu 和远端 RTX 4090 上用真实时钟逐帧采样 computed style 并记录 longtask。进场缩放 0.7→1（650 OutQuint）和 alpha（500 OutQuint）对官方曲线的逐帧误差不超过 0.003；侧栏和卡片在 750 ms 起做 500 OutQuint 滑入，和官方一致；放行和推入时序已核；Esc 中途退出会从当前值往回退，退出后马上再点开始也不会卡死；「加载已暂停」层的出现（500 ms 延迟、300 Out 淡入、0.6 脉动）和撤掉都看了；快速重开的黑幕（Delay 50 / 切走时 500 OutQuint）和暂停→重试经过过渡屏也看了。截图按模块裁切（metadata、卡片、右栏、页脚），1280×720、1920×1080、1024×768 三种视口，DPR 2，每张都看过。
- 跳过按钮 SkipOverlay：本机逐帧核对了这些项，全部和官方 SkipOverlay.cs:228-312、395-421 一致：静置 1000 ms 自动隐藏后按 OutExpo 1000 淡出；鼠标移动后重新显示（OutExpo 500）；悬停时 chevron 间距 0→5、底色、背景 0.2→0.4（500 OutQuint）；按下缩到 0.75（2000 OutQuint）；拖到带子外再松开会 OutElastic 1000 回弹且不触发跳过；Space 跳过时闪白。常态、悬停、按下三种状态都裁了模块截图。
- 暂停层：本机逐帧看了淡入，200 ms Easing.In 和官方一致（远端看到的停顿是并行负载造成的，本机没有复现）。另外在三种视口截了图，并取了按钮在静息、悬停、键盘选中、鼠标与键盘混用、鼠标离开五种状态下的 computed style（::before / ::after / 字距 / focus-visible）和对应截图。
- 恢复确认门：osu! 点击门截了全屏和光标附近的裁切，并逐帧读了门的 opacity 与光标 transform，还试了 Z 键和点击光标；倒数门在 mania 上截了 300 ms 时的画面，并逐帧记录倒数文字和 play-state，与 DelayedResumeOverlay 的常数逐项对照。
- 失败层：逐帧看了失败演出（HUD 缩放旋转、红闪），对失败层整体、面板和保存横栏（含悬停）截了图，还看了 Tab 顺序和 ArrowUp 选择；「退出」会回到选歌页，符合官方 canShowResults 的规则。
- 结算页：本机逐帧核对了入场时间线：准确率圈 200 OutQuint、填充、评级字母在 1956 ms 出现、10 个音效的触发时刻对照 AccuracyCircle 常数，偏差都在一帧以内；本机帧间隔 p50 31.2 ms、最大 32.2 ms，没有长任务（远端看到的 85/74/65 ms 长任务本机没有复现，不报）。成绩卡、圈、统计、底栏在三种视口 DPR 2 下都截了图；底栏试了悬停、Tab 焦点并取了 computed style；也试了 Esc 和鼠标侧键 button 3。
- 条目只收本机 --gpu 下复现的现象；远端 6 个槽位并行，只用来交叉核逻辑。本机是 RDP 会话，rAF 约 32 Hz，所以流畅度按「丢帧时长 / 长任务」来报，不按 fps 报。

**没查到**

- 回放观看的过渡屏和回放结束后的结算没有单独测。
- 倒数门只在 mania 上实测；taiko、catch 是同一个组件（ResumeGate.svelte 的 kind=countdown），官方 catch 另有 Scale 0.65，这个没看。
- 结算统计区各模式的内容（判定分布、热力图的数值）只截了 osu! 一种。另外，本仓把官方要点开才出现的 StatisticsPanel 改成了同页往下滚，我没查到对应的裁定，结构差异未作判定。
- 真实社区谱面（带背景图、长标题、长难度名）下过渡屏和结算页的外观没看，只用了合成夹具；结算页没有谱面背景已有票 99，不重复报。
- 又窄又矮的视口下过渡屏溢出已有票 88，不重复测。
- 高刷新率实体显示器上的观感没看：本机 RDP 会话 rAF 约 32 Hz，60 Hz 以上的平滑度要在实机上看。
- 音效只核了触发时刻和音高参数，没有听。
- 游玩中按住 ` 快速重开时的「按住变黑」覆盖层（官方 HotkeyRetryOverlay）的曲线没有和官方逐帧核对。
- 暂停层和失败层在触屏上的操作没测。

## D. 游玩中 HUD 与四模式画面

### D-01（中 · ux-logic · 已证实）看回放和 Autoplay 时右下角的按键计数器不出现（默认设置下）

- **位置**：游玩 HUD 右下角按键计数器；src/settings/KeyCounter.svelte:46,51,65,106（可见性只看设置 keyCounterEnabled），src/settings/schema.ts:89（默认 false），src/screens/hud/ArgonHud.svelte:275,342,344（挂载时没传回放态）
- **官方**：osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:55-56 把 AlwaysVisible 绑到 drawableRuleset.HasReplayLoaded，:72 visible = AlwaysVisible || ConfigVisibility；OsuConfigManager.cs:152 KeyOverlay 默认 false。结果是官方实况按设置显示，回放 / Autoplay 一律显示。
- **实测**：默认设置下进 Autoplay，整局 key-counter-row 都是 0 行：本机 522 帧（timing-osu-heavy-local.json，kcN 只有 0），远端 843 帧同样。先在设置里打开按键计数器再进回放才出现 2 行（remote-miss-replay-osu-miss-data.json，kcN 0→2）。
- **复现**：任意视口，设置保持默认 → 选歌页导入 demo osu → Ctrl+Enter 进 Autoplay（或从排行榜进回放）→ 右下角没有 K1/K2。
- **证据**：`<repo>/.tmp/audit-2026-11-16/D/timing-osu-heavy-local.json`；`<repo>/.tmp/audit-2026-11-16/D/remote-timing-osu-heavy-data.json`；`<repo>/.tmp/audit-2026-11-16/D/remote-miss-replay-osu-miss-data.json`

### D-02（中 · animation-timing · 已证实）taiko 判定字（GREAT/OK/MISS）比官方短、淡出是匀速、几乎不上飘；字形、字距、混合方式都不同；没有环爆，MISS 也没有下坠和倾斜

- **位置**：taiko 轨道上沿的判定字；src/modes/taiko/TaikoPlayfieldRenderer.ts:286（FLOATING_TEXT_MS = 600），:2779（粗体 20、无字距、普通混合），:1812（y = barTop − 8），:2800-2810（alpha = 1 − p 线性，y 线性上移 24）
- **官方**：osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonJudgementPiece.cs:47-56：Regular 20，Spacing 10，Additive。:65-95：800 ms 内 Y 从 −0.6 到 −1.0（相对判定容器，即场高的方块，TaikoPlayfield.cs:157-163 FillMode.Fit）OutQuint，Scale 1→1.4 OutQuint，FadeOutFromOne(800, OutQuint)；Miss 是 1.6→1 100 ms In、下移 100 InQuint、旋转到 40° InQuint。:99-166 命中时有 RingExplosion（Great 4 小 4 大，600 ms OutQuint 外扩，1000 ms OutQuint 淡出）。
- **实测**：远端逐帧 alpha：0.978→0.005，约 600 ms 内每 16.7 ms 降 0.027（匀速）。判定后 200 ms 时本仓 alpha 0.67，按官方 OutQuint 应约 0.24；本仓上移 24 个单位且是线性，官方约 0.4 × 场高。截图里字是粗体、字挤在一起，贴着轨道上沿，被上飞的音符压住；没有环爆。
- **复现**：1280×720 DPR2，demo taiko 进 Autoplay，看判定线上方的 GREAT（第 9 s 暂停可复现截图）。
- **证据**：`<repo>/.tmp/audit-2026-11-16/D/remote-feedback-taiko-jt.json`；`<repo>/.tmp/audit-2026-11-16/D/shots-remote/taiko-1280x720-band.png`；`<repo>/.tmp/audit-2026-11-16/D/shots-remote/taiko-1280x720-full.jpg`

### D-03（中 · animation-timing · 已证实）开局血条没有逐步充满的动画：一进游玩约 250 ms 就满了，而且这段被 HUD 淡入盖住；官方是 3 s 逐步涨满，每涨一步闪一次

- **位置**：左上血条；src/screens/hud/ArgonHealthDisplay.svelte:25（createHealthDisplay(0)），:34（注释写的是从 0 直接靠阻尼追上），src/screens/hud/healthDisplayModel.ts（半衰期 50 ms 阻尼）
- **官方**：osu.Game/Screens/Play/HUD/HealthDisplay.cs:105-123：increase_delay = 150，每 150 ms 加 0.05，每步 Flash 一次，从 0 到 1 共 20 步约 3 s；:84-89 血量第一次变化（首个判定）时结束，ArgonHealthDisplay.cs:181-186 再用 500 ms OutQuint 走到当前值。
- **实测**：本机：第一个游玩帧后主条宽 14 / 205 / 256 / 274 px（满宽 281），对应 0 / 125 / 219 / 313 ms，约 250 ms 到 95%。同一时间 HUD 不透明度还在 0.05→0.81 的淡入中，所以玩家看到的血条一出现就是满的。官方在 500 ms 时只有约 15%。osu、catch、mania 三个模式都是这样。
- **复现**：1280×720，demo osu 实况开始（不按键），盯左上血条看前 3 s。
- **证据**：`<repo>/.tmp/audit-2026-11-16/D/health-initial-fill.json`

### D-04（中 · animation-timing · 已证实）血条命中时末端光晕不闪；失误时红色损伤段从全透明淡入，第一帧看不见，约 120 ms 才到一半

- **位置**：左上血条；src/screens/hud/ArgonHealthDisplay.svelte:68 与 :108-115（.damage 从 transparent 到 rgb(255 93 93)，800 ms OutQuint 过渡）；整个组件和 healthDisplayModel.ts 都没有 Flash 路径
- **官方**：osu.Game/Screens/Play/HUD/HealthDisplay.cs:141-145 每个命中判定调用一次 Flash；ArgonHealthDisplay.cs:188-198 Flash 是光晕色 30 ms OutQuint 变白，再 300 ms OutQuint 回到 #7ED7FD@0.5。:200-216 失误：发光条原本就可见（白），BarColour 100 ms OutQuint 变到 (255,147,147)，再 800 ms 到 (255,93,93)，光晕立刻变成提亮 0.2 的红。损伤段从第一帧起就看得见。
- **实测**：远端回放夹具失误时损伤段的背景色：0 ms rgba(0,0,0,0)，+33 ms alpha 0.09，+117 ms 0.48，+250 ms 0.83，+383 ms 0.95。连续命中时末端光晕一直不变。
- **复现**：1280×720，回放夹具（前 12 个物件命中，之后全空）或任意实况漏一个；看血条末端和缩短的那段。
- **证据**：`<repo>/.tmp/audit-2026-11-16/D/remote-miss-replay-osu-miss-data.json`；`<repo>/.tmp/audit-2026-11-16/D/shots-remote/osu-1280x720-health.png`

### D-05（中 · animation-smoothness · 已证实）osu 首个滑条出现时画面卡一下（本机一帧 34.5 ms，远端 350 ms）：Pixi 第一次画非批处理 Graphics 时才同步编译着色器

- **位置**：osu 游玩区首个滑条淡入时；src/modes/osu/OsuPlayfieldRenderer.ts 的 renderSliders 第一次走 Pixi GraphicsPipe 非批处理路径（graphics 着色器程序），载入阶段没有预热
- **官方**：osu.Game/Screens/Loader.cs:117-144 的 ShaderPrecompiler 在启动时预编译常用着色器（TEXTURE、BLUR、FastCircle、ArgonBarPath 等），游玩中不临时编译。
- **实测**：本机 --gpu 解锁 vsync，demo osu 共 5153 帧，帧间隔 p50 2.8 ms、p95 5.3 ms；开局以外最长的一帧是 34.5 ms，正好在 track 2681 ms（首个滑条），这一帧主线程忙 40.6 ms，60 Hz 下等于掉 2 帧。远端同一位置 349.9 ms，CPU 剖析 84.7 ms 在 getProgramParameter < _createProgramData < shader.bind < GraphicsPipe.execute < render < Gameplay 主循环。本机的成因是按同一时刻推断的，没在本机单独剖析。
- **复现**：1280×720，demo osu 进 Autoplay（新开页面，着色器缓存是冷的），看第一个滑条接近时的接近圈；或用 vsync 解锁采样，看 track ≈ 2680 ms 那一帧。
- **证据**：`<repo>/.tmp/audit-2026-11-16/D/perf-demo-osu-unlocked.json`；`<repo>/.tmp/audit-2026-11-16/D/remote-profile-osu-live.json`

**覆盖**

- 方法总述：本机 --gpu（RTX 4060 Laptop，ANGLE D3D11；本机显示是 RDP 32 Hz vsync，所以帧率另用 --disable-gpu-vsync --disable-frame-rate-limit 解锁后量每帧主线程忙碌时长）以本机为准；远端 RTX 4090 D Linux 用来剖析 CPU 和做 DPR2 模块裁切（远端不回传 PNG，改成 base64 塞进 annotation 带回）。官方值一律用 git show pinned-b11b274d 读。没有改 src/。
- 分数 / 准确率 / 连击（ArgonScoreCounter、ArgonAccuracyCounter、ArgonComboCounter、自绘七段字形）：看了 3 个视口 × 4 个模式的 DPR2 裁切（shots-remote/*-score|acc|combo.png），小数位逐像素量过（px.tmp.ps1），七段字形和 0.25 线框结构正确。滚动 250 ms OutQuad、连击放大 1.1/0.8 与红闪 500/2000 ms OutQuint 用 rAF 采样对过官方（timing-*-local.json），一致。版面随 --hud-u 线性缩放，3 个视口都对（rects-*.json）。
- 血条（ArgonHealthDisplay）：开局初值、命中闪光、失误损伤段都用逐帧采样和官方 HealthDisplay.cs、ArgonHealthDisplay.cs 对过，发现两处偏差（D-03、D-04）。另查了阻尼 50 ms、失误保持 500 ms、taiko 血量从 0 起，这些一致。
- 误差条（BarHitErrorMeter）：本机逐帧读 getAnimations。入场时长 800 / 250+450 / 500 / 1000 ms 与官方 :184-286 一致；入场从挂载时就开始，和官方在 LoadComplete 起播同步（interact-meter-intro.json）。裁切里颜色分段、指针、兔子 / 乌龟图标都在。
- 按键计数器：查了可见性逻辑和截图，发现回放 / autoplay 下不显示（D-01）。
- 游玩排行榜：裁切里 autoplay 展开态正确，taiko 下放在左下角；代码里 450 / 500 / 200 / 100 ms 和 OutElastic / OutQuint 都与官方 DrawableGameplayLeaderboard*.cs 一致。只看了单行（没有别的成绩），多行重排没有实测。
- 歌曲进度：裁切看过；代码对过 lerp(Δt/40)、悬停 ×3.5 200 ms Out / 离开 800 ms OutQuint、剩余时间格式（SongProgressInfo.cs:160-166），一致。
- HUD 可见性与入场：本机实测 Shift+Tab 三档循环和按住 Ctrl 显示，淡入淡出约 300 ms，32 Hz 下帧间隔最大 31.9 ms，忙碌 p95 9.8 ms（interact-hud-toggle.json）。入场缩放 0.7→1、延迟 250 ms 后淡入 250 ms，与 Player.cs:1120-1125 一致。
- osu：判定字 / 环爆曲线、kiai 闪、跟随圈与 tick 脉冲、转盘淡入淡出（remote-feedback-osu-fb.json）一致；判定字代理在物件层之上，与 OsuPlayfield.cs:70-72 一致；首个滑条处卡一下（D-05）。
- taiko：命中爆炸、上飞音符、kiai 一致；判定飘字有偏差（D-02，有逐帧 alpha 和截图）。
- catch：Argon 打击发光、残影代码与官方对过。远端每次暂停时截全屏，量了接盘长线的亮度（catchline-*.png、remote-catchline.json）：长线白到 223–255，原因是 dash 残影叠加（同屏 40–47 条，alpha 合计 2.7–3.4）。官方 CatcherArea.cs:111-116 加 CatcherTrail.cs:55 的结构下也会这样，所以不算问题。
- mania：键区按下 / 松开的曲线逐条对过 ArgonKeyArea.cs:184-267 和 ArgonColumnBackground，一致；PERFECT 判定和环爆裁切看过。
- 流畅度（本机 --gpu，vsync 解锁）：四个 demo 谱面游玩中帧间隔 p50 2.2–2.8 ms，p95 4.3–5.3 ms；忙碌 p95 7.3–9.2 ms。真实谱面（本机 test_map，未提交）：带故事板的 osu 谱面 kiai 段忙碌 p95 12.8 ms、最长帧 20.9 ms；taiko 谱面 kiai 段忙碌 p95 14.7 ms、帧间隔最大 15.5 ms。超过 25 ms 的帧只出现在开局约 250 ms 内（28–79 ms），这时玩法层和 HUD 都还是 alpha 0（官方 Player.cs:1120-1125 同样先隐藏），看不见，不算问题。唯一一个看得见的卡顿是首个滑条（D-05）。
- 旁支（不属本模块，留给 leader 分诊）：(1) 过渡屏阶段有长任务：pixi 动态 import 本机 54–89 ms（远端 300–882 ms），decodeAudioData.then 本机 53–167 ms（真实谱面那次阻塞 149 ms），见 perf-*-unlocked.json 的 loafs。(2) catch 开局首帧上传 4096×3120 RGBA 图集（51 MB，加 mip 约 68 MB）后又调了 gl.finish()（src/modes/catch/argonAtlasTexture.ts:105），这是测量用的，却留在产品路径上；本机开局那一帧 79 ms（perf-demo-catch-unlocked.json，catchAtlas.uploadMs 19.2），目前被入场淡入盖住，看不出来。(3) 远端剖析里每帧 elementFromPoint 约 12.5 ms，已在 113 号票里。

**没查到**

- 本机 DPR2 截图没拿到：本机浏览器锁要排在 5 个审计后面，两次排到时都被我自己的脚本浪费了（enableKeyCounter 关设置页后焦点留在工具栏按钮上，Ctrl+Enter 又把设置页打开了），之后没再排第三次。模块裁切全部来自远端 Linux（RTX 4090 D）。HUD 数字是自绘 SVG，不受字体影响；排行榜、进度时间、标签这些文字用的是远端的字体回退，Windows 上的字形没有看。
- 旧版（.osk）皮肤的 HUD 和各模式旧版件（连击数、判定图、按键计数器旧版样式）没查。
- 故事板只在一张真实故事板谱面上量了性能，元素时序和图层没对官方。
- 游玩中改窗口尺寸：远端那次结论不明，本机没重跑。
- catch 的 hyperdash 染色和残影颜色、mania 长条身体与尾巴、taiko 连打与转盘的画面细节没逐帧对。
- 真实谱面 THE END 在 120 s 内没导入成功（选歌页没出现可开局的难度），性能没量到；为什么导入慢没查（本机 test_map，未提交）。
- 高刷新率显示器的真实帧节奏：本机显示是 RDP 32 Hz，只能用解锁 vsync 的忙碌时长推断。触屏输入没查。
- 排行榜多行（有本地成绩时的重排、滚动、顶 / 底渐隐）没实测。
- 失败演出、暂停层、跳过按钮归别的模块，没查。

## E. 设置抽屉、皮肤与导入

### E-01（高 · ux-logic · 已证实）关设置后 300ms 内再点「设置」：抽屉从完全收起处重新滑入，之后键盘失效（打字进不了搜索框，Esc 关不掉），也没有弹出/收起音

- **位置**：设置抽屉。src/App.svelte:1636（`{#if}` 包装层用的是分离的 in:/out: 过渡，settingsDrawerIn/Out 在 :345-357）；src/settings/SettingsScreen.svelte:697（只在 onMount 时聚焦搜索框）、:701-707（poppedOut 每个实例只响一次）
- **官方**：osu.Game/Overlays/SettingsPanel.cs:175-192：PopIn 每次都从当前 X 开始 MoveToX，并调 SearchTextBox.TakeFocus()、HoldFocus=true；:196-207 PopOut 也从当前位置出发；osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs:124-159：每次 PopIn/PopOut 都播放弹出、收起音
- **实测**：远端 60Hz：按 Esc 后 150ms 点「设置」。退场继续走到 x=-488.8，下一帧跳到 -534.4（完全收起），再从头播 600ms 入场。焦点停在 toolbar-settings（正常打开时在 settings-search）。接着键入 'xyz'，搜索框仍为空；按 Esc 抽屉不关（drawerAfterEsc=1）。这次重开没有 pop-in 音，下一次关闭也没有 pop-out 音（secondClose sounds=[]）。原因：Svelte 分离的 in/out 过渡在 outro 中途重开时复用同一个实例，onMount 不会重跑（聚焦、音效、退场监听都只在 onMount 里），intro 从 0 重播
- **复现**：1280×720，主菜单。点工具栏「设置」，等 1s；按 Esc，150ms 内再点「设置」；然后键入字母，再按 Esc
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-E-probe-summary.json`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-5-annotations.txt`；`<repo>/<gate-dir>/audit-E-2-1.log`

### E-02（中 · animation-smoothness · 已证实）打开设置的头 100ms 有一次 70–170ms 的长任务，抽屉起步一顿

- **位置**：设置抽屉入场。src/App.svelte:1634-1638（`{#if settingsOpen && !inGameplay}` 每次打开都重挂整棵设置 DOM，8 个分区同步挂载、同步布局）
- **官方**：osu.Game/Overlays/SettingsPanel.cs:181-185：分区加载推迟 TRANSITION_LENGTH/3（200ms），注释原意是避免加载卡顿和入场动画重叠；SettingsOverlay 常驻，分区只加载一次
- **实测**：本机 --gpu DPR2（32Hz）首次打开：longtask 108ms；LoAF 124ms，其中脚本 100ms 来自 DIV#app.onclick（强制布局 68ms）；入场帧间隔 max 94ms，2 帧超过 40ms。远端 60Hz 连开三次：long task 分别 168 / 77+50 / 79ms，入场帧间隔 max 100/83/83ms（p50 16.7），第一个位移约在点击后 108ms 才出现。本机第 2、3 次打开没有长任务，远端每次都有
- **复现**：1280×720，主菜单，点工具栏「设置」。用 PerformanceObserver 抓 longtask 和 long-animation-frame，同时用 rAF 采样 .settings-overlay 的位置
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-drawer-motion.json`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`；`<repo>/.tmp/audit-2026-11-16/E/run-r1.log`

### E-03（中 · animation-smoothness · 已证实）设置打开到一半按 Esc：抽屉先一帧跳到全开，停约 50ms 后才从全开位置收回

- **位置**：设置抽屉。src/App.svelte:345-357 和 :1636：分离的 in:/out: 不能反向，被打断的 intro 直接跳到终点再起 outro
- **官方**：osu.Game/Overlays/SettingsPanel.cs:196-204：PopOut 从当前 X 用 MoveToX（600ms OutQuint）收回，没有跳变
- **实测**：远端 60Hz：开到 x=-152.1（E-edges）或 -28.3（E-probe）时按 Esc，下一帧 x=0、opacity 1；在 0 停 3 帧（410→460ms）后才从 0 开始 600ms 退场。一来一回，入场剩下的路程变成了跳变
- **复现**：1280×720。点「设置」后 200–250ms 内按 Esc
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`；`<repo>/.tmp/audit-2026-11-16/E/remote-E-probe-summary.json`

### E-04（中 · ux-logic · 已证实）搜索框里有字时按 Esc，整个设置直接关掉，搜索词也丢了；没有先清空搜索

- **位置**：设置搜索框。src/settings/SettingsScreen.svelte:651-659（onDrawerKeydown 收到 Esc 一律 onClose）
- **官方**：osu.Game/Graphics/UserInterface/FocusedTextBox.cs:86-93：有文本时 Back 先清空文本，文本为空才放行，由浮层关闭
- **实测**：远端：搜索框填「音量」后按 Esc，900ms 后 settings-screen 数为 0，抽屉关闭；再打开时搜索词为空
- **复现**：1280×720。打开设置，键入「音量」，按 Esc
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-E-probe-summary.json`

### E-05（中 · ux-logic · 已证实）点抽屉外变暗的区域，设置不会关

- **位置**：设置抽屉外的暗区。src/App.svelte:1584（.screen-dim 只做视觉，没有点击处理）
- **官方**：osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs:78-91：点在浮层范围外就 Hide()
- **实测**：远端 E-edges：点 (1000,400) 后 outside=false，抽屉仍开着。只能用 Esc、工具栏按钮或「关闭」关
- **复现**：1280×720。打开设置，点右侧暗区
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`

### E-06（中 · animation-timing · 已证实）通知卡片没有进场、退场、补位动画：新卡第一帧就完整出现；关掉或转入托盘时直接消失，下面的卡一帧跳上去 62–85px

- **位置**：右上通知托盘。src/shell/NotificationTray.svelte:203（`{#each items as item (item.id)}` 没有 in:/out:/animate:）
- **官方**：osu.Game/Overlays/Notifications/Notification.cs:257-267（进场从右侧滑入并淡入）、:269-286（关闭时淡出、收起）；osu.Game/Overlays/NotificationOverlayToastTray.cs:81-82（toastFlow 的 LayoutDuration 150、OutQuart，负责补位）、:143-161（转入托盘时滑出）
- **实测**：本机和远端一致。进度卡出现的第一帧 op=1、transform none，x 一直是 998.8，没有任何过渡。点失败卡的关闭后，下一帧这张卡就没了，另外两张 y 从 141.7→56.3、203.6→118.1，一帧跳 85.4px。自动转入在 5523、8179、12055ms 直接删除，没有动画
- **复现**：1280×720，选歌页。用文件框导入一个正常 .osz，再导入一个坏文件，点最上面那张卡的关闭钮；再导入一个，不动鼠标等 13s
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-import.json`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-4-annotations.txt`；`<repo>/.tmp/audit-2026-11-16/E/shots/card-error.png`

### E-07（中 · animation-timing · 已证实）删除皮肤（以及共用这个组件的删除成绩）确认框瞬间出现、瞬间消失

- **位置**：设置 → 皮肤 → 删除。src/scores/ConfirmDialog.svelte:305（`{#if open}`，没有任何 transition）
- **官方**：osu.Game/Overlays/Dialog/PopupDialog.cs:304-334：PopIn 时对话框缩放加淡入，PopOut 淡出
- **实测**：远端：点「删除」后第一帧遮罩 op=1、对话框 transform none、宽 360，就是终态，没有过渡；打开那一帧间隔 50ms（59→109ms）。点「取消」后下一帧直接卸载
- **复现**：1280×720。导入任一 .osk，设置 → 皮肤 → 删除，再点取消
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-E-dialog-summary.txt`；`<repo>/.tmp/audit-2026-11-16/E/shots/skin-delete-dialog.png`

### E-08（中 · layout · 已证实）搜索框跟着内容一起滚走；翻到下面再打字，整列会跳回顶部

- **位置**：设置内容列顶部。src/settings/SettingsScreen.svelte:776-785（搜索框只是 .settings-body 滚动内容里的普通子元素）
- **官方**：osu.Game/Overlays/SettingsPanel.cs:130-148：搜索框放在 SectionsContainer.FixedHeader 里，常驻顶部；osu.Game/Graphics/Containers/SectionsContainer.cs:272-278
- **实测**：1280×720 下点侧栏「音频」后，搜索框 top=-3088px（scrollHeight 3861）。1920×1080 滚到底，视口里没有搜索框。停在 scrollTop 3178 时键入 'a'，scrollTop 3178→0，阅读位置丢失
- **复现**：1280×720。打开设置，点侧栏「音频」，再随手键入一个字母
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-nav-scroll.json`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`；`<repo>/.tmp/audit-2026-11-16/E/shots/1920x1080-full-bottom.png`

### E-09（中 · ui-detail · 已证实）侧栏不标当前在哪个分区，鼠标悬停也没有任何反馈

- **位置**：设置左侧栏。src/settings/SettingsScreen.svelte:760-765（按钮没有 selected 状态）、:1665-1687（.settings-nav-item 没有 :hover 或选中样式）
- **官方**：osu.Game/Overlays/Settings/SidebarIconButton.cs:116-134（Selected 时显示选中条、文字变亮）；osu.Game/Overlays/Settings/SidebarButton.cs:45-48（悬停淡入背景）；osu.Game/Overlays/SettingsPanel.cs:267-276（随滚动更新 CurrentSection）；osu.Game/Overlays/Settings/SettingsSection.cs:123-177（不是当前分区的变暗）
- **实测**：连点 5 次侧栏跳转，8 个按钮的 color 始终是 rgb(243,242,247)，背景透明，也没有 aria-current。悬停「音频」600ms 后背景仍是 rgba(0,0,0,0)、颜色不变。滚到音频分区时侧栏看不出位置，分区也不变暗
- **复现**：1280×720。打开设置，点侧栏任一项，或把鼠标停在侧栏项上
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-nav-scroll.json`；`<repo>/.tmp/audit-2026-11-16/E/E-controls.json`；`<repo>/.tmp/audit-2026-11-16/E/shots/ctl-nav-hover-audio.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/1920x1080-full-bottom.png`

### E-10（中 · ui-detail · 很可能）设置项控件混用两套样式：开关和滑条是旧版胶囊，下拉按内容定宽、标签放在框外，几行左右对不齐

- **位置**：设置各分区。src/settings/SettingsScreen.svelte:1922-1960（开关 50×15 胶囊）、:1997-2065（滑条 5px 轨道 + 胶囊 nub，数值在行内）、:2209-2213（.select-field 为 inline-flex，宽度随内容）
- **官方**：pinned 官方 Settings/Sections 下全部用 Form 系控件：osu.Game/Graphics/UserInterfaceV2/FormCheckBox.cs、FormSliderBar.cs:206-281 和 :442-620；FormDropdown.cs:52（RelativeSizeAxes.X，占整行宽）、:165-197（标题在卡片里的上一行，值在下一行，箭头靠右）
- **实测**：DPR2 截图里：开关是行尾的 50×15 胶囊；滑条是细轨道加胶囊 nub，数值标签在行内。下拉宽度随内容变：「简体中文」框约 100px，「内置默认外观」框约 240px，箭头时而紧贴文字、时而靠右。标签在框外左侧。同一个「音频」分区里，偏移滑条的轨道比上面四条音量滑条短约 18px（因为「0 ms」比「60%」宽），右端对不齐
- **复现**：1280×720 或 1920×1080。打开设置，看「通用」「音频」「游玩」分区
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/shots/1280x720-section-general.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/1920x1080-full-bottom.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/ctl-checkbox-rest.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/ctl-slider-rest.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/ctl-dropdown-rest.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/skin-builtin.png`

### E-11（中 · copy · 已证实）按键配置里的键名直接是机器名：「Mouseleft」「Mouseright」；全局快捷键也会显示成「Control+Arrowright」「Bracketleft」「Backquote」「Wheelup」

- **位置**：设置 → 输入 → 配置（改键子面板）的键位槽。src/settings/keybindEditorLogic.ts:44-49（formatSlot 只把首字母大写，再用 '+' 连起来）；src/settings/KeybindsPanel.svelte:406
- **官方**：osu-framework osu.Framework/Input/ReadableKeyCombinationProvider.cs:36（用 '-' 连接）、:289-296（MouseLeft→M1、MouseRight→M2、MouseMiddle→M3）；同一文件里 Control→Ctrl、BracketLeft→[、Semicolon→;、MouseWheelUp→Wheel Up、KeypadEnter→NumpadEnter，方向键显示为 Left/Right
- **实测**：子面板截图里 osu! 左键第二槽显示「Mouseleft」，右键显示「Mouseright」。默认键表（src/settings/keybinds.ts）里还有 control、arrowright、bracketleft、backquote、semicolon、wheelup、mousemiddle、numpadenter，按 formatSlot 会显示成「Control+Arrowright」「Bracketleft」等。这几个是从代码推出来的，没逐张截图
- **复现**：1280×720。设置 → 输入 → 配置，osu! 规则集；再切到「全局快捷键」
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/shots/subpanel-full.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/subpanel-capture.png`

### E-12（中 · ui-detail · 已证实）设置标题旁的「关闭」是没换皮的浏览器原生灰按钮；标题下也少了官方的副标题

- **位置**：设置页头。src/settings/SettingsScreen.svelte:769-774（header）、:1862-1866（header button 只改了字号和内边距，底色、边框、圆角都是 UA 默认）
- **官方**：osu.Game/Overlays/SettingsOverlay.cs:29-30 和 :61：页头是标题加描述（change the way osu! behaves）；osu.Game/Overlays/Settings/SettingsHeader.cs:44-49：标题 40 号，副标题 18 号、Content2 色。官方页头没有关闭按钮
- **实测**：三个视口的截图里，「设置」右边都是一块 UA 默认灰底小按钮，字号 13.33 单位，和抽屉里其他按钮（深底、圆角、主题色）完全不是一套。标题下没有副标题行
- **复现**：任意视口打开设置，看页头
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/shots/1280x720-header.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/1024x768-full-top.png`

### E-13（低 · animation-timing · 很可能）点侧栏跳分区用的是浏览器原生平滑滚动：远端 Linux 要约 1s 才停，本机 Windows 一帧瞬跳；跳到后分区顶贴边

- **位置**：设置侧栏跳转。src/settings/SettingsScreen.svelte:644-646（scrollIntoView({ block: 'start', behavior: 'smooth' })）
- **官方**：osu-framework osu.Framework/Graphics/Containers/ScrollContainer.cs:110（DistanceDecayJump=0.01）、:555（按指数衰减追目标，90% 约 230ms）；osu.Game/Graphics/Containers/SectionsContainer.cs:49 和 :211（滚到分区时上方留 10% 视口高度）
- **实测**：远端：跳「音频」3178px，34ms 起动，90% 在 550ms，950ms 才停；跳「游玩」1560px，90% 在 386ms，670ms 停。本机 E-nav-scroll.json 第一帧就到 3178，没有过程。跳到后分区顶 secTop 只有 0–56px，没有 10% 留白
- **复现**：1280×720。打开设置，点侧栏「音频」，再点「通用」
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-nav-scroll.json`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`；`<repo>/.tmp/audit-2026-11-16/E/remote-E-probe-summary.json`

### E-14（低 · ux-logic · 已证实）关掉再打开设置，滚动位置和搜索词都被清空

- **位置**：src/App.svelte:1634-1638：每次打开都重新挂载 SettingsScreen。和 E-01、E-02 是同一个原因
- **官方**：OsuGame 里 SettingsOverlay 常驻，只 Show/Hide 不重建；osu.Game/Overlays/SettingsPanel.cs:196-207 的 PopOut 不清搜索、不重置滚动
- **实测**：远端 E-edges：关之前 scrollTop 3178，重开后为 0，搜索词丢失
- **复现**：1280×720。打开设置，滚到「音频」，关闭后再打开
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-1-annotations.txt`

### E-15（低 · input · 已证实）用 Tab 在抽屉里循环时，会跳过「了解更多关于 osu!web」「反馈问题」两个链接，键盘够不到它们

- **位置**：设置 → 通用 → 快捷操作。src/settings/drawerFocus.ts:9-15（FOCUSABLE_SELECTOR 不含 a[href]）；src/settings/SettingsScreen.svelte:660-666
- **官方**：官方没有对应物：osu-framework 没有通用的 Tab 焦点导航。这是本仓 drawerFocus.ts 自己做的焦点陷阱
- **实测**：本机和远端都一样：焦点在搜索框时按两次 Tab，落在 settings-language-select，中间只经过「运行设置向导」，两个 <a> 被跳过
- **复现**：1280×720。打开设置，焦点在搜索框，连按 Tab
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/E-controls.json`；`<repo>/.tmp/audit-2026-11-16/E/shots/ctl-focus-after-2tabs.png`；`<repo>/.tmp/audit-2026-11-16/E/remote-audit-E-4-annotations.txt`

### E-16（低 · copy · 已证实）谱面导入通知的文案生硬：进行中写「正在导入 0/共 1 个」；完成只写「导入完成」，不说导入了什么，也不提示可以点

- **位置**：通知托盘里的导入卡。src/i18n/locales/zh/storage.ts:7 和 :9（英文源在 src/i18n/strings/storage.ts:14 和 :16）
- **官方**：osu.Game/Database/RealmArchiveModelImporter.cs:116（import is initialising...）、:139（Imported {current} of {total} beatmaps）、:175-183（完成时写 Imported {谱面名}!，并加 Click to view.）
- **实测**：卡面显示「正在导入 0/共 1 个」「导入完成」。点完成卡确实会跳到选歌（present 测试通过），但卡面没有任何提示。皮肤导入已经有「，点击使用「名字」」的提示，谱面没有
- **复现**：1280×720。拖一个 .osz 到主菜单或用选歌页的文件框导入，看托盘
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/shots/card-progress-ongoing.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/card-progress-done.png`；`<repo>/.tmp/audit-2026-11-16/E/E-import.json`

### E-17（低 · ui-detail · 已证实）皮肤分区的导入是原生文件框：「选择文件 / 未选择任何文件」由浏览器按系统语言显示，不跟站内语言；导入成功后仍写「未选择任何文件」

- **位置**：设置 → 皮肤 → 导入 .osk 皮肤包。src/settings/SettingsScreen.svelte:913-918、:2224-2245（只给 ::file-selector-button 换了皮）
- **官方**：osu.Game/Overlays/Settings/Sections/SkinSection.cs 里没有导入控件，官方经拖放或导入屏导入，没有对应物
- **实测**：skin-builtin.png 和 skin-imported.png 两张截图里，导入前后旁边都写「未选择任何文件」。这段文字的语言由浏览器决定：站内切到英文、浏览器是中文时仍显示中文，反过来也一样。「选择文件」按钮比上一行的「改名」窄、高也不同
- **复现**：1280×720。设置 → 皮肤，用文件框导入一个 .osk
- **证据**：`<repo>/.tmp/audit-2026-11-16/E/shots/skin-builtin.png`；`<repo>/.tmp/audit-2026-11-16/E/shots/skin-imported.png`

**覆盖**

- 设置抽屉进出场：用 rAF 逐帧采样 .settings-overlay 的 x 和透明度，再取 getAnimations，与 framework OutQuint 比对。入场比官方晚 1 帧起动，之后曲线误差小于 0.02，时长 600/300 ms 对得上。流畅度两边都测：本机 --gpu、DPR2、RDP 下 32Hz（测帧间隔、longtask、LoAF）；远端 RTX 4090D、60Hz，各连开连关 3 次。交互边界：打开途中按 Esc、关闭途中重开、连点、点抽屉外、各步骤按 Esc、焦点去向、打字交给搜索框、弹出/收起音效
- 侧栏导航：点击滚动曲线（5 段距离，记起动时间、90% 时间、停稳时间）；选中态与悬停态（计算样式 + DPR2 裁切）；子面板打开时侧栏收起成 70 宽的样子
- 搜索框：滚动后还在不在顶部、有字时按 Esc、滚到下面再打字、空结果、命中结果（DPR2 截图）
- 控件：开关、滑条、下拉、恢复默认按钮，裁切了静止、悬停、拖动、禁用几种状态（DPR2）。恢复默认按钮逐帧看出场和退场轨迹；滑条拖动取值、键盘步长（1%，与官方 0.01 一致）、数值标签宽度（恒 45px，不抖）；下拉 Esc 只关下拉不关抽屉；Tab 焦点顺序
- 改键子面板：进出场时序（300/500/600 ms OutQuint，与 SettingsOverlay.cs:107-132 一致）；打开途中按 Esc 只关子面板，焦点回到「配置」；捕获态、空结果、返回按钮的裁切
- 皮肤分区：内置皮肤、导入长名皮肤后、改名行（Esc 只关改名行）、删除确认框（静态截图 + 进出场逐帧）、下拉里长名的截断
- 导入：拖放遮罩淡入淡出（160 ms）；进度、完成、失败三种通知卡的进场、退场、补位逐帧；点完成卡会跳到选歌；自动转入托盘的时机。本机和远端各跑一遍
- 版式：1280×720、1920×1080、1024×768 三个视口，DPR2 下逐分区截图（8 个分区 + 侧栏 + 页头 + 搜索框 + 顶部和底部整屏），并查了 scrollWidth，确认没有横向溢出。所有 PNG 都逐张读图看过

**没查到**

- 偏移向导（OffsetWizard）的内部流程与动效：时间不够，只截了入口那一行
- 改键冲突确认框的动效；全局快捷键各分类的键名没逐张截图。E-11 里除 Mouseleft 以外的键名是从 formatSlot 代码和默认键表推出来的
- 首次运行向导、文件夹导入、皮肤随机/循环快捷键、OSD toast、成绩右键菜单（只看了它共用的 ConfirmDialog）
- 所有者 165Hz 屏上的流畅度：本机是 RDP 会话，rAF 只有约 32Hz；远端是 60Hz。帧间隔结论只在这两档上成立
- prefers-reduced-motion、Firefox/Safari、ja/ko/en 语言下的版式
- 下拉展开态的裁切：ctl-dropdown-open 的裁切框算错了，只拿到 Esc 行为的数据，没拿到展开态的像素
- impeccable detect 没跑：本次只读审计，没改 .svelte
- 已有票 89（收起侧栏断字）、84（托盘/OSD 不随缩放）没复查，也不重报

## F. 横向：动画流畅度与屏幕过渡时序（本机）

### F-01（高 · animation-smoothness · 已证实）选中谱面集时在主线程同步解压、解析整份归档：常见谱面每次切集卡 115–180 ms；集合里有大难度时，进主菜单、进选歌、切集、从游玩退回选歌都会冻住 1.4–2.4 s，常连续两段（已有票：93）

- **位置**：主菜单（点唱机）、选歌页（切集、切难度、首次进入）、游玩退回选歌。src/beatmap/osz.ts:126-155（unzipChunked，单个大条目一次 unzipSync 解完）、:272-300（loadOsz 解析集合里每一个 .osu）、:371-377（loadOszDifficulty），让出点在 :32 yieldToEventLoop（rAF）。调用方：src/screens/SongSelect.svelte:1894-1910（loadArchive 只缓存一个 setId）、:1855-1870（详情 effect 每次全局选中都重读 raw 再解析）、src/screens/songSelectRawBeatmap.ts:75、src/screens/menu/MainMenu.svelte:468（loadArchiveUncached）、src/screens/jukeboxTrack.ts:27-35
- **官方**：WorkingBeatmap.cs:228-253：谱面解析放在 Task.Factory.StartNew(…, TaskCreationOptions.LongRunning) 的后台线程上，只解析被选中的那一个难度。音频和背景从导入时已解包的文件存储读取，选中谱面时不解压 .osz。Update/Draw 线程上没有这段工作。
- **实测**：常见谱面（Mothtek - Hope & Fate，12 MB，含 11 MB 压缩过的 mp3）：切集时，IDBRequest.onsuccess 回调里 fflate 一次解压整个 mp3 条目。trace 中 osz.ts:126 自身耗时 132.5 ms，其中 fflate inflate 约 117 ms，这一帧 170–177 ms，之后还有 3 帧 24–45 ms（parser、createObjectUrl）。6 组读数：LoAF 128 / 150 / 152 / 164 / 170 ms，长任务 114–145 ms。含大难度的集合（Ice - iL，其中 [STAR GRINDER] 是 mania，24 MB、1,000,052 行）：哪怕选的是 893 字节的 [delete this plz]，也要冻结。读数：进主菜单 1357+1194 / 1535+1433 ms；主菜单→选歌 1576+2164 / 1667+2424 ms；切集 1478+2474 ms；切难度 1508 ms；autoplay 中按 Esc 回选歌 1443 / 1841 ms。所有这些 LoAF 都落在 osz.ts:32 让出之后的 rAF 续体里。12 次菜单流程中有 5 次撞上，撞不撞取决于开局随机选中了哪个集合。「1.4–2.4 s 是解析那 24 MB 难度」这一点是从归档内容推断的（它是该集合唯一的重条目），没有单独计时。
- **复现**：本机 --gpu，任一视口（1280×720@1 即可）。导入 test_map 的 2457799 Mothtek、2425501 UNDEAD CORPORATION、2383542 Ice - iL 三个 .osz。(a) 在选歌页按 → 切到 Mothtek：出现一帧约 170 ms。(b) 选中 Ice - iL 的任一难度，或在主菜单等点唱机放到它后开始游玩，或在 autoplay 中按 Esc 回选歌：画面冻住 1.4–2.4 s，常连续两段。用 Performance 面板录制，可见 LoAF 落在 osz.ts:32。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/analysis/loafs-over-95ms-all-runs.json`；`<repo>/.tmp/audit-2026-11-16/F/analysis/loafs-over-50ms-all-runs.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace/12-menu-select-next-set.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/analysis/F-01-next-set-main-events.txt`；`<repo>/.tmp/audit-2026-11-16/F/runs/1536x864@1.25-unlimited-perf/12-menu-select-next-set.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1536x864@1.25-unlimited-perf/13-menu-select-next-diff.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-default-perf/10-menu-menu-to-select.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-perf/00-menu-boot-from-nav.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf-x/06-menu-pause-open.json`

### F-02（高 · animation-smoothness · 已证实）在选歌页开关设置时，底下整页每帧重算样式并重排，持续约 1.2 s（开）/ 0.7 s（关），推屏过程顿挫

- **位置**：选歌页 + 设置抽屉。src/App.svelte:383-410（pushStep 每帧写 settingsPush，直到离目标 < 0.01 px 才停）、:1462（.screen-stage 上 style="--settings-push: calc(var(--s1) * {settingsPush})"）、:1695-1703（.screen-stage 用 left 和 width: calc(100% − push) 实现推屏）
- **官方**：OsuGame.cs:1735-1751：推屏只改 ScreenOffsetContainer.X（平移，尺寸不变，ScreenOffsetContainer 是 RelativeSizeAxes.Both，:1103-1105），回到 0 时小于 0.2 直接归零。注释原话："Avoid having everything on the screen moving by miniscule amounts (can create overhead on busy screens)"。
- **实测**：trace（1280×720）：打开设置后每帧都有一次约 425 个元素的 UpdateLayoutTree，每次 5–12 ms（最高 19.4 ms），从 +122 ms 一直持续到 +1177 ms，约 100 帧；关闭时同样持续到 +733 ms。推屏段（+150…+1300 ms）的帧间隔：1920×1080 p50 6.6 / p95 33.3 / max 62.5 ms，超过 16.7 ms 的有 22/102 帧；1280×720 p50 13.6 / p95 29.9 / max 34 ms，超过的有 15/93 帧。推屏结束后同一画面 p50 降到 1.9–3.6 ms。DPR 1.25 / 1.5 较轻（p95 13–16 ms）。
- **复现**：1920×1080@1（1280×720 也能复现）。进选歌页（有谱面、在放歌），点工具栏设置：推屏的约 1.2 s 里，背景和面板的滑动有顿挫；关抽屉的 0.7 s 同样。Performance 面板里可见每帧一次约 425 元素的 Recalculate Style 加 Layout。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/analysis/F-02-select-settings-open-per-frame-style.txt`；`<repo>/.tmp/audit-2026-11-16/F/analysis/F-02-select-settings-close-per-frame-style.txt`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace/18-menu-select-settings-open.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf/18-menu-select-settings-open.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf/raw/18-menu-select-settings-open.raw.json`

### F-03（中 · animation-timing · 已证实）每次打开设置，抽屉第一帧都要等整份设置 DOM 同步挂载完，推迟 75–134 ms 才开始滑入

- **位置**：主菜单 / 选歌页的工具栏设置按钮。src/App.svelte:1634-1637（{#if settingsOpen} 每次打开都挂载整份 SettingsScreen，关闭时卸载）；src/settings/SettingsScreen.svelte:687（onMount 里 focus 与 attachBeatSync）；Svelte fade 起手的 getComputedStyle（例如 App.svelte:1584 的 screen-dim）在同一个任务里强制样式与布局
- **官方**：SettingsPanel.cs:175-191：PopIn 先启动 600 ms 滑入，各分区用 Scheduler.AddDelayed(loadSections, TRANSITION_LENGTH / 3) 推迟 200 ms 再异步加载。注释写明是为了不让加载的顿挫压在入场动画上。分区只加载一次，之后开关只做动画。
- **实测**：12 次打开（主菜单和选歌页，第一次和第二次都有）：click 任务的 LoAF 83–132 ms，其中强制样式+布局 47–81 ms；同一帧挂载 1129–1573 个元素。trace 下从输入到下一帧 97–134 ms，perf 下长任务 73–110 ms。第二次打开仍有 26–84 ms，说明每次打开都在付这笔挂载成本，不是只有首次。
- **复现**：任一视口，在主菜单或选歌页点工具栏设置，连续开关两次；在 Performance 面板看 click 任务和抽屉第一帧。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace/04-menu-menu-settings-open.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/00-menu-select-settings-open-1.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/02-menu-select-settings-open-2.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/analysis/loafs-over-50ms-all-runs.json`

### F-04（中 · animation-smoothness · 已证实）进入选歌页时整页一次性同步构建：主菜单→选歌转场中途固定卡一帧 55–100 ms；从暂停、失败、结算回选歌时首帧推迟 33–69 ms

- **位置**：选歌页挂载。库元数据的 IDB 回调里一次渲染整页面板；src/screens/PanelLayers.svelte:50-51（每个点亮面板在节拍 effect 里调 getComputedStyle，强制样式）；src/screens/SongSelect.svelte:3056（geometry）；src/screens/background/archiveEntry.ts:9（同一回调里同步解压背景图）
- **官方**：osu-framework ScreenStack.cs:190-203：新屏先用 LoadComponentAsync 在后台加载，加载完成才调用 finishPush 开始转场，转场动画期间不承担新屏的构建。
- **实测**：主菜单→选歌，每组都复现：1280 timing 99.7 ms @+132；1280 trace 79.7 ms @+175；1920 80.7 ms @+126；1536@1.25 55.1 ms @+133（另有 57 ms @+217、86 ms @+674）；1280@1.5 77 / 67 ms。trace 展开：IDB 回调的微任务共 62.8 ms，其中脚本约 21 ms、强制 UpdateLayoutTree（844 元素）14.5 ms、强制 Layout（1375 个对象里 1018 个脏）20.8 ms；下一帧还有 21 ms。从游玩回选歌：暂停→退出的点击处理 52–54 ms（其中强制 30 ms），首帧 69 ms；失败→退出首帧 33–37 ms；结算→返回首帧 33 ms；autoplay 中 Esc 回选歌，连续 4 帧 39–49 ms（含 PixiApp dispose 8.5 ms、PanelLayers 强制样式 18.7 ms）。
- **复现**：1280×720@1，在主菜单 topLevel 点开始进选歌，Performance 面板看 +120…+180 ms 那一帧。另外分别试：游玩中暂停→退出、失败→退出、结算→返回。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/analysis/F-04-menu-to-select-hitch-main-events.txt`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace/10-menu-menu-to-select.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf/10-menu-menu-to-select.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-timing-pause/05-pause-pause-quit-to-select.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/06-menu-pause-open.trace-summary.json`

### F-05（中 · animation-smoothness · 已证实）进游玩前的过渡屏上，logo 节拍与加载动画会停顿：每局一次 95–146 ms；真实谱面另有 50–239 ms

- **位置**：PlayerLoader 显示期间，游玩屏在主线程初始化。src/engine/backdrop/blurFilter.ts:148 与 src/engine/backdrop/Backdrop.ts:349（背景模糊）、Pixi GlContextSystem getContext/getExtensions；src/audio/playTrackCache.ts:78 的 decodeAudioData.then 续体里装载谱面（本例是 taiko 转谱：src/modes/taiko/TaikoRuleset.ts:94 89 ms、:264 loadBeatmap 14 ms）；src/skin/audio/wavSynth.ts:76-176 在运行期合成打击音 38 ms
- **官方**：PlayerLoader.cs:549-559：prepareNewPlayer 里 LoadTask = LoadComponentAsync(CurrentPlayer, …)，Player 的加载（含转谱、DrawableRuleset 构建）在后台加载线程上完成，过渡屏的动画不受影响。
- **实测**：合成谱（11 组）：过渡屏 +700…+735 ms 处 LoAF 95–146 ms（import.then，Pixi 初始化：背景模糊 33–39 ms、Backdrop 24–27 ms、GL 上下文与扩展约 29 ms），接着一帧约 38 ms（wavSynth）。真实谱 autoplay（trace-x）：+1110 ms 126 ms，+1237 ms 54 ms，+2040 ms 239 ms（decodeAudioData.then → 转谱 + GC），过渡屏一直显示到 +3113 ms。其余真实谱组的 decodeAudioData.then 续体为 32–68 ms。
- **复现**：1280×720@1，在选歌页开始游玩（Ctrl+点为 autoplay）；看过渡屏显示期间（约 +0.7…+2.3 s）logo 脉动与加载圈是否停顿，Performance 面板可见 import.then 与 decodeAudioData.then 两类长帧。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace/00-results-select-to-loader-to-play-live.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/04-menu-select-to-loader-to-play.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/analysis/loafs-over-50ms-all-runs.json`

### F-06（中 · animation-smoothness · 很可能）DPR 1.5（1080p 笔记本 150% 缩放）下，指针移上选歌轮播并滚轮时，起手冻住 237–258 ms，之后还有 109–256 ms 的停顿

- **位置**：选歌页轮播的悬停与滚轮（src/screens/SongSelect.svelte 的轮播）。具体是哪块内容的栅格化成本没有定位
- **官方**：官方没有对应物：osu-framework 自绘 GL 管线，没有分块栅格化。作为对照，本仓同一操作在 DPR 1、DPR 1.25 和 1920×1080@1 下 max 7–16 ms。
- **实测**：DPR 1.5 两组都复现：perf 组 249.7 ms @+6、236.7 ms @+515；trace 组 242 ms @+20、256 ms @+780、109 ms @+1067。对应的 LoAF 没有任何脚本，blocking 为 0。trace：主线程上一次 Commit 持续 257 ms；同一时段渲染进程的 GPU 栅格化线程连续执行约 82 个 2.5–3.3 ms 的栅格化任务（DoRasterCHROMIUM）。也就是新露出或状态改变的内容在 1.5 倍缩放下栅格化太贵，堵住了提交。物理像素数相同的 1920×1080@1 不出现，说明问题出在 1.5 这个缩放比上的内容，而不是像素量。
- **复现**：Playwright 用 deviceScaleFactor 1.5、CSS 视口 1280×720，选歌页有 3 个谱面集。把鼠标移到 (0.75W, 0.5H) 的轮播面板上，滚轮 ±240 px × 6 次，每次间隔 90 ms。起手一帧约 240–258 ms。同样操作在 DPR 1 / 1.25 下 max ≤ 16 ms。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1.5-unlimited-trace-y/14-menu-select-wheel.trace-summary.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1.5-unlimited-perf/14-menu-select-wheel.json`；`<repo>/.tmp/audit-2026-11-16/F/analysis/F-06-wheel-dpr1.5-stall-threads.txt`；`<repo>/.tmp/audit-2026-11-16/F/analysis/F-06-wheel-dpr1.5-stall-main.txt`；`<repo>/.tmp/audit-2026-11-16/F/analysis/F-06-wheel-dpr1.5-stall-gpu-raster.txt`

### F-07（中 · ux-logic · 已证实）结算页按 Esc 没有反应，回不到选歌

- **位置**：结算页。src/screens/Results.svelte:132-150（onWindowKeydown 只处理 quickRetry 与保存回放）；src/App.svelte:523-545（handleGlobalKeydown 没有 Back 动作），src/shell/globalHandlers.ts 里也没有
- **官方**：OsuGame.cs:1086-1134 挂 BackReceptor；ScreenFooter.cs:76-77 与 :377-393 把 GlobalAction.Back 接到 BackButton.TriggerClick；OsuGame.cs:1379-1387 的 handleBackButton 调 ResultsScreen.OnBackButton（ResultsScreen.cs:427-436）：统计面板开着时先关面板，否则 ScreenStack.Exit 回选歌。
- **实测**：3 组（1280 timing、1280 trace、1920 perf）各按一次 Esc，keydown 已送达页面（见 raw inputs）。之后 2.5 s 内结算页仍在，没有任何屏切换。改点「返回」按钮则同一帧回到选歌。
- **复现**：任一视口，打完一局到结算页，按 Esc。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-timing-x/03-results-results-esc-probe.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-timing-x/raw/03-results-results-esc-probe.raw.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/03-results-results-esc-probe.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf-x/03-results-results-esc-probe.json`

### F-08（低 · animation-timing · 已证实）结算页退场是硬切，没有官方的 100 ms 淡出

- **位置**：结算→选歌。src/App.svelte 结算屏分支（约 :1520-1551）没有 out 过渡
- **官方**：ResultsScreen.cs:410-425：OnExiting 里 this.FadeOut(100)（skipExitTransition 时除外）。
- **实测**：3 组都是点「返回」后，results 节点消失与 song-select 节点出现落在同一时刻（距点击 −0.2…−0.8 ms），中间没有淡出帧。
- **复现**：结算页点「返回」，看结算页是瞬间消失还是有 100 ms 淡出。
- **证据**：`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-timing-x/04-results-results-to-select.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1920x1080@1-unlimited-perf-x/04-results-results-to-select.json`；`<repo>/.tmp/audit-2026-11-16/F/runs/1280x720@1-unlimited-trace-x/04-results-results-to-select.json`

**覆盖**

- 方法：在本机 Win11 + RTX 4060 Laptop 上用 Chrome 149（ANGLE D3D11，--gpu）测，被测代码是基线 3092b00f 的 vite build。帧间隔用页内 rAF 采样；长任务同时用 longtask 和 long-animation-frame（LoAF）：LoAF 带脚本 sourceCharPosition 与强制样式/布局时长，位置经 sourcemap 映射回 src。输入延迟用 Event Timing。过渡何时结束用 MutationObserver 的 DOM 静止判定，动画时长与缓动用 document.getAnimations() 记录。卡顿归因靠 CDP Tracing（devtools.timeline + V8 CPU 采样），CPU 样本按最近的 src 栈帧归账。
- 测量口径：主口径是 unlimited（--disable-gpu-vsync --disable-frame-rate-limit），这时帧间隔约等于每帧的真实成本。default 口径因为本机经 RDP，vsync 被钉在 32 Hz，只用来复核长任务。视口与 DPR 共 4 种：1280×720@1、1920×1080@1、1536×864@1.25、1280×720@1.5。共 16 组运行，约 160 段测量。每组的读数在 <repo>/.tmp/audit-2026-11-16/F/runs/<组名>/，汇总表在 <repo>/.tmp/audit-2026-11-16/F/analysis/all-runs-table.txt。审计脚本是 worktree 里的 tests/audit-F-*.tmp.spec.ts 和 .tmp/audit-F-run/*.tmp.mjs，已被 git 忽略，没有提交。
- Intro→主菜单：12 组实测 3016–3032 ms，官方 IntroTriangles 的 logo_2 = 2080 + 920 = 3000 ms（IntroTriangles.cs:181-183）。过渡期间帧 p95 ≤ 18.8 ms，没有长任务。首屏之前 bundle 求值有一个 106–223 ms 的长任务（冷启动，FCP 356–544 ms），不在过渡内。主菜单出现后，如果点唱机随机放到重谱面，会冻结，见 F-01。
- 主菜单常驻动画（logo 节拍、背景、频谱环）和 logo 点击展开：4 个视口 idle p50 1.1–1.5、p95 2.3–3.6、max ≤ 18 ms；展开 p50 1.2–2.3、max ≤ 13 ms，没有长任务。判定平滑。
- 主菜单↔选歌：主菜单→选歌每组都在固定位置卡一帧（F-04），碰上重谱面时另有秒级冻结（F-01）。选歌→主菜单 max 4–19 ms，平滑。
- 选歌页：切集（→）在常见谱面上卡 114–177 ms（F-01）。切难度、mods 浮层开和关（p50 2.5–4.8、max 9–33 ms，无长任务）平滑。滚轮在 DPR 1 / 1.25 下 max ≤ 16 ms，DPR 1.5 见 F-06。静止帧成本（面板节拍脉动、104 条三角纹 CSS 无限动画、logo）p50 在 1.6–7.4 ms 之间，组与组差异大。trace 里每帧最大的三项是 Layerize 1.2 ms、样式 1.0 ms、SharedLogo.svelte:156 的 getBoundingClientRect 强制布局 0.47 ms。差异原因没查清，所以没报成发现，和 113 第 1 条同类。
- 设置抽屉：主菜单开关一次，选歌页开关两次，抽屉内滚动 max ≤ 23 ms。首帧问题见 F-03，选歌页推屏见 F-02。在主菜单上关闭是平滑的；在选歌页关闭会带 0.7 s 推屏尾巴，同属 F-02。
- 通知面板显示/隐藏：p50 1–2 ms、max ≤ 18 ms，平滑。
- 选歌→过渡屏→游玩：合成 osu! 谱 11 组，真实谱 autoplay 4 组。从点击到 playing：合成谱 2.5–2.6 s，真实谱 2.5–3.3 s。过渡屏显示期间的卡顿见 F-05。游玩中 autoplay idle p50 1.3–5 ms、max ≤ 16.7 ms。
- 暂停相关：用合成谱（HP 0）跑了暂停、继续、点击继续门、再暂停、Esc 关闭、退出，timing 与 1920 perf 各一组。暂停层首帧延迟 18–56 ms：Gameplay.svelte:1307 的 keydown 处理耗时 40 ms，其中强制布局 18 ms；之后帧 max ≤ 20 ms。Esc 关闭到 DOM 静止 207 ms，官方是 FadeOut 200 ms（GameplayMenuOverlay.cs:37,184-188）。点击继续门平滑。从暂停退出到选歌首帧 69 ms，见 F-04。autoplay 中按 Esc 直接回选歌，与官方一致（Player.cs:1054-1058，回放中不允许暂停）。
- 失败：失败演出期间 max 18.7–20 ms，平滑。失败后退出到选歌，首帧 33–37 ms（点击处理 28–32 ms），见 F-04。
- 结算：结算出现的那一帧 33–50 ms，各组都只有 1 帧；结算页静止时 p50 0.8–2.1 ms。按 Esc 无效（F-07）；点返回是硬切，没有淡出（F-08），返回后首帧 33 ms。
- 跨屏总时长对照（1280×720@1 timing，从输入到 DOM 静止）：设置打开在主菜单 990 ms，在选歌页 1853–2053 ms（含推屏尾巴），官方滑入 600 ms OutQuint（SettingsPanel.cs:37,177）。设置关闭 722 ms / 1654–1767 ms。暂停层出现 556 ms，Esc 关闭 207 ms。选歌→playing 2.5–3.3 s。结算→选歌 0 ms，官方 100 ms。各模块自身时序对不对，留给模块审计。

**没查到**

- 没有在真实的 60 / 144 Hz 屏上直接观察掉帧：本机经 RDP，vsync 被钉在 32 Hz。文中「>16.7 ms 的帧」是 unlimited 口径下的每帧成本，换算成掉帧是推断，要在本机物理屏上复核。
- 没测 Intel 核显、DPR 2、4K。
- 暂停流程的 trace 组没跑成：审计脚本在建输出目录之前就停了 trace，是脚本的问题，不是产品问题。暂停相关的卡顿只有 LoAF 归因，没有 CPU 采样。
- F-06 没定位到具体图层：trace 没开 layers/picture 类别，只能确定主线程被 Commit 堵住 257 ms 期间，GPU 栅格化线程在连续做约 82 个 2.5–3.3 ms 的栅格化任务，不知道栅格化的是哪块内容。
- 选歌页静止帧成本在各组之间 1.6–7.4 ms 的差异没有归因。
- 以下画面的流畅度没测：taiko / catch / mania 的游玩画面、故事板、回放观看、皮肤切换、谱面导入过程。
- 缓动曲线没有逐条与官方比对：getAnimations 的读数已记在 runs/*/raw/*.raw.json 的 anims 字段，比对留给模块审计。
- 输入全部是 Playwright 合成事件（滚轮每格 240 px），没用真实鼠标或触控板。
- F-01 的秒级冻结每次分两段，但没拆清是哪两条读取路径撞在一起。本仓同一份归档有三条各自读取的路径：点唱机 loadOsz（解析整集）、详情 loadOszDifficulty、星级跟随 RawBeatmapLoader。
