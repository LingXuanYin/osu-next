import { useCallback, useEffect, useRef, useState } from "react";
import { Canvas, View, Text } from "@tarojs/components";
import { useLoad, useCardTaro, useDidHide, useDidShow, useUnload } from "@tarojs/taro";
import {
  extractOpenCardLoadData,
  resolveCardData,
  type CardData,
  type OpenCardLoadData,
} from "@/services/card-data";
import { buildChart, type Chart } from "@/game/chart";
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
} from "@/game/engine";
import { drawGame, drawIdle, type Ctx2D } from "@/game/render";
import {
  createFrameScheduler,
  createGameClock,
  defaultSchedulerEnv,
  type FrameScheduler,
} from "@/game/scheduler";
import "./index.css";

type Phase = "loading" | "error" | "ready" | "playing" | "paused" | "result";

type CanvasNode = {
  width: number;
  height: number;
  getContext: (type: "2d") => (Ctx2D & { scale?: (x: number, y: number) => void }) | null;
};

type QueryFields = { node?: CanvasNode; width?: number; height?: number } | null | undefined;
type QueryRect = { left?: number; top?: number; width?: number; height?: number } | null | undefined;

type TouchPoint = { x?: unknown; y?: unknown; pageX?: unknown; pageY?: unknown };

const CANVAS_ID = "rhythm-canvas";
const INIT_RETRY_LIMIT = 8;
const COMPACT_HEIGHT = 300;
const SAMPLE_MIN_HEIGHT = 360;

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** 触点列表：卡片端是数组，预览端可能是类数组 TouchList */
function toTouchList(v: unknown): TouchPoint[] {
  if (Array.isArray(v)) return v as TouchPoint[];
  const len = (v as { length?: unknown } | null)?.length;
  if (v && typeof v === "object" && isNum(len)) {
    return Array.from(v as ArrayLike<TouchPoint>);
  }
  return [];
}

export default function IndexPage() {
  const taroRef = useRef<openCardTaro>();
  const mountedRef = useRef(true);
  const bootstrappedRef = useRef(false);
  const loadDataRef = useRef<OpenCardLoadData>();

  const [cardData, setCardData] = useState<CardData | null>(null);
  const [phase, setPhaseState] = useState<Phase>("loading");
  const [errorText, setErrorText] = useState("");
  const [canvasReady, setCanvasReady] = useState(false);
  const [compact, setCompact] = useState(false);
  const [summary, setSummary] = useState<GameSummary | null>(null);

  const phaseRef = useRef<Phase>("loading");
  const cardDataRef = useRef<CardData | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const gameRef = useRef<GameState | null>(null);
  const ctxRef = useRef<Ctx2D | null>(null);
  const layoutRef = useRef<Layout | null>(null);
  const rectRef = useRef({ left: 0, top: 0, width: 0, height: 0 });
  const clockRef = useRef(createGameClock(() => Date.now()));
  const schedulerRef = useRef<FrameScheduler | null>(null);
  const hiddenRef = useRef(false);
  const disposedRef = useRef(false);
  const initEpochRef = useRef(0);
  const initRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  /** 非游戏态画一帧静态底图 */
  const drawStatic = useCallback(() => {
    const ctx = ctxRef.current;
    const layout = layoutRef.current;
    if (!ctx || !layout || disposedRef.current || hiddenRef.current) return;
    // 开始面板贴底，上方留出示意圆圈；矮卡片放不下就不画
    drawIdle(ctx, layout, phaseRef.current === "ready" && layout.height >= SAMPLE_MIN_HEIGHT);
  }, []);

  const renderFrame = useCallback(() => {
    const ctx = ctxRef.current;
    const layout = layoutRef.current;
    const game = gameRef.current;
    const data = cardDataRef.current;
    if (!ctx || !layout || !game || !data || disposedRef.current || hiddenRef.current) return;
    const t = clockRef.current.time();
    advance(game, t);
    const acc = accuracyOf(game);
    drawGame(ctx, game, layout, t, data.views.playing, `${(acc * 100).toFixed(2)}%`);
    if (game.finished && phaseRef.current === "playing") {
      schedulerRef.current?.stop();
      setSummary(summarize(game));
      setPhase("result");
      drawIdle(ctx, layout, false);
    }
  }, [setPhase]);

  if (schedulerRef.current === null) {
    schedulerRef.current = createFrameScheduler(
      () => renderFrame(),
      defaultSchedulerEnv((msg) => console.log(`[rhythm-card] ${msg}`)),
    );
  }

  const clearInitRetry = useCallback(() => {
    if (initRetryRef.current !== null) {
      clearTimeout(initRetryRef.current);
      initRetryRef.current = null;
    }
  }, []);

  const initCanvas = useCallback(
    (attempt = 0, force = false) => {
      const taro = taroRef.current;
      if (disposedRef.current || hiddenRef.current || !taro) return;
      if (ctxRef.current && !force) return;
      if (force) clearInitRetry();
      const epoch = ++initEpochRef.current;
      let dpr = 2;
      try {
        const info = taro.getSystemInfoSync();
        if (isNum(info?.pixelRatio)) dpr = Math.min(3, Math.max(1, info.pixelRatio));
      } catch (error) {
        console.error("[rhythm-card] getSystemInfoSync failed", error);
      }
      const query = taro.createSelectorQuery();
      query.select(`#${CANVAS_ID}`).fields({ node: true, size: true });
      query.select(`#${CANVAS_ID}`).boundingClientRect();
      query.exec((res: unknown) => {
        if (epoch !== initEpochRef.current || disposedRef.current || hiddenRef.current) return;
        const list = Array.isArray(res) ? res : [];
        const fields = list[0] as QueryFields;
        const rect = list[1] as QueryRect;
        const node = fields?.node;
        const width = isNum(rect?.width) && rect!.width! > 0 ? rect!.width! : fields?.width ?? 0;
        const height = isNum(rect?.height) && rect!.height! > 0 ? rect!.height! : fields?.height ?? 0;
        const ctx = node ? node.getContext("2d") : null;
        if (!node || !ctx || !(width > 0) || !(height > 0)) {
          if (attempt >= INIT_RETRY_LIMIT) {
            console.error("[rhythm-card] canvas init failed", { attempt, hasNode: Boolean(node), width, height });
            setErrorText("画布初始化失败");
            setPhase("error");
            return;
          }
          initRetryRef.current = setTimeout(() => {
            initRetryRef.current = null;
            initCanvas(attempt + 1);
          }, 150);
          return;
        }
        node.width = Math.round(width * dpr);
        node.height = Math.round(height * dpr);
        if (typeof ctx.scale === "function") ctx.scale(dpr, dpr);
        ctxRef.current = ctx;
        rectRef.current = {
          left: isNum(rect?.left) ? rect!.left! : 0,
          top: isNum(rect?.top) ? rect!.top! : 0,
          width,
          height,
        };
        layoutRef.current = computeLayout(width, height);
        setCompact(height < COMPACT_HEIGHT);
        setCanvasReady(true);
        drawStatic();
      });
    },
    [clearInitRetry, drawStatic, setPhase],
  );

  const bootstrapCardData = useCallback(async () => {
    const taro = taroRef.current;
    if (!taro) return;
    setPhase("loading");
    const data = await resolveCardData(taro, loadDataRef.current);
    if (!mountedRef.current) return;
    if (!data) {
      setErrorText("曲目没有加载出来");
      setPhase("error");
      return;
    }
    try {
      chartRef.current = buildChart(data.song);
    } catch (error) {
      console.error("[rhythm-card] buildChart failed", error);
      setErrorText("曲目数据有误");
      setPhase("error");
      return;
    }
    cardDataRef.current = data;
    setCardData(data);
    setPhase("ready");
    drawStatic();
  }, [drawStatic, setPhase]);

  const tryBootstrapCardData = useCallback(() => {
    if (bootstrappedRef.current || !taroRef.current) return;
    bootstrappedRef.current = true;
    void bootstrapCardData();
    initCanvas();
  }, [bootstrapCardData, initCanvas]);

  useLoad((...args: unknown[]) => {
    const query = args[0] as Record<string, unknown> | undefined;
    const data = args[1] as OpenCardLoadData | undefined;
    loadDataRef.current = extractOpenCardLoadData(query, data);
    tryBootstrapCardData();
  });

  useCardTaro((taro) => {
    taroRef.current = taro;
    tryBootstrapCardData();
  });

  useDidHide(() => {
    if (hiddenRef.current) {
      console.log("[rhythm-card] hide ignored (already hidden)");
      return;
    }
    hiddenRef.current = true;
    clearInitRetry();
    initEpochRef.current += 1; // 隐藏期间返回的旧查询作废
    schedulerRef.current?.suspend();
    if (phaseRef.current === "playing") {
      clockRef.current.pause();
      setPhase("paused");
    }
  });

  useDidShow(() => {
    if (!hiddenRef.current) return; // 首次显示或重复 show
    hiddenRef.current = false;
    schedulerRef.current?.resume();
    if (!ctxRef.current) {
      initCanvas();
      return;
    }
    if (phaseRef.current === "paused" && gameRef.current) {
      renderFrame();
    } else {
      drawStatic();
    }
  });

  const dispose = useCallback(() => {
    if (disposedRef.current) return;
    disposedRef.current = true;
    mountedRef.current = false;
    initEpochRef.current += 1;
    clearInitRetry();
    schedulerRef.current?.dispose();
  }, [clearInitRetry]);

  useUnload(() => dispose());
  useEffect(() => () => dispose(), [dispose]);

  const startGame = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || !ctxRef.current || hiddenRef.current) return;
    gameRef.current = createGame(chart);
    clockRef.current.start(0);
    setSummary(null);
    setPhase("playing");
    renderFrame();
    schedulerRef.current?.start();
  }, [renderFrame, setPhase]);

  const resumeGame = useCallback(() => {
    if (!gameRef.current || hiddenRef.current) return;
    clockRef.current.resume();
    setPhase("playing");
    renderFrame();
    schedulerRef.current?.start();
  }, [renderFrame, setPhase]);

  const retryLoad = useCallback(() => {
    if (!ctxRef.current) initCanvas(0, true);
    void bootstrapCardData();
  }, [bootstrapCardData, initCanvas]);

  const handleTouchStart = useCallback(
    (event: { changedTouches?: unknown; touches?: unknown }) => {
      if (phaseRef.current !== "playing") return;
      const game = gameRef.current;
      const layout = layoutRef.current;
      if (!game || !layout) return;
      const changed = toTouchList(event?.changedTouches);
      const list = changed.length ? changed : toTouchList(event?.touches);
      const t = clockRef.current.time();
      for (const touch of list) {
        let x: number | null = null;
        let y: number | null = null;
        if (isNum(touch?.x) && isNum(touch?.y)) {
          // 标准 CanvasTouch：已是画布内坐标
          x = touch.x;
          y = touch.y;
        } else if (isNum(touch?.pageX) && isNum(touch?.pageY)) {
          x = touch.pageX - rectRef.current.left;
          y = touch.pageY - rectRef.current.top;
        }
        if (x === null || y === null) continue;
        tapAt(game, x, y, t, layout);
      }
      renderFrame();
    },
    [renderFrame],
  );

  const ready = cardData?.views.ready;
  const paused = cardData?.views.paused;
  const result = cardData?.views.result;
  const canStart = canvasReady && Boolean(chartRef.current);

  const startLabel = canStart ? ready?.startLabel ?? "" : "画布准备中…";
  const scoreText = summary ? String(summary.score) : "";
  const statLine = summary && result
    ? `${result.accuracyLabel} ${summary.accuracyText} · ${result.maxComboLabel} ${summary.maxCombo}x`
    : "";
  const countsLine = summary && cardData
    ? `${cardData.views.playing.judgementLabels.perfect} ${summary.counts.perfect}  ${cardData.views.playing.judgementLabels.great} ${summary.counts.great}  ${cardData.views.playing.judgementLabels.good} ${summary.counts.good}  ${cardData.views.playing.judgementLabels.miss} ${summary.counts.miss}`
    : "";
  const scoreLine = summary && result ? `${result.scoreLabel} ${scoreText}` : "";

  return (
    <View className="widget-root">
      <View
        className="widget-body rhythm-body"
        __lynx_timing_flag="__lynx_timing_actual_fmp"
      >
        <View className="rhythm-stage">
          <Canvas
            id={CANVAS_ID}
            type="2d"
            className="rhythm-canvas"
            onTouchStart={handleTouchStart}
          />

          {phase === "loading" ? (
            <View className="rhythm-overlay">
              <Text className="widget-state-message">正在加载曲目…</Text>
            </View>
          ) : null}

          {phase === "error" ? (
            <View className="rhythm-overlay">
              <View className="rhythm-panel">
                <Text className="widget-state-message">{errorText || "加载失败"}</Text>
                <View className="rhythm-btn rhythm-btn-primary" onClick={retryLoad}>
                  <Text className="rhythm-btn-text">重试</Text>
                </View>
              </View>
            </View>
          ) : null}

          {phase === "ready" && ready ? (
            <View className="rhythm-overlay rhythm-overlay-bottom">
              <View className="rhythm-panel">
                <Text className="rhythm-brand">{ready.brand}</Text>
                <Text className="rhythm-song">{ready.songTitle}</Text>
                <Text className="rhythm-meta">{ready.songMeta}</Text>
                <Text className="rhythm-hint">{ready.hint}</Text>
                <View
                  className={canStart ? "rhythm-btn rhythm-btn-primary" : "rhythm-btn rhythm-btn-primary is-disabled"}
                  onClick={canStart ? startGame : undefined}
                >
                  <Text className="rhythm-btn-text">{startLabel}</Text>
                </View>
              </View>
            </View>
          ) : null}

          {phase === "paused" && paused ? (
            <View className="rhythm-overlay">
              <View className="rhythm-panel">
                <Text className="rhythm-song">{paused.title}</Text>
                <View className="rhythm-btn rhythm-btn-primary" onClick={resumeGame}>
                  <Text className="rhythm-btn-text">{paused.resumeLabel}</Text>
                </View>
                <View className="rhythm-btn rhythm-btn-secondary" onClick={startGame}>
                  <Text className="rhythm-btn-text">{paused.restartLabel}</Text>
                </View>
              </View>
            </View>
          ) : null}

          {phase === "result" && result && summary ? (
            <View className="rhythm-overlay">
              <View className="rhythm-panel">
                <Text className="rhythm-meta">{result.title}</Text>
                <Text className="rhythm-rank">{summary.rank}</Text>
                <Text className="rhythm-score">{scoreLine}</Text>
                <Text className="rhythm-stat">{statLine}</Text>
                {compact ? null : <Text className="rhythm-counts">{countsLine}</Text>}
                <View className="rhythm-btn rhythm-btn-primary" onClick={startGame}>
                  <Text className="rhythm-btn-text">{result.retryLabel}</Text>
                </View>
                {compact ? null : <Text className="rhythm-hint">{result.landingHint}</Text>}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
