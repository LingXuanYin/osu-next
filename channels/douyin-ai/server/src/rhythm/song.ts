/**
 * su!webo 节奏点圈：唯一曲目的节拍表（SSOT）。
 *
 * 兴趣卡经 `/api/dy_card/data` 的 CardData.song 取用，落地页经 `GET /api/rhythm/song` 取用；
 * 两端用同一份 buildChart() 从这张表生成谱面，落地页再用它现场合成配乐，所以谱面音符和旋律逐音对齐。
 *
 * bars 每一项是一小节，按八分音符切成 beatsPerBar * stepsPerBeat 格：
 *   '.'      = 空拍
 *   '1'-'8'  = 在这一格出现一个圆圈，数字是旋律音级（scale 的下标 + 1）
 */

export interface SongSpec {
  id: string;
  title: string;
  bpm: number;
  beatsPerBar: number;
  stepsPerBeat: number;
  /** 开头只有鼓点和倒数的小节数，不出圈 */
  leadInBars: number;
  /** 结尾收束小节数，不出圈 */
  outroBars: number;
  offsetMs: number;
  /** 音级 1-8 对应的 MIDI 音高 */
  scale: number[];
  /** 每小节和弦根音（MIDI），按小节循环 */
  chordRoots: number[];
  /** 与 chordRoots 同序：true 为小三和弦，false 为大三和弦 */
  chordMinor: boolean[];
  bars: string[];
  /** 谱面落点随机种子，固定后每局路径一致 */
  seed: number;
}

export const SUWEBO_SONG: SongSpec = {
  id: 'suwebo-pulse-runner',
  title: '脉冲跑者',
  bpm: 128,
  beatsPerBar: 4,
  stepsPerBeat: 2,
  leadInBars: 2,
  outroBars: 1,
  offsetMs: 0,
  // A 自然小调：A4 B4 C5 D5 E5 F5 G5 A5
  scale: [69, 71, 72, 74, 76, 77, 79, 81],
  // Am - F - C - G
  chordRoots: [45, 41, 48, 43],
  chordMinor: [true, false, false, false],
  bars: [
    // A 段：四分音符入门
    '1.3.5.3.',
    '1.3.6.5.',
    '5.3.5.8.',
    '7.5.4.2.',
    // B 段：加入八分
    '1.3.5.65',
    '6.6.5.3.',
    '5.35.8..',
    '7.7.54.2',
    // C 段：切分
    '1.35.5.3',
    '65.3.6.8',
    '5.3.5.35',
    '7.4.5.7.',
    // D 段：高潮
    '1353.5.8',
    '6.5.3565',
    '5.53.5.8',
    '7.5.4.8.',
  ],
  seed: 20261206,
};
