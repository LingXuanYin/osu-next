/**
 * su!webo 节奏点圈 · 兴趣卡落地页（完整配乐版）
 * 单页状态切换：介绍 → 合成配乐 → 游戏 → 暂停 / 结算。
 * 配乐由节拍表在本机现场合成为 WAV，写入用户目录后用 InnerAudioContext 播放，不引用任何外部音频。
 */
import { View, Text, Canvas } from '@tarojs/components'
import Taro, { useDidHide, useDidShow, useLoad, useReady, useUnload } from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@open-dy/vibecoding-sdk-taro/ui/button'
import { CustomNavSpace } from '@/components/custom-nav-space'
import { Network } from '@/network'
import { buildChart, timingOf, type Chart, type SongSpec } from '@/game/chart'
import {
  accuracyOf,
  advance,
  computeLayout,
  createGame,
  summarize,
  tapAt,
  type GameState,
  type GameSummary,
  type Layout,
} from '@/game/engine'
import { drawGame, drawIdle, type Ctx2D, type HudLabels } from '@/game/render'
import { createFrameScheduler, createGameClock, defaultSchedulerEnv, type FrameScheduler } from '@/game/frameLoop'
import { encodeWav, synthesizeSong } from '@/game/synth'

type Mode = 'loading' | 'error' | 'intro' | 'preparing' | 'playing' | 'paused' | 'result'

type SongResponse = { success?: boolean; data?: SongSpec | null; message?: string }

type CanvasNode = {
  width: number
  height: number
  getContext: (type: '2d') => (Ctx2D & { scale?: (x: number, y: number) => void }) | null
}

type AudioCtx = ReturnType<typeof Taro.createInnerAudioContext>

const CANVAS_ID = 'landing-canvas'
const AUDIO_PATH = 'ttfile://user/suwebo-pulse-runner.wav'
const AUDIO_START_TIMEOUT_MS = 1500
const DRIFT_LIMIT_MS = 120

const HUD_LABELS: HudLabels = {
  readyText: 'READY',
  goText: 'GO',
  judgementLabels: { perfect: 'PERFECT', great: 'GREAT', good: 'GOOD', miss: 'MISS' },
}

const STEPS = [
  { n: '1', title: '看外圈', text: '每个圆圈外面有一道收缩的环' },
  { n: '2', title: '跟着节拍点', text: '环缩到和圆圈一样大时点中它' },
  { n: '3', title: '连击加分', text: '连续点中越多，每次得分越高' },
]

const TIERS = [
  { label: 'PERFECT', text: '±60ms', color: 'bg-[#36cbe2]' },
  { label: 'GREAT', text: '±110ms', color: 'bg-[#ff66ab]' },
  { label: 'GOOD', text: '±160ms', color: 'bg-[#f4f6fa]' },
  { label: 'MISS', text: '漏点', color: 'bg-[#fe2c55]' },
]

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** 触点列表：小程序端是数组，预览端可能是类数组 TouchList */
function toList(v: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(v)) return v as Array<Record<string, unknown>>
  const len = (v as { length?: unknown } | null)?.length
  if (v && typeof v === 'object' && isNum(len)) {
    return Array.from(v as ArrayLike<Record<string, unknown>>)
  }
  return []
}

function writeUserFile(filePath: string, data: ArrayBuffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const fs = Taro.getFileSystemManager()
    fs.writeFile({
      filePath,
      data,
      success: () => resolve(),
      fail: (err) => reject(err),
    })
  })
}

export default function Index() {
  const [mode, setModeState] = useState<Mode>('loading')
  const [song, setSong] = useState<SongSpec | null>(null)
  const [errorText, setErrorText] = useState('')
  const [summary, setSummary] = useState<GameSummary | null>(null)
  const [silent, setSilent] = useState(false)
  const [canvasReady, setCanvasReady] = useState(false)

  const modeRef = useRef<Mode>('loading')
  const chartRef = useRef<Chart | null>(null)
  const songRef = useRef<SongSpec | null>(null)
  const gameRef = useRef<GameState | null>(null)
  const ctxRef = useRef<Ctx2D | null>(null)
  const layoutRef = useRef<Layout | null>(null)
  const rectRef = useRef({ left: 0, top: 0, width: 0, height: 0 })
  const clockRef = useRef(createGameClock(() => Date.now()))
  const schedulerRef = useRef<FrameScheduler | null>(null)
  const audioRef = useRef<AudioCtx | null>(null)
  const audioReadyRef = useRef(false)
  const pendingPlayRef = useRef<'start' | 'resume' | null>(null)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const silentRef = useRef(false)
  const hiddenRef = useRef(false)
  const disposedRef = useRef(false)
  const initEpochRef = useRef(0)
  const initRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const setMode = useCallback((next: Mode) => {
    modeRef.current = next
    setModeState(next)
  }, [])

  const markSilent = useCallback(() => {
    silentRef.current = true
    setSilent(true)
  }, [])

  const renderFrame = useCallback(() => {
    const ctx = ctxRef.current
    const layout = layoutRef.current
    const game = gameRef.current
    if (!ctx || !layout || !game || hiddenRef.current || disposedRef.current) return
    const t = clockRef.current.time()
    advance(game, t)
    drawGame(ctx, game, layout, t, HUD_LABELS, `${(accuracyOf(game) * 100).toFixed(2)}%`)
    if (game.finished && modeRef.current === 'playing') {
      schedulerRef.current?.stop()
      audioRef.current?.stop()
      setSummary(summarize(game))
      setMode('result')
      drawIdle(ctx, layout, false)
    }
  }, [setMode])

  if (schedulerRef.current === null) {
    schedulerRef.current = createFrameScheduler(
      () => renderFrame(),
      defaultSchedulerEnv((msg) => console.log(`[rhythm-landing] ${msg}`)),
    )
  }

  const initCanvas = useCallback((attempt = 0) => {
    if (disposedRef.current || hiddenRef.current || ctxRef.current) return
    const epoch = ++initEpochRef.current
    let dpr = 2
    try {
      const info = Taro.getSystemInfoSync()
      if (isNum(info?.pixelRatio)) dpr = Math.min(3, Math.max(1, info.pixelRatio))
    } catch (error) {
      console.warn('[rhythm-landing] getSystemInfoSync failed', error)
    }
    const query = Taro.createSelectorQuery()
    query.select(`#${CANVAS_ID}`).fields({ node: true, size: true })
    query.select(`#${CANVAS_ID}`).boundingClientRect()
    query.exec((res: unknown) => {
      if (epoch !== initEpochRef.current || disposedRef.current || hiddenRef.current) return
      const list = Array.isArray(res) ? res : []
      const fields = list[0] as { node?: CanvasNode; width?: number; height?: number } | null
      const rect = list[1] as { left?: number; top?: number; width?: number; height?: number } | null
      const node = fields?.node
      const width = isNum(rect?.width) && rect!.width! > 0 ? rect!.width! : fields?.width ?? 0
      const height = isNum(rect?.height) && rect!.height! > 0 ? rect!.height! : fields?.height ?? 0
      const ctx = node ? node.getContext('2d') : null
      if (!node || !ctx || !(width > 0) || !(height > 0)) {
        if (attempt >= 8) {
          console.error('[rhythm-landing] canvas init failed', { hasNode: Boolean(node), width, height })
          return
        }
        initRetryRef.current = setTimeout(() => {
          initRetryRef.current = null
          initCanvas(attempt + 1)
        }, 150)
        return
      }
      node.width = Math.round(width * dpr)
      node.height = Math.round(height * dpr)
      if (typeof ctx.scale === 'function') ctx.scale(dpr, dpr)
      ctxRef.current = ctx
      rectRef.current = {
        left: isNum(rect?.left) ? rect!.left! : 0,
        top: isNum(rect?.top) ? rect!.top! : 0,
        width,
        height,
      }
      layoutRef.current = computeLayout(width, height)
      drawIdle(ctx, layoutRef.current, false)
      setCanvasReady(true)
    })
  }, [])

  const loadSong = useCallback(async () => {
    setMode('loading')
    try {
      const res = await Network.request({ url: '/api/rhythm/song', method: 'GET' })
      const body = (res?.data ?? null) as SongResponse | null
      if (!body?.success || !body.data) {
        console.warn('[rhythm-landing] song response invalid', body?.message)
        setErrorText(body?.message || '曲目没有加载出来')
        setMode('error')
        return
      }
      chartRef.current = buildChart(body.data)
      songRef.current = body.data
      setSong(body.data)
      setMode('intro')
    } catch (error) {
      console.error('[rhythm-landing] load song failed', error)
      setErrorText('曲目加载失败，请重试')
      setMode('error')
    }
  }, [setMode])

  useLoad(() => {
    void loadSong()
  })

  useReady(() => {
    initCanvas()
  })

  const clearPendingTimer = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = null
    }
  }, [])

  /** 音频真正开始（或超时放弃）后才开始走歌曲时间 */
  const settlePendingPlay = useCallback(
    (audioMs: number | null) => {
      const pending = pendingPlayRef.current
      if (!pending) return
      pendingPlayRef.current = null
      clearPendingTimer()
      const clock = clockRef.current
      if (pending === 'start') {
        clock.start(audioMs ?? 0)
      } else {
        if (audioMs !== null) clock.sync(audioMs)
        clock.resume()
      }
    },
    [clearPendingTimer],
  )

  const ensureAudio = useCallback((): AudioCtx | null => {
    if (audioRef.current) return audioRef.current
    try {
      const audio = Taro.createInnerAudioContext()
      audio.src = AUDIO_PATH
      audio.obeyMuteSwitch = false
      audio.onPlay(() => {
        const cur = isNum(audio.currentTime) ? audio.currentTime * 1000 : 0
        settlePendingPlay(cur)
      })
      audio.onTimeUpdate(() => {
        if (modeRef.current !== 'playing' || pendingPlayRef.current || silentRef.current) return
        const cur = audio.currentTime
        if (!isNum(cur)) return
        const clock = clockRef.current
        if (Math.abs(clock.time() - cur * 1000) > DRIFT_LIMIT_MS) clock.sync(cur * 1000)
      })
      audio.onError((err) => {
        console.error('[rhythm-landing] audio error', { src: AUDIO_PATH, err })
        markSilent()
        settlePendingPlay(null)
      })
      audioRef.current = audio
      return audio
    } catch (error) {
      console.error('[rhythm-landing] createInnerAudioContext failed', { src: AUDIO_PATH, error })
      markSilent()
      return null
    }
  }, [markSilent, settlePendingPlay])

  /** 让音频开始播放；失败或超时就静音继续，游戏时钟不等 */
  const playAudio = useCallback(
    (kind: 'start' | 'resume') => {
      const clock = clockRef.current
      const audio = silentRef.current ? null : ensureAudio()
      if (!audio) {
        if (kind === 'start') clock.start(0)
        else clock.resume()
        return
      }
      pendingPlayRef.current = kind
      if (kind === 'start') {
        clock.start(0)
        clock.pause()
        audio.seek(0)
      }
      clearPendingTimer()
      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null
        if (!pendingPlayRef.current) return
        console.warn('[rhythm-landing] audio did not start in time, continue silently', { src: AUDIO_PATH })
        audio.stop()
        markSilent()
        settlePendingPlay(null)
      }, AUDIO_START_TIMEOUT_MS)
      audio.play()
    },
    [clearPendingTimer, ensureAudio, markSilent, settlePendingPlay],
  )

  const prepareAudio = useCallback(async () => {
    if (audioReadyRef.current || silentRef.current) return
    const current = songRef.current
    if (!current) return
    try {
      const wav = encodeWav(synthesizeSong(current))
      await writeUserFile(AUDIO_PATH, wav)
      audioReadyRef.current = true
    } catch (error) {
      console.error('[rhythm-landing] synthesize/write audio failed', { src: AUDIO_PATH, error })
      markSilent()
    }
  }, [markSilent])

  const startGame = useCallback(async () => {
    const chart = chartRef.current
    if (!chart || !ctxRef.current || hiddenRef.current) return
    setMode('preparing')
    // 让「正在合成配乐」先渲染出来再做计算
    await new Promise<void>((resolve) => setTimeout(resolve, 30))
    await prepareAudio()
    if (disposedRef.current || hiddenRef.current) {
      setMode('intro')
      return
    }
    gameRef.current = createGame(chart)
    setSummary(null)
    setMode('playing')
    playAudio('start')
    renderFrame()
    schedulerRef.current?.start()
  }, [playAudio, prepareAudio, renderFrame, setMode])

  const pauseGame = useCallback(() => {
    if (modeRef.current !== 'playing') return
    pendingPlayRef.current = null
    clearPendingTimer()
    clockRef.current.pause()
    audioRef.current?.pause()
    schedulerRef.current?.stop()
    setMode('paused')
    renderFrame()
  }, [clearPendingTimer, renderFrame, setMode])

  const resumeGame = useCallback(() => {
    if (modeRef.current !== 'paused' || !gameRef.current) return
    setMode('playing')
    playAudio('resume')
    renderFrame()
    schedulerRef.current?.start()
  }, [playAudio, renderFrame, setMode])

  const backToIntro = useCallback(() => {
    schedulerRef.current?.stop()
    audioRef.current?.stop()
    gameRef.current = null
    setSummary(null)
    setMode('intro')
    const ctx = ctxRef.current
    if (ctx && layoutRef.current) drawIdle(ctx, layoutRef.current, false)
  }, [setMode])

  useDidHide(() => {
    if (hiddenRef.current) return
    if (modeRef.current === 'playing') pauseGame()
    hiddenRef.current = true
    initEpochRef.current += 1
    if (initRetryRef.current !== null) {
      clearTimeout(initRetryRef.current)
      initRetryRef.current = null
    }
    schedulerRef.current?.suspend()
  })

  useDidShow(() => {
    if (!hiddenRef.current) return
    hiddenRef.current = false
    schedulerRef.current?.resume()
    if (!ctxRef.current) {
      initCanvas()
      return
    }
    if (gameRef.current) renderFrame()
  })

  const dispose = useCallback(() => {
    if (disposedRef.current) return
    disposedRef.current = true
    initEpochRef.current += 1
    if (initRetryRef.current !== null) clearTimeout(initRetryRef.current)
    clearPendingTimer()
    schedulerRef.current?.dispose()
    audioRef.current?.destroy()
    audioRef.current = null
  }, [clearPendingTimer])

  useUnload(() => dispose())
  useEffect(() => () => dispose(), [dispose])

  const handleTouchStart = useCallback(
    (event: { changedTouches?: unknown; touches?: unknown }) => {
      if (modeRef.current !== 'playing' || pendingPlayRef.current) return
      const game = gameRef.current
      const layout = layoutRef.current
      if (!game || !layout) return
      const changed = toList(event?.changedTouches)
      const raw = changed.length ? changed : toList(event?.touches)
      const t = clockRef.current.time()
      for (const touch of raw) {
        let x: number | null = null
        let y: number | null = null
        if (isNum(touch?.x) && isNum(touch?.y)) {
          x = touch.x
          y = touch.y
        } else if (isNum(touch?.clientX) && isNum(touch?.clientY)) {
          x = touch.clientX - rectRef.current.left
          y = touch.clientY - rectRef.current.top
        } else if (isNum(touch?.pageX) && isNum(touch?.pageY)) {
          x = touch.pageX - rectRef.current.left
          y = touch.pageY - rectRef.current.top
        }
        if (x === null || y === null) continue
        tapAt(game, x, y, t, layout)
      }
      renderFrame()
    },
    [renderFrame],
  )

  const timing = song ? timingOf(song) : null
  const songMeta = song && timing ? `${song.bpm} BPM · ${Math.round(timing.songLengthMs / 1000)} 秒 · ${chartRef.current?.notes.length ?? 0} 个圆圈` : ''
  const showIntro = mode === 'intro' || mode === 'preparing' || mode === 'loading' || mode === 'error'
  const startText =
    mode === 'preparing'
      ? '正在合成配乐…'
      : mode === 'loading'
        ? '正在加载曲目…'
        : mode === 'error'
          ? '曲目未就绪'
          : canvasReady
            ? '开始游戏'
            : '画布准备中…'
  const canStart = mode === 'intro' && canvasReady
  const countsText = summary
    ? `PERFECT ${summary.counts.perfect} · GREAT ${summary.counts.great} · GOOD ${summary.counts.good} · MISS ${summary.counts.miss}`
    : ''
  const statText = summary ? `准确率 ${summary.accuracyText} · 最大连击 ${summary.maxCombo}x` : ''
  const scoreText = summary ? `总分 ${summary.score}` : ''

  return (
    <View className="flex h-full flex-col bg-[#15121d]">
      <CustomNavSpace />
      <View className="relative min-h-0 flex-1 overflow-hidden">
        <Canvas
          id={CANVAS_ID}
          type="2d"
          className="absolute left-0 top-0 h-full w-full"
          onTouchStart={handleTouchStart}
        />

        {showIntro ? (
          <View className="absolute inset-0 flex flex-col bg-[#15121d] px-6 pb-6">
            <View className="mt-2 flex flex-col">
              <Text className="block text-4xl font-bold leading-tight text-[#ff66ab]">su!webo</Text>
              <Text className="mt-1 block text-sm leading-5 text-[#36cbe2]">节奏点圈 · 完整配乐版</Text>
            </View>

            <View className="mt-5 flex flex-col gap-3">
              {STEPS.map((s) => (
                <View key={s.n} className="flex flex-row items-center gap-3">
                  <View className="flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-[#ff66ab]">
                    <Text className="text-sm font-bold leading-5 text-[#f4f6fa]">{s.n}</Text>
                  </View>
                  <View className="flex min-w-0 flex-1 flex-col">
                    <Text className="block text-base font-medium leading-6 text-[#f4f6fa]">{s.title}</Text>
                    <Text className="block text-sm leading-5 text-[#f4f6fa]/60">{s.text}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View className="mt-5 flex flex-row flex-wrap gap-2">
              {TIERS.map((t) => (
                <View key={t.label} className="flex flex-row items-center gap-1 rounded-md bg-white/5 px-2 py-1">
                  <View className={`size-2 rounded-full ${t.color}`} />
                  <Text className="text-xs leading-4 text-[#f4f6fa]">{`${t.label} ${t.text}`}</Text>
                </View>
              ))}
            </View>

            <View className="mt-5 flex flex-col rounded-xl border border-white/10 bg-white/5 px-4 py-3">
              {mode === 'loading' ? (
                <Text className="block text-sm leading-5 text-[#f4f6fa]/75">正在加载曲目…</Text>
              ) : null}
              {mode === 'error' ? (
                <View className="flex flex-row items-center justify-between gap-3">
                  <Text className="min-w-0 flex-1 text-sm leading-5 text-[#fe2c55]">{errorText}</Text>
                  <Button variant="outline" className="h-9 shrink-0 rounded-lg border-white/30 bg-transparent px-4 text-[#f4f6fa]" onClick={() => void loadSong()}>
                    重试
                  </Button>
                </View>
              ) : null}
              {song ? (
                <View className="flex flex-col">
                  <Text className="block text-xs leading-4 text-[#f4f6fa]/45">本局曲目</Text>
                  <Text className="mt-1 block text-lg font-medium leading-7 text-[#f4f6fa]">{song.title}</Text>
                  <Text className="block text-sm leading-5 text-[#36cbe2]">{songMeta}</Text>
                  <Text className="mt-1 block text-xs leading-4 text-[#f4f6fa]/45">配乐由节拍表在你的手机上实时合成，旋律音和圆圈一一对应</Text>
                </View>
              ) : null}
            </View>

            <View className="flex-1" />

            <Button
              className={`h-12 w-full rounded-xl bg-[#ff66ab] text-base font-medium text-[#f4f6fa] ${canStart ? '' : 'opacity-50'}`}
              onClick={canStart ? () => void startGame() : undefined}
            >
              {startText}
            </Button>
            {silent ? (
              <Text className="mt-2 block text-center text-xs leading-4 text-[#f4f6fa]/45">本机暂时放不了配乐，会以静音模式进行</Text>
            ) : null}
          </View>
        ) : null}

        {mode === 'playing' ? (
          <View
            className="absolute bottom-3 right-3 flex size-11 items-center justify-center rounded-full bg-white/10"
            onClick={pauseGame}
          >
            <Text className="text-base font-bold leading-6 text-[#f4f6fa]">II</Text>
          </View>
        ) : null}

        {mode === 'paused' ? (
          <View className="absolute inset-0 flex items-center justify-center bg-[#15121d]/70 px-8">
            <View className="flex w-full flex-col items-center rounded-2xl border border-white/10 bg-[#15121d] px-6 py-6">
              <Text className="block text-xl font-medium leading-7 text-[#f4f6fa]">已暂停</Text>
              <Button className="mt-5 h-11 w-full rounded-xl bg-[#ff66ab] text-base text-[#f4f6fa]" onClick={resumeGame}>
                继续
              </Button>
              <Button variant="outline" className="mt-3 h-11 w-full rounded-xl border-white/30 bg-transparent text-base text-[#f4f6fa]" onClick={() => void startGame()}>
                重新开始
              </Button>
              <Button variant="ghost" className="mt-2 h-11 w-full text-sm text-[#f4f6fa]/60" onClick={backToIntro}>
                回到介绍
              </Button>
            </View>
          </View>
        ) : null}

        {mode === 'result' && summary ? (
          <View className="absolute inset-0 flex items-center justify-center bg-[#15121d]/80 px-8">
            <View className="flex w-full flex-col items-center rounded-2xl border border-white/10 bg-[#15121d] px-6 py-6">
              <Text className="block text-sm leading-5 text-[#36cbe2]">本局结算</Text>
              <Text className="block text-7xl font-bold leading-none text-[#ff66ab]">{summary.rank}</Text>
              <Text className="mt-2 block text-2xl font-bold leading-8 text-[#f4f6fa]">{scoreText}</Text>
              <Text className="mt-1 block text-sm leading-5 text-[#f4f6fa]/75">{statText}</Text>
              <Text className="mt-1 block text-center text-xs leading-4 text-[#f4f6fa]/50">{countsText}</Text>
              <Button className="mt-5 h-11 w-full rounded-xl bg-[#ff66ab] text-base text-[#f4f6fa]" onClick={() => void startGame()}>
                再来一局
              </Button>
              <Button variant="ghost" className="mt-2 h-11 w-full text-sm text-[#f4f6fa]/60" onClick={backToIntro}>
                回到介绍
              </Button>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  )
}
