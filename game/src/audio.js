// Synthesized sound for Sunbeam Kart Cup — no audio files, all WebAudio.
let ctx = null, master = null, engineOsc = null, engineGain = null, muted = false;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 60;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 700;
    engineGain = ctx.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(filter).connect(engineGain).connect(master);
    engineOsc.start();
  } catch { ctx = null; }
}

export function setEngine(speedRatio, racing) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  engineOsc.frequency.setTargetAtTime(55 + speedRatio * 190, t, 0.08);
  engineGain.gain.setTargetAtTime(racing ? 0.045 + speedRatio * 0.05 : 0, t, 0.1);
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}

function tone(freq, dur, type = 'square', vol = 0.16, slideTo = null, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(master); o.start(t0); o.stop(t0 + dur + 0.02);
}

export const sfx = {
  count(final) { tone(final ? 880 : 440, final ? 0.5 : 0.22, 'square', 0.2); },
  pickup() { tone(660, 0.12, 'triangle', 0.22, 990); tone(990, 0.16, 'triangle', 0.2, 1320, 0.09); },
  boost() { tone(220, 0.55, 'sawtooth', 0.14, 880); },
  shield() { tone(520, 0.3, 'sine', 0.22, 780); },
  rocket() { tone(300, 0.6, 'sawtooth', 0.12, 1400); },
  spin() { tone(700, 0.5, 'square', 0.14, 140); },
  bump() { tone(120, 0.14, 'triangle', 0.25, 70); },
  lap() { [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.2, null, i * 0.11)); },
  fanfare() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.32, 'triangle', 0.22, null, i * 0.16)); },
  click() { tone(700, 0.07, 'triangle', 0.15); },
};
