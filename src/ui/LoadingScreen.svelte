<script lang="ts">
  /* Shared fallback for every top-level screen's `{#await import(...)}` in App.svelte — replaces the
   * old bare `<p class="dim center">加载中…</p>`, which read as an unstyled placeholder rather than a
   * deliberate part of the app.
   *
   * 这一版不是"自己画个圈"，而是照着官方 ppy/osu 客户端真正在用的加载视觉复刻**结构**（不是资源）。
   * 参考的三个官方组件与被借用的具体特征：
   *
   * 1) osu.Game/Graphics/UserInterface/LoadingSpinner.cs —— 官方全局复用的那个 spinner。
   *    · 形态不是"灰色轨道环 + 彩色一段"，而是一个 **circle-notch**：FontAwesome.Solid.CircleNotch，
   *      一条粗弧线、顶部留一个小缺口、没有背后的轨道环。下面 <svg> 用 stroke-dasharray 复刻这个
   *      ~327° 缺口环（自己画的路径，没有引用官方/FA 的图标文件）。
   *    · 自转很慢：官方 `spin_duration = 3150`（ms/圈）。之前那版 900ms 的转速在官方语汇里属于
   *      "出错了在疯转"，官方的加载感是**从容**的。
   *    · 带盒模式（`withBox: true`，官方默认）：spinner 装在一个 masking、CornerRadius 20 的
   *      60×60 深色盒子里，盒内铺一层 alpha 0.2 的装饰几何（官方是 TrianglesV2 三角形），图标只占
   *      盒子的 0.6。下面复刻了这个"盒 + 内部低透明度几何纹理 + 0.6 占比图标"的三层结构，但把官方的
   *      三角形换成本项目自己的签名几何——统一 --shear 角度的平行四边形碎块（版权边界：不照搬官方
   *      美术母题）；它们也和官方 TrianglesV2 一样带 Velocity，缓慢向上飘。
   *    · 尺寸直接照搬 LoadingLayer.Update() 的 Clamp(Min(w,h) * 0.25, 20, 80)，CSS 写成
   *      clamp(20px, 25vmin, 80px)。
   *    · **最有辨识度的一点**：盒子本身不是匀速转，而是跟着音乐每拍 `targetRotation += 90`，
   *      `RotateTo(..., beatLength, Easing.InOutQuart)`——一格一格"咔、咔"地走 90°。而盒内的装饰
   *      三角形反向补偿 `triangles.Rotation = -MainContents.Rotation` 保持正立。这里没有音轨可以对拍，
   *      于是取官方自己的降级规则（beatLength < 600ms 时加倍并隔拍触发）得到 1000ms/格，也就是
   *      4000ms 走完一圈的四段 InOutQuart。图标的匀速慢转叠在盒子的分段转上——两层转速正是官方的做法。
   *    · PopIn 里 alpha 先压到 0.01 停 50ms 再淡入，官方注释写明是为了"加载很快时不要闪一下"。
   *      Web 上懒加载 chunk 命中缓存时只要几 ms，这个语义更重要，所以整体入场延迟 120ms 才开始淡入：
   *      够快的切屏用户根本看不到它。
   *
   * 2) osu.Game/Screens/Menu/OsuLogo.cs —— 主菜单大 logo 的呼吸感。
   *    · 官方的"心跳"是 **先快收后慢放**，不是对称正弦：`ScaleTo(1 - 0.02f * amp, 60, Easing.Out)`
   *      然后 `ScaleTo(1, beatLength * 2, Easing.OutQuint)`。幅度只有 2%——之前那版 scale(1.15) 的
   *      呼吸方块比官方夸张了七倍。
   *    · ripple：每拍复制一层放大到 `* (1 + 0.04f)`、alpha 从 0.15 淡出，时长一个 beat，OutQuint。
   *      下面的 .ripple 就是这个：同样一个 beat / OutQuint / 不跟着转；只有幅度和起始 alpha 按
   *      "视觉等效"重标定过（官方那两个数是相对几百 px 的大 logo 和亮色精灵定的，照抄到 80px 的
   *      深底小盒子上就是完全看不见 —— 第 2/4 轮截图实测，见下方 @keyframes ls-ripple 的注释）。
   *
   * 3) osu.Game/Screens/Play/PlayerLoader.cs —— 进游戏前那个加载 screen 的入场节奏。
   *    · 内容 `ScaleTo(1, 650, Easing.OutQuint)`（从 0.7 起）+ `FadeIn(500)`；文字信息再 **Delay(500)**
   *      之后才淡入。下面的 .ls-mark 与 .label 用的就是这两组数值——先出现视觉锚点，文字后到。
   *
   * 配色/材质走本项目自己的 token（--accent-bright / --surface / --glow-soft），且严格遵守 P1
   * "去渐变纯色扁平化"：全文件没有任何 gradient，纵深只由纯色 + 描边 + box-shadow glow 表达。
   *
   * 仍然刻意 **不是** GameplayTransition.svelte：那个是选歌 → 游玩这一次移交专用的、~3.3s 最短驻留、
   * 绑定谱面预览音频的整场戏（频谱 + 封面 + 音符密度脊线）。其余每次屏幕切换都只是一个几毫秒就 resolve
   * 的 lazy import()，要的是一个轻量的"有事在发生"标记。
   *
   * 被 App.svelte 静态 import（和 GameplayTransition 一样），否则它自己就会先触发一次它要消灭的
   * "加载中" 闪烁。 */

  let { label = '加载中…' }: { label?: string } = $props()
</script>

<div class="loading-screen" role="status" aria-live="polite">
  <div class="ls-mark">
    <!-- OsuLogo 的 ripple：不参与旋转，每"拍"扩到 +4% 后淡出。 -->
    <span class="ripple" aria-hidden="true"></span>

    <!-- LoadingSpinner 的 MainContents：每拍 +90°，Easing.InOutQuart。 -->
    <div class="stepper">
      <div class="pulse">
        <div class="box">
          <!-- 官方是盒内 alpha 0.2 的三角形纹理，反向补偿保持正立；这里换成本项目的平行四边形碎块。 -->
          <div class="facets" aria-hidden="true">
            <span></span><span></span><span></span><span></span><span></span><span></span>
            <span></span><span></span><span></span><span></span><span></span><span></span>
          </div>

          <!-- circle-notch：~327° 弧 + 顶部缺口，自转 3150ms/圈（官方 spin_duration）。 -->
          <svg class="notch" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
            <circle cx="50" cy="50" r="41" transform="rotate(-73.5 50 50)" />
          </svg>
        </div>
      </div>
    </div>
  </div>

  {#if label}
    <p class="label">{label}</p>
  {/if}
</div>

<style>
  /* 官方缓动的 CSS 近似（只在本组件内定义，不污染全局 token）。 */
  .loading-screen {
    --e-out-quint: cubic-bezier(0.22, 1, 0.36, 1); /* Easing.OutQuint */
    --e-in-out-quart: cubic-bezier(0.76, 0, 0.24, 1); /* Easing.InOutQuart */
    --e-out: cubic-bezier(0.33, 0, 0.67, 1); /* Easing.Out */

    /* 官方 LoadingLayer.Update()：
         MainContents.Size = Math.Clamp(Math.Min(DrawWidth, DrawHeight) * 0.25f, 20, 80)
       —— 直接照搬这条公式，CSS 里 min(w,h) 就是 vmin。全屏时落在 80px 上限，
       窄容器里会自己缩下去，不会顶破版面。 */
    --box: clamp(20px, 25vmin, 80px);
    /* 无音轨可对拍：取官方 beatLength < 600ms 时"加倍并隔拍"的降级结果。 */
    --beat: 1000ms;

    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s5);

    /* LoadingSpinner.PopIn 的"快加载不要闪"语义：先什么都不显示，撑过 120ms 才开始淡入。 */
    opacity: 0;
    animation: ls-appear 500ms var(--e-out-quint) 120ms forwards;
  }

  /* PlayerLoader 的内容入场：scale 0.7 → 1 / 650ms / OutQuint。 */
  .ls-mark {
    position: relative;
    width: var(--box);
    height: var(--box);
    display: grid;
    place-items: center;
    animation: ls-enter 650ms var(--e-out-quint) 120ms backwards;
  }

  /* OsuLogo 的 ripple：+4% 扩张、alpha 0.15 起淡出、一个 beat、OutQuint，且不跟随旋转。 */
  .ripple {
    position: absolute;
    inset: 0;
    border: 2px solid var(--accent);
    border-radius: var(--r3);
    opacity: 0;
    animation: ls-ripple var(--beat) var(--e-out-quint) infinite;
  }

  /* LoadingSpinner：每拍 +90°，一格 InOutQuart 走满一个 beat；四格一圈。 */
  .stepper {
    width: 100%;
    height: 100%;
    animation: ls-step calc(var(--beat) * 4) var(--e-in-out-quart) infinite;
  }

  /* OsuLogo 的心跳：60ms 快收 2%，再用 OutQuint 慢放回去（非对称，不是呼吸正弦）。 */
  .pulse {
    width: 100%;
    height: 100%;
    animation: ls-pulse var(--beat) infinite;
  }

  /* LoadingSpinner 的带盒形态：masking 容器 + 深色底 + 描边（纯色，无渐变）。 */
  .box {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    overflow: hidden;
    /* 官方 CornerRadius 20 / 60px ≈ 33%，是个很圆的 squircle。这里收到 --r3（10/80 ≈ 12%）：
       一是本项目的圆角基调本来就偏小，二是**方角比圆角更能让那个每拍 90° 的分段旋转被看见**
       —— 而那正是官方 spinner 最有辨识度的一条。 */
    border-radius: var(--r3);
    border: 1px solid var(--line-strong);
    /* 官方那个盒子是黑底 alpha 0.7 —— 因为它盖在**明亮的内容**上，暗盒才能把 spinner 从背景里切出来。
       本项目整站是深色底，照抄"更暗的盒子"等于盒子消失（第 1 轮截图实测：只剩条纹在半空中）。
       所以取其意不取其值：盒子要比它所在的背景**更亮一档**，用 --surface-2 纯色（无渐变）。 */
    background: var(--surface-2);
    /* 扁平语言：高度感只由"比背景亮一档 + 描边 + accent glow"表达，不叠黑色投影（第 2 轮截图里
       --shadow-1 在纯深底上糊成一圈脏影）。 */
    box-shadow: var(--glow-soft);
  }

  /* 官方盒内是 alpha 0.2 的三角形纹理；这里同样低透明度、同样反向补偿保持正立。 */
  .facets {
    position: absolute;
    /* 要盖住盒子在任意旋转角下的外接圆（80px 方盒对角线 ≈ 113px），否则转到 45° 时四角会露白。 */
    width: 160%;
    height: 160%;
    animation: ls-counterstep calc(var(--beat) * 4) var(--e-in-out-quart) infinite;
  }

  /* 官方 TrianglesV2 是一层**大小不一、缓慢向上飘**的离散三角形（有 Velocity），alpha 0.2 —— 是
     "质感"，不是图形。第 1/2/4 轮我用整条通高的竖条去顶这个位置，截图上一律读成栅栏/条形码，
     第 2 轮甚至读成一道渐变高光（P1 明令禁止的观感）。这一轮改成官方那种做法的等价物：
     若干**大小不一的离散块**、缓慢上飘、被盒子裁切；只是把官方的三角形母题换成本项目自己的
     签名几何——统一 --shear 角度的平行四边形（版权边界：不照搬官方美术母题）。 */
  .facets span {
    position: absolute;
    background: #fff;
    /* 基础 skew 写在这里而不是只写在关键帧里：prefers-reduced-motion 下 animation 被关掉后，
       没有这一行的话平行四边形会退化成正方形。 */
    transform: skewX(var(--shear));
    animation: ls-drift linear infinite;
  }
  .facets span:nth-child(1)  { left: 6%;  top: 58%; width: 9px;  height: 11px; opacity: 0.075; animation-duration: 9s;    animation-delay: -1.2s; }
  .facets span:nth-child(2)  { left: 30%; top: 80%; width: 6px;  height: 8px;  opacity: 0.05;  animation-duration: 12.5s; animation-delay: -6.0s; }
  .facets span:nth-child(3)  { left: 55%; top: 34%; width: 12px; height: 14px; opacity: 0.055; animation-duration: 7.5s;  animation-delay: -3.4s; }
  .facets span:nth-child(4)  { left: 76%; top: 68%; width: 7px;  height: 9px;  opacity: 0.08;  animation-duration: 10.5s; animation-delay: -8.1s; }
  .facets span:nth-child(5)  { left: 18%; top: 22%; width: 8px;  height: 10px; opacity: 0.045; animation-duration: 11s;   animation-delay: -2.6s; }
  .facets span:nth-child(6)  { left: 64%; top: 86%; width: 11px; height: 13px; opacity: 0.05;  animation-duration: 8.2s;  animation-delay: -5.5s; }
  .facets span:nth-child(7)  { left: 44%; top: 10%; width: 6px;  height: 7px;  opacity: 0.07;  animation-duration: 13s;   animation-delay: -9.7s; }
  .facets span:nth-child(8)  { left: 86%; top: 30%; width: 10px; height: 12px; opacity: 0.045; animation-duration: 9.6s;  animation-delay: -4.3s; }
  .facets span:nth-child(9)  { left: 38%; top: 48%; width: 7px;  height: 8px;  opacity: 0.06;  animation-duration: 11.8s; animation-delay: -7.2s; }
  .facets span:nth-child(10) { left: 12%; top: 90%; width: 12px; height: 15px; opacity: 0.04;  animation-duration: 8.8s;  animation-delay: -0.4s; }
  .facets span:nth-child(11) { left: 70%; top: 16%; width: 8px;  height: 9px;  opacity: 0.065; animation-duration: 12s;   animation-delay: -10.5s; }
  .facets span:nth-child(12) { left: 26%; top: 40%; width: 10px; height: 12px; opacity: 0.038; animation-duration: 10s;   animation-delay: -3.9s; }

  /* 图标占盒子 0.6（官方 SpriteIcon 的 Scale 0.6），自转 3150ms/圈 linear。 */
  .notch {
    position: relative;
    width: 60%;
    height: 60%;
    animation: ls-spin 3150ms linear infinite;
    /* glow 而不是渐变 —— 本项目表达"发光"的唯一手段。 */
    filter: drop-shadow(0 0 5px rgba(61, 157, 255, 0.55));
  }
  .notch circle {
    fill: none;
    stroke: var(--accent-bright);
    stroke-width: 12;
    /* 2π·41 ≈ 257.6；留 ~33° 缺口 ≈ 23.6，对应 FontAwesome circle-notch 的开口比例。 */
    stroke-dasharray: 234 23.6;
  }

  /* PlayerLoader：文字比视觉锚点晚 500ms 才淡入。 */
  .label {
    margin: 0;
    color: var(--dim);
    font-size: 0.84rem;
    letter-spacing: 0.08em; /* CJK 上 0.14em 会散架，只留一点点"等待中"的呼吸感 */
    animation: ls-appear 500ms var(--e-out-quint) 620ms backwards;
  }

  @keyframes ls-appear {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes ls-enter {
    from { transform: scale(0.7); }
    to { transform: scale(1); }
  }

  @keyframes ls-spin {
    to { transform: rotate(360deg); }
  }

  /* 官方 TrianglesV2 的 Velocity：底纹持续向上飘。skew 必须写进每个关键帧里，否则会被 translate 覆盖。 */
  @keyframes ls-drift {
    from { transform: skewX(var(--shear)) translateY(70px); }
    to   { transform: skewX(var(--shear)) translateY(-70px); }
  }

  @keyframes ls-step {
    0%   { transform: rotate(0deg); }
    25%  { transform: rotate(90deg); }
    50%  { transform: rotate(180deg); }
    75%  { transform: rotate(270deg); }
    100% { transform: rotate(360deg); }
  }

  /* triangles.Rotation = -MainContents.Rotation —— 盒子转，盒内纹理保持正立。 */
  @keyframes ls-counterstep {
    0%   { transform: rotate(0deg); }
    25%  { transform: rotate(-90deg); }
    50%  { transform: rotate(-180deg); }
    75%  { transform: rotate(-270deg); }
    100% { transform: rotate(-360deg); }
  }

  @keyframes ls-pulse {
    0%   { transform: scale(1); animation-timing-function: var(--e-out); }
    6%   { transform: scale(0.98); animation-timing-function: var(--e-out-quint); }
    100% { transform: scale(1); }
  }

  /* 官方起始 alpha 0.15，但那是叠在**亮色 logo 精灵**上；这里是深底上的一圈 2px 蓝描边，
     照抄 0.15 等于看不见（第 2 轮九帧连拍里一帧都没拍到）。等效可见度调到 0.38 起。
     官方 +4% 也是相对一个几百 px 的大 logo（约 20px 位移）；这里盒子只有 80px，4% = 1.6px 等于没动，
     所以按"视觉位移等效"放大到 +18%（≈14px）而不是照抄比例。 */
  @keyframes ls-ripple {
    0%   { transform: scale(1); opacity: 0.38; }
    100% { transform: scale(1.18); opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .loading-screen { opacity: 1; animation: none; }
    .ls-mark, .ripple, .stepper, .pulse, .facets, .facets span, .notch, .label { animation: none; }
    .ripple { opacity: 0.12; }
  }
</style>
