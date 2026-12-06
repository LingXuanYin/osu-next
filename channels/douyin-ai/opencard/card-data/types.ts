/**
 * CardData 类型定义（SSOT）。
 * 改动时同步 server/src/card-data/card-data.types.ts 与 buildCardData() 返回值。
 * `@/services/card-data` 会 re-export 本文件全部类型。
 */

/** 曲目节拍表：与 server/src/rhythm/song.ts 的 SongSpec 字段一致 */
export interface SongSpec {
  id: string;
  title: string;
  bpm: number;
  beatsPerBar: number;
  stepsPerBeat: number;
  leadInBars: number;
  outroBars: number;
  offsetMs: number;
  scale: number[];
  chordRoots: number[];
  chordMinor: boolean[];
  bars: string[];
  seed: number;
}

/** 开始前浮层 */
export interface ReadyViewPayload {
  brand: string;
  songTitle: string;
  songMeta: string;
  hint: string;
  startLabel: string;
}

/** 游戏中画布 HUD 文案 */
export interface PlayingViewPayload {
  readyText: string;
  goText: string;
  judgementLabels: {
    perfect: string;
    great: string;
    good: string;
    miss: string;
  };
}

/** 卡片被隐藏后回来时的暂停浮层 */
export interface PausedViewPayload {
  title: string;
  resumeLabel: string;
  restartLabel: string;
}

/** 结算浮层 */
export interface ResultViewPayload {
  title: string;
  scoreLabel: string;
  accuracyLabel: string;
  maxComboLabel: string;
  retryLabel: string;
  landingHint: string;
}

export interface CardDataViews {
  ready: ReadyViewPayload;
  playing: PlayingViewPayload;
  paused: PausedViewPayload;
  result: ResultViewPayload;
}

export interface CardData {
  contractVersion: string;
  displayMode: 'ready';
  views: CardDataViews;
  song: SongSpec;
  meta?: {
    source?: string;
  };
}

/** 平台 dy_card/data 外层响应壳（固定） */
export interface DyCardApiResponse {
  success: boolean;
  data: string;
  message?: string;
}
