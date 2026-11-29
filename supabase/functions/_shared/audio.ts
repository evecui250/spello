// Shared by generate-word-audio and listening-sentence: trims silence off
// OpenAI's raw PCM, evens out the loudness so every clip plays at the same
// volume, and wraps it as a WAV file.

// Median ffmpeg mean_volume of the corpus clips (measured 2026-10-10).
const TARGET_MEAN_DB = -18.5;
const SILENCE_DB = -40;
export const SAMPLE_RATE = 24000; // OpenAI's raw PCM: 24 kHz, 16-bit signed LE, mono

// Trim leading/trailing silence (any 50 ms window quieter than -40 dBFS,
// same idea as the script's ffmpeg silenceremove), then scale to the
// target mean volume — without letting the peak clip.
export function trimAndLevel(pcm: Int16Array): Int16Array {
  const win = Math.round(SAMPLE_RATE * 0.05);
  const threshold = 32768 * Math.pow(10, SILENCE_DB / 20);
  const loud = (start: number) => {
    let sum = 0;
    const end = Math.min(pcm.length, start + win);
    for (let i = start; i < end; i++) sum += pcm[i] * pcm[i];
    return Math.sqrt(sum / Math.max(1, end - start)) > threshold;
  };
  let a = 0;
  while (a < pcm.length - win && !loud(a)) a += Math.round(win / 2);
  let b = pcm.length - win;
  while (b > a && !loud(b)) b -= Math.round(win / 2);
  const trimmed = pcm.subarray(a, Math.min(pcm.length, b + win));
  let sumSq = 0, peak = 1;
  for (const v of trimmed) { sumSq += v * v; peak = Math.max(peak, Math.abs(v)); }
  const rms = Math.sqrt(sumSq / Math.max(1, trimmed.length));
  const currentDb = 20 * Math.log10(Math.max(1e-9, rms / 32768));
  let gain = Math.pow(10, (TARGET_MEAN_DB - currentDb) / 20);
  gain = Math.min(gain, (32767 * 0.98) / peak);
  const out = new Int16Array(trimmed.length);
  for (let i = 0; i < trimmed.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(trimmed[i] * gain)));
  return out;
}

export function wavFile(pcm: Int16Array): Uint8Array {
  const data = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const buf = new ArrayBuffer(44 + data.length);
  const v = new DataView(buf);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + data.length, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true); v.setUint32(28, SAMPLE_RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, data.length, true);
  new Uint8Array(buf, 44).set(data);
  return new Uint8Array(buf);
}
