// SPEC-180 fixtures: FLEURS ships 32-bit float WAVs; the renderer works in 16-bit. Pure.
const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

// mono WAV (16-bit PCM or 32-bit float) → 16-bit samples, clipped at full scale
function decodeMonoWav(file: Buffer) {
  if (file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let format: { tag: number; channels: number; sampleRate: number; bits: number } | undefined;
  for (let offset = 12; offset + 8 <= file.length; ) {
    const id = file.toString("ascii", offset, offset + 4);
    const length = file.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      let tag = file.readUInt16LE(body);
      // extensible: the real format tag is the first two bytes of the sub-format GUID
      if (tag === EXTENSIBLE && length >= 26) tag = file.readUInt16LE(body + 24);
      format = { tag, channels: file.readUInt16LE(body + 2), sampleRate: file.readUInt32LE(body + 4), bits: file.readUInt16LE(body + 14) };
    } else if (id === "data") {
      if (!format) throw new Error("WAV data before its format");
      if (format.channels !== 1) throw new Error(`expected mono, got ${format.channels} channels`);
      const end = Math.min(file.length, body + length);
      if (format.tag === PCM && format.bits === 16) {
        const count = Math.floor((end - body) / 2);
        const samples = new Int16Array(count);
        for (let index = 0; index < count; index += 1) samples[index] = file.readInt16LE(body + index * 2);
        return { sampleRate: format.sampleRate, samples };
      }
      if (format.tag === FLOAT && format.bits === 32) {
        const count = Math.floor((end - body) / 4);
        const samples = new Int16Array(count);
        for (let index = 0; index < count; index += 1) {
          const value = file.readFloatLE(body + index * 4);
          samples[index] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
        }
        return { sampleRate: format.sampleRate, samples };
      }
      throw new Error(`unsupported WAV format ${format.tag} with ${format.bits} bits`);
    }
    offset = body + length + (length % 2);
  }
  throw new Error("WAV has no data chunk");
}

const FRAME = 320; // 20 ms at 16 kHz
const SPEECH_RANGE_DB = 30; // frames this far below the loudest one count as pauses, not speech
const PEAK_LIMIT = 32767 * 10 ** (-1 / 20); // -1 dBFS

function dbfs(rms: number) {
  return rms > 0 ? 20 * Math.log10(rms / 32768) : -Infinity;
}

// speech level: RMS over the frames that carry speech, so pauses don't drag it down
function speechLevel(samples: Int16Array) {
  const frames: number[] = [];
  for (let start = 0; start + FRAME <= samples.length; start += FRAME) {
    let sum = 0;
    for (let index = start; index < start + FRAME; index += 1) sum += samples[index]! ** 2;
    frames.push(sum / FRAME);
  }
  const loudest = Math.max(0, ...frames);
  if (loudest === 0) return -Infinity;
  const floor = loudest * 10 ** (-SPEECH_RANGE_DB / 10);
  const speech = frames.filter((power) => power >= floor);
  return dbfs(Math.sqrt(speech.reduce((sum, power) => sum + power, 0) / speech.length));
}

// FLEURS levels vary by ~40 dB between recordings; one speaker in one video should not
function normalizeSpeech(samples: Int16Array, targetDbfs: number) {
  const level = speechLevel(samples);
  if (!Number.isFinite(level)) return samples;
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const gain = Math.min(10 ** ((targetDbfs - level) / 20), PEAK_LIMIT / peak);
  return samples.map((sample) => Math.round(sample * gain));
}

export { decodeMonoWav, normalizeSpeech, speechLevel };
