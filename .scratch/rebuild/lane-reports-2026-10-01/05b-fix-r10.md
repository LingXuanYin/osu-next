# 05b 修复轮 10（2026-09-26/27，核实第 7 轮收口：队列滚轮+小logo加法混合+右键顺序+条长口径+:371 flake）

断点记录：每完成一项追加一行，不改写/删除历史。已读 verify-r7.md 全文、lane-05b.md 修复轮 10 六条裁定。

## 待办（对应 lane-05b.md 六条）

1. [ ] 🟠 浮层队列滚轮被吃——目标在锚点内直接放行；.queue 加 overscroll-behavior:contain；
   端到端+拔线。
2. [ ] 🟡 选歌页小logo对外混合不是additive——查哪层祖先建了隔离组，修好后按k=1..5量像素增量。
3. [ ] 🟡 右键contextmenu顺序——关闭判定只在pointerup做，contextmenu只管preventDefault；
   端到端合成三种顺序。
4. [ ] 🟡 条长比统一成600/(0.94·460)，注释写清代理值来源与不确定度。
5. [ ] :371 负载下偶发量到非kiai值——查根因确定性修掉，不许靠重试掩盖；并发验证不再出现。
6. [ ] 最后一次改动之后跑全套（05b全套+jukebox+library整份绿；新/改拔线各自整份精确红；
   npm run check 0红）。

## 进度日志

- [完成] item1端到端：tests/05b-main-menu-overlay-gating.spec.ts新增"点唱机浮层自己的播放队列
  能正常滚动"测试——一次性setInputFiles传14份不同setId的.osz（利用input的multiple属性+
  SongSelect.svelte的$effect自动把uniqueSetRows同步进jukebox.setQueue()，不需要逐个点选），
  断言queue的scrollHeight>clientHeight、鼠标hover在队列上滚轮后scrollTop增加、对照浮层外
  （menu-logo处）滚轮仍被吞（defaultPrevented=true）。
- [完成] item3端到端：3条合成事件顺序测试（down外→contextmenu外→up内 不应关闭；
  down外→up外→contextmenu外 应该关闭；down外→up内(Windows顺序，contextmenu落在内部之后)
  不应该关闭且不preventDefault），全部用dispatchEvent精确构造，不依赖真实平台的contextmenu
  时序（不可控）。同时更正了item4(a)补·中键测试里已经过时的注释（此前说"中键与右键分两条路径"，
  round10后右键也走pointerup了）。
- [完成] npm run check（0错误0警告）+ esbuild语法自检（两个spec文件）均通过。
- [完成] 云端冒烟第一次跑：43/45绿，2处红：
  1) 既有的item4(c)测试（Alt滚轮豁免）：根因——`.click()`触发按钮后鼠标停在触发按钮上（属于
     锚点内部），紧接着的`page.mouse.wheel()`落在锚点内被item1的新豁免放行，测不出"浮层外
     滚轮被吞"这个原本要测的东西。**修法**：显式`.hover()`到menu-logo（浮层外）再滚——这是
     对既有测试的改动，changedExistingAssertions记一条（断言本身没放松，只是修正了此前"鼠标
     位置全靠上一步点击的副作用、没有显式摆到浮层外"这个不严谨的前置条件）。已验证：加了
     hover之后46/47全绿（只剩item1自己的问题）。
  2) 我自己新写的item1测试：批量导入14份合成.osz后队列只有1条（`jukebox-queue-item`计数=1，
     `beatmap-row`却是14）。排查过程（记下来避免同道重踩）：
     - 先怀疑异步时序，改成等`toHaveCount(14)`——没用，还是1条。
     - 怀疑标题相同导致`setContentHash.ts`的内容哈希判重——加了各不相同的title——没用。
     - 怀疑`setId`递增正数撞上`storage/import.ts`的"同一谱面集新版本替换"判据——改成统一-1
       （未提交默认值，绕开这条判据）——没用。
     - 改归档内`.osu`的文件名各不相同（此前全部叫`fixture.osu`）——这次真的绕过了队列
       只有1条这个问题（进展到main-menu可见性超时的新问题），但下一轮同样配置重跑又变回1条——
       **不是稳定可复现的修法，怀疑还有没摸清的偶发因素**，没有继续深挖到底（这是导入/去重
       正确性问题，不是item1这条用例想验证的"滚轮能不能滚"这件事本身）。
     - **最终方案**：绕开真实导入管线——`Toolbar.svelte`新增测试专用钩子
       `__owJukeboxFillTestQueue(n)`，直接调`jukebox.setQueue()`塞n条最小合法`JukeboxTrack`
       （id/title/previewTime/lengthMs/diffKey俱全，`load()`故意reject因为这条用例不需要真的
       播放）——与本仓`window.__ow*`一贯惯例一致（无条件暴露，onMount里注册/卸载时删除）。
       测试改成：进main-menu→page.evaluate调用这个钩子填14条→打开浮层→断言
       jukebox-queue-item计数=14→量scrollHeight/clientHeight/滚动。**实测通过**，且更快
       （8.7s vs 真实导入路径的6.6s+潜在不稳定）。
  两处都已修好并在云端验证通过，npm run check + esbuild语法自检也过了。

- [完成] item1代码：Toolbar.svelte handleWheelCapture开头加`if (!isOutside(e.target)) return`
  （目标在锚点容器内直接放行，不吞不拦）；JukeboxPopover.svelte的.queue加
  `overscroll-behavior: contain`（含头注释解释滚动链/scroll chaining的风险）。
- [完成] item3代码：Toolbar.svelte handlePointerUp的判定条件从`e.button===1`改回
  `e.button!==0`（中键+右键都在这里判定关闭，不再是中键单独）；handleContextMenuCapture
  简化到只剩`if (isOutside(e.target)) e.preventDefault()`，删掉之前"用contextmenu落点当抬起
  位置替身"的判定逻辑（那个设计建立在只验证过Chromium/Linux单一顺序的不完整实测上，核实第7轮
  抓到"外按、拖到里面抬起"被错误关闭的反例——contextmenu在Linux/macOS上约等于按下时刻发出，
  它的落点≈按下位置不是抬起位置，用它当"抬起替身"在这类场景里等价于用两次downOutside判断，
  完全看不到真实抬起位置）。两处都重写了头注释说明推翻的理由与新设计的顺序无关性论证。
- [完成] item4代码：LogoVisualiser.svelte的BAR_RATIO从`600/460`改成`600/(0.94*460)`
  （≈1.3876，官方OsuLogo.cs:159-177的SCALE_ADJUST=0.94逐字核实：彩球与频谱环visualizer各自
  独立套一层0.94缩放，都落在同一个0.94×S上，bar_length=600是相对"已缩放的size"算的，不是
  相对缩放前的S，此前直接拿S当分母少除了一次0.94）；重写了diameter prop头注释里的推导；
  design/screen-main-menu.html的--mm-bar-ratio(1.3043)本轮未同步——那份静态设计稿本身还停留
  在round7之前的innerRadius*ratio换算bug，不是本票验收对象，如实记录不算遗漏。同步更新了
  tests/05b-menu-kiai-visualiser.spec.ts里引用旧比值(260.9/65.2/130.4)的注释为新值
  (277.5/69.4/138.8)，断言阈值(>40px/>100px)不变（新比值只会让理论值更大，阈值仍有余量）。
- [完成] npm run check：0错误0警告，本机验证通过。
- [调查中] item2（小logo对外混合不是additive）：
  - 源码走查确认：main-menu链路 svg→menu-logo-wrap→mm-row(position:absolute)→
    **.menu-stage(isolation:isolate + 自己画的渐变background)**→div→body(rgb(14,14,17))；
    song-select链路 svg→menu-logo-wrap→ss-logo-facade(position:relative)→
    ss-header(position:static)→main[song-select](position:static)→div→body(同色)——全程
    没有任何一层建隔离层叠上下文，也没有任何一层有自己的background，全部透明直到body。
  - 云端诊断脚本(.tmp/05b-r10-diag.tmp.mjs，getComputedStyle逐层核对)证实上述结构差异
    （main-menu在svg与真实背景之间有isolation:isolate+own-background重合的那一层，
    song-select没有）。
  - 已实施修法：`.ss-logo-facade`加`isolation:isolate`+`background:var(--surface-1)`
    （48×48px小方块，与其周围真实背景色完全一致，选歌页没有皮肤自定义背景图这回事，不会露出
    可见方块边界）——照搬.menu-stage那个"隔离边界=自己画背景的那一层"重合的诀窍，缩小到
    logo自己的footprint范围，不影响main布局（若直接加在`<main>`本身，会因为main是
    max-width:1280px居中列布局而画出一个可见的矩形背景块，是真实的视觉回归风险，已排除这个
    方案）。
  - [完成，结论：证伪] 网络多次retry后终于跑通diag脚本（.tmp/05b-r10-blend-check.tmp.mjs，
    5根bar叠在同一角度、截图转base64→页面内Image→canvas→getImageData读像素，绕开本仓没装
    pngjs/sharp的限制；后来改成量一条7px宽横向像素带的通道值总和，抵消亚像素条宽(round9后
    D=48时官方公式≈0.754px)被抗锯齿拆到多个像素列的影响——单点采样第一次量到delta=42，
    远低于任何理论预测，加了readback验证确认setAttribute确实生效，问题出在采样宽度不够）。
    A/B实测（同一份诊断脚本，服务器槽位副本sed互换）：
      加isolation+background前：delta=90（每通道）。
      加isolation+background后：delta=84（每通道）。
    两者几乎相同（差值在测量噪声量级内，方向甚至反了）——**证伪了"补隔离边界+同色背景就能让
    对外混合变additive"这个假设**。结构性差异（main-menu的.menu-stage有isolation:isolate+
    自己画的渐变背景重合在一起；song-select这条链路全程没有任何一层建隔离/画背景，getComputedStyle
    逐层核对过）是真实观察到的事实，但从这个事实推出的"修法"没有实际效果，真正成因还在别处
    （猜测可能是浏览器GPU合成层的分层策略而非CSS层叠上下文语义本身，需要chrome://gpu级别的
    合成层树证据才能进一步定位，本轮没有条件做到那一步）。
  - [完成] 已撤回`.ss-logo-facade`的isolation+background改动（证明无效，不留在代码里）；
    SongSelect.svelte里改写成如实记录"试过什么、为什么证伪、撤回了"的完整头注释，交leader
    裁定后续（继续深挖 vs 列为已知观感偏差搁置）。npm run check重跑0错误确认。
  - 本轮调查期间云端SSH连接持续严重不稳定（"Connection closed by ... port <port>"反复出现，
    一次诊断脚本经常要重试5-10次、每次bounded retry等待数分钟才能跑通一轮），这是真实的
    基础设施问题（简单的`<remote-shell> "echo ok"`也偶发失败），不是本地命令错误——占用了本轮item2
    调查的大部分时间预算。
  - 已清理05b-r10-diag槽位，NONE_LEFT确认。

- [完成] advisor复核意见落地：
  1) item2 k=1..5复核（.tmp/05b-r10-blend-check2.tmp.mjs）：修法前delta(k=5..1)=86/70/56/36/20
     （与核实方自己的84/70/54/36/18几乎逐位吻合，确认诊断方法可信）；修法后=82/66/52/34/18——
     五个k全部几乎相同（差值2-4，噪声量级），排除了"单点在k=5处饱和掩盖差异"的疑虑。**证伪
     结论加强、不是推翻**：确认isolation+background这个修法真的没用，不是测量不够精细。
     已更新SongSelect.svelte里的注释引用这份更强的证据。
  2) item3合成顺序2的测试补了`expect(ctxMenuPrevented).toBe(false)`——显式断言"这次
     contextmenu没被preventDefault"是已知接受的次要观感瑕疵，不是漏测；防止将来有人把关闭
     判定挪回contextmenu"顺便"解决这个瑕疵却引入item3顺序1的回归而没人发现。
  两处改动都npm run check通过。

## leader 对账（2026-09-30，迁移到 Linux 环境后）

- item 5（:371 负载下偶发量到非 kiai 值）代码已做：`tests/05b-menu-kiai-visualiser.spec.ts` :403 / :411 改成两段 `expect.poll`（先等 seek 落地到
  `__owMenuTrackTimeMs`，再等尖端 > 100px），本文件进度日志漏记。「并发 ≥4 道 × ≥3 轮不再出现」待云端。
- item 2 的裁定见 leader 后续补记（本节下方）。
- item 2 裁定（2026-09-30）：不阻塞 05b 关票；登记 DEBTS D28；本轮「补隔离边界无效」不是证伪（测量点在 facade 盒子外），云端诊断 + 唯一候选修法见 `lane-05b.md`「修复轮 11」。
