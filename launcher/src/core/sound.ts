/** Soft interface sounds, made with the Web Audio API (no sound files). Kept quiet on purpose. */

let ctx: AudioContext | null = null;
let enabled = true;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** One short note: frequency glides from `from` to `to` over `ms`, with a quick fade-out. */
function note(c: AudioContext, start: number, from: number, to: number, ms: number, volume: number) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + ms / 1000);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + ms / 1000);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + ms / 1000 + 0.02);
}

export type SoundKind = "click" | "success";

export function playSound(kind: SoundKind) {
  if (!enabled) return;
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  if (kind === "click") {
    note(c, t, 620, 420, 55, 0.035);
  } else {
    note(c, t, 660, 660, 140, 0.05);
    note(c, t + 0.11, 880, 880, 220, 0.05);
  }
}
