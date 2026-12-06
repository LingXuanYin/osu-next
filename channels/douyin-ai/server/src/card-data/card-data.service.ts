import { Injectable } from '@nestjs/common';
import { SUWEBO_SONG, type SongSpec } from '../rhythm/song';
import type { CardData } from './card-data.types';

function songLengthSeconds(song: SongSpec): number {
  const barMs = (60000 / song.bpm) * song.beatsPerBar;
  const totalBars = song.leadInBars + song.bars.length + song.outroBars;
  return Math.round((totalBars * barMs + song.offsetMs) / 1000);
}

function copySong(song: SongSpec): SongSpec {
  return {
    ...song,
    scale: [...song.scale],
    chordRoots: [...song.chordRoots],
    chordMinor: [...song.chordMinor],
    bars: [...song.bars],
  };
}

@Injectable()
export class CardDataService {
  /**
   * 组装 CardData：兴趣卡全部可见文案 + 曲目节拍表。
   * 曲目只有一首且不区分用户，openId / delegateToken 不参与计算。
   */
  buildCardData(_openId?: string, _delegateToken?: string): CardData {
    const song = copySong(SUWEBO_SONG);
    return {
      contractVersion: '1.0.0',
      displayMode: 'ready',
      views: {
        ready: {
          brand: 'su!webo',
          songTitle: song.title,
          songMeta: `${song.bpm} BPM · ${songLengthSeconds(song)} 秒`,
          hint: '外圈收缩到和圆圈一样大时点它',
          startLabel: '开始挑战',
        },
        playing: {
          readyText: 'READY',
          goText: 'GO',
          judgementLabels: {
            perfect: 'PERFECT',
            great: 'GREAT',
            good: 'GOOD',
            miss: 'MISS',
          },
        },
        paused: {
          title: '已暂停',
          resumeLabel: '继续',
          restartLabel: '重新开始',
        },
        result: {
          title: '本局结算',
          scoreLabel: '总分',
          accuracyLabel: '准确率',
          maxComboLabel: '最大连击',
          retryLabel: '再来一局',
          landingHint: '落地页有同一首曲子的配乐版',
        },
      },
      song,
      meta: {
        source: 'rhythm-song',
      },
    };
  }

  buildDyCardResponse(openId?: string, delegateToken?: string): { success: boolean; data: string; message?: string } {
    try {
      const payload = this.buildCardData(openId, delegateToken);
      return {
        success: true,
        data: JSON.stringify(payload),
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '获取卡片数据失败';
      console.error('[CardData] build failed:', error);
      return {
        success: false,
        data: JSON.stringify({ error: message }),
        message,
      };
    }
  }
}
