let ctx = null;
export const audio = () => {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
};

const env = (g, t, peak, dur) => { g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); };

export function tone(freq, { type = "square", dur = 0.12, vol = 0.05, slide = 1, t } = {}) {
  const c = audio(), at = t ?? c.currentTime;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), at + dur);
  env(g, at, vol, dur); o.connect(g); g.connect(c.destination); o.start(at); o.stop(at + dur + 0.02);
}

function noise(t, dur, vol, hp) {
  const c = audio();
  const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = buf; f.type = "highpass"; f.frequency.value = hp;
  env(g, t, vol, dur); s.connect(f); f.connect(g); g.connect(c.destination); s.start(t);
}

export const DRUMS = {
  kick: (t) => tone(150, { type: "sine", dur: 0.35, vol: 0.5, slide: 0.25, t }),
  snare: (t) => { noise(t, 0.18, 0.25, 1200); tone(220, { type: "triangle", dur: 0.08, vol: 0.08, t }); },
  hat: (t) => noise(t, 0.05, 0.12, 7000),
  blip: (t) => tone(880, { type: "square", dur: 0.09, vol: 0.04, slide: 2, t }),
};
