import { Injectable } from '@nestjs/common';
import { SUWEBO_SONG, type SongSpec } from './song';

export interface RhythmSongResponse {
  success: boolean;
  data: SongSpec | null;
  message?: string;
}

@Injectable()
export class RhythmService {
  /** 当前只有一首曲目；返回副本，避免调用方改到共享常量。 */
  getSong(): SongSpec {
    return {
      ...SUWEBO_SONG,
      scale: [...SUWEBO_SONG.scale],
      chordRoots: [...SUWEBO_SONG.chordRoots],
      chordMinor: [...SUWEBO_SONG.chordMinor],
      bars: [...SUWEBO_SONG.bars],
    };
  }

  buildSongResponse(): RhythmSongResponse {
    try {
      return { success: true, data: this.getSong() };
    } catch (error: unknown) {
      console.error('[Rhythm] build song failed:', error);
      return { success: false, data: null, message: '曲目读取失败' };
    }
  }
}
