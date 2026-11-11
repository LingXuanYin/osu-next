<script lang="ts">
  // 05b 号票：星幕喷泉粒子（官方 `osu.Game/Screens/Menu/StarFountain.cs` 的
  // `StarFountainSpewer`）。做成**可复用组件**——05b 主菜单与 05c 游玩内 `KiaiGameplayFountains`
  // 会各自实例化这个组件、传不同的 `particleCount`/`rng`，几何位置（左台/右台/锚点）由调用方
  // 通过外层容器的定位样式决定，本组件自己只在 `(0,0)` 原点喷发，不含任何"我在左边还是右边"的知识。
  //
  // 物理量全部来自 `./menuKiai.ts` 的纯函数（横向/纵向初速 + 逐点位移/缩放/透明度换算），本组件
  // 只负责"按官方 `ShootDuration=800ms` 的时间窗均匀撒粒子、每颗粒子按自己的随机寿命沿真实抛物线
  // 轨迹播完一次性动画再销毁"这层命令式外壳——纯几何/数值部分已经在 `menuKiai.test.mts` 里离线
  // 核实过，这里不重复断言数值，只保证机制存在（CLAUDE.md「无 GPU 开发机」条款：本机只验证机制，
  // 不对流畅度下结论）。
  //
  // 修复轮 3（leader 裁定 2026-09-23 item 7）：此前用单段 CSS `@keyframes`（只有起点/终点两个
  // 关键帧）+ 一条共享缓动曲线驱动 `translate`，X/Y 两个分量被迫用同一条时间曲线插值，画出来的
  // 永远是原点到终点之间的一条直线段（只是沿线速度不均匀），不是真实的抛物线弧；起始缩放也曾
  // 写死成找不到官方依据的 `0.3`。现在改成：每颗粒子出生时用 `fountainParticlePositionAtProgress`/
  // `fountainParticleScaleAtProgress`/`fountainParticleAlphaAtProgress` 沿寿命采样若干个中间点，
  // 用 Web Animations API（`Element.animate()`）逐点摆位——X 分量在各采样点间天然保持线性（本就
  // 无重力项），Y 分量因为采样点本身就落在真实的二次曲线上，连出来的折线在采样密度足够时视觉上
  // 就是一条平滑的抛物线弧。采样点数 `TRAJECTORY_SAMPLES` 是渲染平滑度的实现选择，不是官方数值
  // （官方是连续逐帧求值，没有"关键帧数"这个概念）。
  //
  // 素材版权：星形用 `clip-path` 纯 CSS 描出，不使用官方资源库里的贴图名或任何二进制。
  //
  // 05c：玩家 `.osk` 里带 `star2`（旧版皮肤的喷泉星星元素名）时，调用方经 `particleSkin` 传进来，粒子改画这张图（官方 `StarFountain` 的粒子贴图是皮肤查找项，
  // `StarFountain.cs:31-35`、`:63-67`）；没传就是原来的自绘星形，观感不变。游玩内喷泉不用本组件（它画在 Pixi 画布里，见 `../fountain/KiaiGameplayFountains.ts`）。
  import { onDestroy } from 'svelte'
  import {
    FOUNTAIN_SHOOT_DURATION,
    FOUNTAIN_PARTICLE_DURATION_MIN,
    FOUNTAIN_PARTICLE_DURATION_MAX,
    FOUNTAIN_START_POSITION_X,
    FOUNTAIN_START_POSITION_Y,
    fountainParticleVelocityX,
    fountainParticleVelocityY,
    fountainParticlePositionAtProgress,
    fountainParticleScaleAtProgress,
    fountainParticleAlphaAtProgress,
    fountainParticleStartAngleRad,
    fountainParticleEndAngleRad,
    fountainParticleAngleAtProgressRad,
    type FountainDirection,
  } from './menuKiai.ts'

  interface Props {
    /** 官方 `StarFountainSpewer(240)`：240 颗/秒 × `ShootDuration`(0.8s) ≈ 192 颗一次喷发。
     *  默认值降到 60——**不是因为本机软件渲染卡顿而削减**（CLAUDE.md 明令禁止那条理由），
     *  而是本组件面向两个调用方共用：05c 游玩内喷泉一局里会被反复触发很多次，默认给一个两处都
     *  能接受的密度，05b/05c 各自若认为需要更接近官方密度，按自己的性能预算传 `particleCount`
     *  覆盖（构造性可调，不是写死的性能妥协）。 */
    particleCount?: number
    /** 注入随机源，便于视觉回归截图取到确定性构图（同 `screen-main-menu.html` demo 的"用 index
     *  生成伪随机数，画面构图逐次一致"这条理由，见该文件 script 头注释）；生产环境用 `Math.random`。 */
    rng?: () => number
    /** 皮肤里的粒子贴图：`scale` 是 `@2x` 一类的缩放标注（官方 `Texture.ScaleAdjust`），显示尺寸 = 原生像素 / `scale`；`null` / 不传 = 自绘星形。 */
    particleSkin?: { readonly url: string; readonly scale: number } | null
  }
  let { particleCount = 60, rng = Math.random, particleSkin = null }: Props = $props()

  /** 自绘星形的盒子边长（`.star-fountain-particle` 的 CSS 尺寸）：皮肤贴图的中心摆在与它同一个位置上。 */
  const DEFAULT_BOX = 14
  /** 皮肤贴图量出来的显示尺寸；贴图没解码完（或解码失败）时为 `null`，继续画自绘星形。 */
  let skinBox = $state<{ w: number; h: number } | null>(null)
  $effect(() => {
    const skin = particleSkin
    skinBox = null
    if (!skin) return
    let alive = true
    const img = new Image()
    img.onload = () => {
      if (alive && img.naturalWidth > 0 && img.naturalHeight > 0) skinBox = { w: img.naturalWidth / skin.scale, h: img.naturalHeight / skin.scale }
    }
    img.src = skin.url
    return () => {
      alive = false
    }
  })

  /** 抛物线轨迹的采样点数（不含 progress=0 起点，共 `TRAJECTORY_SAMPLES + 1` 个关键帧）——渲染
   *  平滑度的实现选择，见头注释。 */
  const TRAJECTORY_SAMPLES = 12

  interface Particle {
    readonly id: number
    readonly velocityX: number
    readonly velocityY: number
    readonly durationMs: number
    readonly endScale: number
    readonly startAngleRad: number
    readonly endAngleRad: number
  }

  let particles = $state<Particle[]>([])
  let nextId = 0
  let pendingTimeouts: ReturnType<typeof setTimeout>[] = []

  /**
   * 官方 `KiaiMenuFountains.Shoot()` 调用 `leftFountain.Shoot(direction)`/`rightFountain.Shoot(direction)`
   * ——每次 Shoot 是一次持续 `ShootDuration`(800ms) 的连续喷发窗口，期间按固定速率持续生成新粒子
   * （官方 `ParticleSpewer` 内部循环，`perSecond=240`）。这里用 `particleCount` 个粒子均匀分布在
   * 这个窗口内（`spawnDelayMs = (n / particleCount) * ShootDuration`），每颗粒子生成时用当时的
   * `spawnDelayMs` 求值 `fountainParticleVelocityX`（官方 `GetCurrentAngle()` 读的正是"这一刻距
   * `lastShootTime` 多久"），复现"喷发早期横向初速大、晚期反向"的时间轴形状。
   */
  export function shoot(direction: FountainDirection): void {
    for (const handle of pendingTimeouts) clearTimeout(handle)
    pendingTimeouts = []

    for (let n = 0; n < particleCount; n++) {
      const spawnDelayMs = (n / particleCount) * FOUNTAIN_SHOOT_DURATION
      const spawnHandle = setTimeout(() => {
        const velocityX = fountainParticleVelocityX(direction, spawnDelayMs, rng)
        const velocityY = fountainParticleVelocityY(rng)
        const durationMs =
          FOUNTAIN_PARTICLE_DURATION_MIN + rng() * (FOUNTAIN_PARTICLE_DURATION_MAX - FOUNTAIN_PARTICLE_DURATION_MIN)
        // 官方 `EndScale = 2.2f + getRandomVariance(0.4f)`（StarFountain.cs:76）。
        const endScale = 2.2 + (rng() * 2 * 0.4 - 0.4)
        // 官方 `StartAngle = getRandomVariance(4)`/`EndAngle = getRandomVariance(2)`
        // （StarFountain.cs:72/73，弧度制，见 `menuKiai.ts` 头注释）。
        const startAngleRad = fountainParticleStartAngleRad(rng)
        const endAngleRad = fountainParticleEndAngleRad(rng)

        const id = nextId++
        particles = [...particles, { id, velocityX, velocityY, durationMs, endScale, startAngleRad, endAngleRad }]

        const despawnHandle = setTimeout(() => {
          particles = particles.filter((p) => p.id !== id)
        }, durationMs)
        pendingTimeouts.push(despawnHandle)
      }, spawnDelayMs)
      pendingTimeouts.push(spawnHandle)
    }
  }

  /**
   * Svelte action：粒子 DOM 节点一挂载就用 Web Animations API 播放一次性轨迹动画——沿寿命采样
   * `TRAJECTORY_SAMPLES + 1` 个点（含首尾），每点的位置/缩放/透明度都是 `progress` 处的精确解析值
   * （见头注释），`Element.animate()` 在相邻采样点之间做线性插值连线，采样密度足够时视觉上就是一条
   * 平滑的抛物线弧。动画本身不需要清理：粒子元素在 `durationMs` 后被上面的 `despawnHandle`
   * 从 `particles` 数组移除、DOM 节点随之销毁，动画随节点一起被浏览器回收。
   */
  function animateParticle(node: HTMLElement, particle: Particle): void {
    const frames: Keyframe[] = []
    for (let i = 0; i <= TRAJECTORY_SAMPLES; i++) {
      const progress = i / TRAJECTORY_SAMPLES
      const { dx, dy } = fountainParticlePositionAtProgress(particle.velocityX, particle.velocityY, particle.durationMs, progress)
      const scale = fountainParticleScaleAtProgress(particle.endScale, progress)
      const opacity = fountainParticleAlphaAtProgress(progress)
      // 修复轮 4 item 5：官方 `StartPosition=(0,50)`——常量偏移，叠加在每一个 progress（含 0）
      // 上，不是只在出生瞬间生效一次（见 `menuKiai.ts` 头注释引用的官方 `PositionAtTime` 源码）。
      const x = dx + FOUNTAIN_START_POSITION_X
      const y = dy + FOUNTAIN_START_POSITION_Y
      // 官方 `AngleAtTime` 返回弧度，`rotate()` 需要角度——渲染层自己换算，不污染纯数值核。
      const angleRad = fountainParticleAngleAtProgressRad(particle.startAngleRad, particle.endAngleRad, progress)
      const angleDeg = (angleRad * 180) / Math.PI
      frames.push({ transform: `translate(${x}px, ${y}px) rotate(${angleDeg}deg) scale(${scale})`, opacity, offset: progress })
    }
    node.animate(frames, { duration: particle.durationMs, easing: 'linear', fill: 'forwards' })
  }

  onDestroy(() => {
    for (const handle of pendingTimeouts) clearTimeout(handle)
    pendingTimeouts = []
  })
</script>

<div class="star-fountain" data-testid="star-fountain">
  {#each particles as particle (particle.id)}
    {#if skinBox && particleSkin}
      <div
        class="star-fountain-particle is-skin"
        data-testid="star-fountain-particle"
        data-skin-particle="true"
        style:width="{skinBox.w}px"
        style:height="{skinBox.h}px"
        style:left="{(DEFAULT_BOX - skinBox.w) / 2}px"
        style:top="{(DEFAULT_BOX - skinBox.h) / 2}px"
        style:background-image="url({particleSkin.url})"
        use:animateParticle={particle}
      ></div>
    {:else}
      <div class="star-fountain-particle" data-testid="star-fountain-particle" use:animateParticle={particle}></div>
    {/if}
  {/each}
</div>

<style>
  /* 定位由调用方决定（外层容器 `position:absolute; left/right/bottom:…`），本组件自己只是一个
   * 0 尺寸的喷发原点，粒子相对它平移。 */
  .star-fountain {
    position: absolute;
    inset: 0;
    width: 0;
    height: 0;
    pointer-events: none;
  }

  .star-fountain-particle {
    position: absolute;
    left: 0;
    top: 0;
    width: 14px;
    height: 14px;
    /* Additive 混合近似（官方 `Blending.Additive`）；无彩色不适用——星星本身就是强调色，
     * 不会被任何 `.tint` 皮肤规则批处理，故直接用主题色相而非无彩色底图。 */
    background: hsl(var(--accent-h, 268) 85% 72%);
    clip-path: polygon(50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%);
    mix-blend-mode: plus-lighter;
    will-change: transform, opacity;
  }

  /* 皮肤贴图：图片本身就是粒子的样子，不再叠强调色底与星形裁剪；加法混合不变。 */
  .star-fountain-particle.is-skin {
    background-color: transparent;
    background-size: 100% 100%;
    background-repeat: no-repeat;
    clip-path: none;
  }
</style>
