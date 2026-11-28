// SPEC-180 fixtures: lay sentences on a timeline (sample-exact, so the reference times hold) and
// build the ffmpeg command that adds the second voice, noise, music and a plain video track.
import type { FixturePlan, Voice } from "./plan";
import { SAMPLE_RATE } from "./plan";

const PITCH = 1.19; // about +3 semitones: voice b sounds like another person
const MUSIC =
  "0.10*(sin(2*PI*220*t)+sin(2*PI*277.18*t)+sin(2*PI*329.63*t)+0.6*sin(2*PI*110*t))*(0.55+0.45*sin(2*PI*2*t))";

// 16-bit samples of one voice for the whole fixture; silence where the other voice speaks
function renderTrack(plan: FixturePlan, voice: Voice, samplesOf: (file: string) => Int16Array) {
  const track = new Int16Array(Math.ceil(plan.durationSec * SAMPLE_RATE));
  for (const item of plan.utterances) {
    if (item.voice !== voice) continue;
    const samples = samplesOf(item.file);
    const offset = Math.round(item.start * SAMPLE_RATE);
    track.set(samples.subarray(0, Math.max(0, Math.min(samples.length, track.length - offset))), offset);
  }
  return track;
}

function hasVoice(plan: FixturePlan, voice: Voice) {
  return plan.utterances.some((item) => item.voice === voice);
}

type Inputs = { voiceA: string; voiceB?: string; output: string };

// one ffmpeg run per fixture; the pitch shift keeps timing (asetrate up, atempo back down)
function fixtureFfmpegArgs(plan: FixturePlan, inputs: Inputs): string[] {
  const duration = plan.durationSec.toFixed(2);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", inputs.voiceA];
  const mix = ["[0:a]"];
  const filters: string[] = [];
  let next = 1;
  if (inputs.voiceB) {
    args.push("-i", inputs.voiceB);
    filters.push(`[${next}:a]asetrate=${SAMPLE_RATE * PITCH},aresample=${SAMPLE_RATE},atempo=${(1 / PITCH).toFixed(4)}[b]`);
    mix.push("[b]");
    next += 1;
  }
  if (plan.noise) {
    args.push("-f", "lavfi", "-i", `anoisesrc=color=pink:amplitude=0.06:sample_rate=${SAMPLE_RATE}:duration=${duration}`);
    mix.push(`[${next}:a]`);
    next += 1;
  }
  if (plan.musicIntroSec > 0) {
    const fadeOut = Math.max(0, plan.musicIntroSec - 3);
    args.push("-f", "lavfi", "-i", `aevalsrc='${MUSIC}':s=${SAMPLE_RATE}:d=${plan.musicIntroSec}`);
    filters.push(`[${next}:a]afade=t=in:d=2,afade=t=out:st=${fadeOut}:d=3[music]`);
    mix.push("[music]");
    next += 1;
  }
  args.push("-f", "lavfi", "-i", `color=c=0x1e293b:s=1280x720:r=30:d=${duration}`);
  const video = next;
  // a phone line: speech and noise squeezed into 300–3400 Hz
  const phone = plan.noise ? ",highpass=f=300,lowpass=f=3400" : "";
  filters.push(`${mix.join("")}amix=inputs=${mix.length}:duration=first:normalize=0${phone}[out]`);
  args.push(
    "-filter_complex", filters.join(";"),
    "-map", `${video}:v`, "-map", "[out]",
    "-t", duration,
    "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
    inputs.output,
  );
  return args;
}

export { fixtureFfmpegArgs, hasVoice, renderTrack };
