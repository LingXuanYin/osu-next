/**
 * 测试用的最小 PCM16 单声道 WAV 编码器（19c 的合成音频夹具用）。
 * 取整用 `round(s * 32768)` 再夹到 int16 范围，保持原有夹具字节不变。
 */
export function encodeWavPcm16Mono(pcm: Float32Array, sampleRate: number): Uint8Array {
  const numFrames = pcm.length;
  const bytesPerSample = 2;
  const dataSize = numFrames * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // audioFormat = PCM int
  view.setUint16(22, 1, true); // numChannels = 1
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byteRate
  view.setUint16(32, bytesPerSample, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < numFrames; i++) {
    let s = pcm[i];
    if (s > 1) s = 1;
    if (s < -1) s = -1;
    const v = Math.max(-32768, Math.min(32767, Math.round(s * 32768)));
    view.setInt16(44 + i * 2, v, true);
  }
  return new Uint8Array(buf);
}
