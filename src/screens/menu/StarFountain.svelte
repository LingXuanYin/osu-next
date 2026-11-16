<script lang="ts">
  // 05b 号票：星幕喷泉粒子（官方 `osu.Game/Screens/Menu/StarFountain.cs` 的
  // `StarFountainSpewer`），主菜单的左右两座各实例化一次；几何位置（左台/右台/锚点）由调用方
  // 通过外层容器的定位样式决定，本组件自己只在 `(0,0)` 原点喷发，不含任何"我在左边还是右边"的知识。
  //
  // 物理量全部来自 `./menuKiai.ts` 的纯函数（横向/纵向初速 + 逐点位移/缩放/透明度换算），本组件
  // 只负责"按官方 `ShootDuration=800ms` 的时间窗均匀撒粒子、每颗粒子按自己的随机寿命沿真实抛物线
  // 轨迹播完一次性动画再销毁"这层命令式外壳——纯几何/数值部分已经在 `menuKiai.test.mts` 里离线
  // 核实过，这里不重复断言数值，只保证机制存在。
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
  // 素材版权：星形用 `clip-path` 纯 CSS 描出（轮廓与底色见 `../fountain/fountainTexture.ts`，游玩内喷泉的自绘粒子共用），不使用官方资源库里的贴图名或任何二进制。
  //
  // 05c：玩家 `.osk` 里带 `star2`（旧版皮肤的喷泉星星元素名）时，调用方经 `particleSkin` 传进来，粒子改画这张图（官方 `StarFountain` 的粒子贴图是皮肤查找项，
  // `StarFountain.cs:31-35`、`:63-67`）；没传就是原来的自绘星形，观感不变。游玩内喷泉不用本组件（它画在 Pixi 画布里，见 `../fountain/KiaiGameplayFountains.ts`），与本组件共用 `menuKiai.ts` 的粒子出生参数。
  import { onDestroy } from 'svelte'
  import {
    FOUNTAIN_SHOOT_DURATION,
    FOUNTAIN_START_POSITION_X,
    FOUNTAIN_START_POSITION_Y,
    fountainParticleDurationMs,
    fountainParticleEndScale,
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
  import { FOUNTAIN_STAR_CLIP_PATH, FOUNTAIN_STAR_FILL } from '../fountain/fountainTexture.ts'

  interface Props {
    /** 官方 `StarFountainSpewer(240)`：240 颗/秒 × `ShootDuration`(0.8s) ≈ 192 颗一次喷发。必须由调用方给（主菜单传 192）。 */
    particleCount: number
    /** 注入随机源，便于视觉回归截图取到确定性构图（同 `screen-main-menu.html` demo 的"用 index
     *  生成伪随机数，画面构图逐次一致"这条理由，见该文件 script 头注释）；生产环境用 `Math.random`。 */
    rng?: () => number
    /** 皮肤里的粒子贴图：`scale` 是 `@2x` 一类的缩放标注（官方 `Texture.ScaleAdjust`），显示尺寸 = 原生像素 / `scale`；`null` / 不传 = 自绘星形。 */
    particleSkin?: { readonly url: string; readonly scale: number } | null
    /** 117（A-01）：一个官方屏幕单位的 px（喷泉在主菜单屏里，随屏幕等比缩放）；每颗粒子生成时读一次。缺省 1。 */
    unit?: () => number
  }
  let { particleCount, rng = Math.random, particleSkin = null, unit = () => 1 }: Props = $props()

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
  /** 还没生成的粒子的生成计时器：每次 `shoot()` 重开一段喷发窗口，只取消这些（官方每次 Shoot 重置 `lastShootTime`，已经生成的粒子不受影响）。 */
  let pendingSpawns: ReturnType<typeof setTimeout>[] = []
  /** 已生成粒子的消失计时器：粒子只能靠它移出 `particles`（动画是 `fill: 'forwards'`，结束后看不见但节点还在），所以 `shoot()` 不能碰它；只在组件卸载时清掉。到点自己从集合里摘掉。 */
  const pendingDespawns = new Set<ReturnType<typeof setTimeout>>()

  /**
   * 官方 `KiaiMenuFountains.Shoot()` 调用 `leftFountain.Shoot(direction)`/`rightFountain.Shoot(direction)`
   * ——每次 Shoot 是一次持续 `ShootDuration`(800ms) 的连续喷发窗口，期间按固定速率持续生成新粒子
   * （官方 `ParticleSpewer` 内部循环，`perSecond=240`）。这里用 `particleCount` 个粒子均匀分布在
   * 这个窗口内（`spawnDelayMs = (n / particleCount) * ShootDuration`），每颗粒子生成时用当时的
   * `spawnDelayMs` 求值 `fountainParticleVelocityX`（官方 `GetCurrentAngle()` 读的正是"这一刻距
   * `lastShootTime` 多久"），复现"喷发早期横向初速大、晚期反向"的时间轴形状。
   */
  export function shoot(direction: FountainDirection): void {
    // 49v：只取消还没生成的粒子；已生成的粒子按各自寿命结束后移除（消失计时器不碰）。
    for (const handle of pendingSpawns) clearTimeout(handle)
    pendingSpawns = []

    for (let n = 0; n < particleCount; n++) {
      const spawnDelayMs = (n / particleCount) * FOUNTAIN_SHOOT_DURATION
      const spawnHandle = setTimeout(() => {
        const velocityX = fountainParticleVelocityX(direction, spawnDelayMs, rng)
        const velocityY = fountainParticleVelocityY(rng)
        const durationMs = fountainParticleDurationMs(rng)
        const endScale = fountainParticleEndScale(rng)
        // 官方 `StartAngle = getRandomVariance(4)`/`EndAngle = getRandomVariance(2)`
        // （StarFountain.cs:72/73，弧度制，见 `menuKiai.ts` 头注释）。
        const startAngleRad = fountainParticleStartAngleRad(rng)
        const endAngleRad = fountainParticleEndAngleRad(rng)

        const id = nextId++
        particles = [...particles, { id, velocityX, velocityY, durationMs, endScale, startAngleRad, endAngleRad }]

        const despawnHandle = setTimeout(() => {
          pendingDespawns.delete(despawnHandle)
          particles = particles.filter((p) => p.id !== id)
        }, durationMs)
        pendingDespawns.add(despawnHandle)
      }, spawnDelayMs)
      pendingSpawns.push(spawnHandle)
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
    // 117（A-01）：轨迹与大小都是屏幕单位，按此刻的单位换成 px（粒子盒是 14 px，缩放里一并乘上）。
    const u = unit()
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
      frames.push({ transform: `translate(${x * u}px, ${y * u}px) rotate(${angleDeg}deg) scale(${scale * u})`, opacity, offset: progress })
    }
    node.animate(frames, { duration: particle.durationMs, easing: 'linear', fill: 'forwards' })
  }

  onDestroy(() => {
    for (const handle of pendingSpawns) clearTimeout(handle)
    pendingSpawns = []
    for (const handle of pendingDespawns) clearTimeout(handle)
    pendingDespawns.clear()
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
      <div
        class="star-fountain-particle"
        data-testid="star-fountain-particle"
        style:background={FOUNTAIN_STAR_FILL}
        style:clip-path={FOUNTAIN_STAR_CLIP_PATH}
        use:animateParticle={particle}
      ></div>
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
     * 不会被任何 `.tint` 皮肤规则批处理，故直接用主题色相而非无彩色底图。底色与星形轮廓在模板里按
     * `fountainTexture.ts` 的常量内联（自绘星形那一支），这里不留第二份。 */
    mix-blend-mode: plus-lighter;
    will-change: transform, opacity;
  }

  /* 皮肤贴图：图片本身就是粒子的样子，不再叠强调色底与星形裁剪；加法混合不变。 */
  .star-fountain-particle.is-skin {
    background-size: 100% 100%;
    background-repeat: no-repeat;
  }
</style>
