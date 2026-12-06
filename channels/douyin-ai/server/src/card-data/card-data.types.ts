/**
 * 与 opencard/card-data/types.ts 保持同步（server 独立部署时随 CardDataModule 一起发布）。
 */
import type { SongSpec } from '../rhythm/song';

export type { SongSpec };

export interface ReadyViewPayload {
  brand: string;
  songTitle: string;
  songMeta: string;
  hint: string;
  startLabel: string;
}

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

export interface PausedViewPayload {
  title: string;
  resumeLabel: string;
  restartLabel: string;
}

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

export interface DyCardApiResponse {
  success: boolean;
  data: string;
  message?: string;
}
