// Sound effects & background music synthesized with the Web Audio API
// (no audio files needed). Volumes come from the user's settings.
import { getSettings, onSettingsChange } from './storage.js';

let ctx = null;
let sfxGain = null;
let bgmGain = null;
let bgmTimer = null;
let bgmStep = 0;
let bgmNextTime = 0;

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  sfxGain = ctx.createGain();
  bgmGain = ctx.createGain();
  sfxGain.connect(ctx.destination);
  bgmGain.connect(ctx.destination);
  applyVolumes(getSettings());
  return ctx;
}

function applyVolumes(s) {
  if (!ctx) return;
  sfxGain.gain.value = s.audio.sfx;
  bgmGain.gain.value = s.audio.bgm * 0.5;
}
onSettingsChange(applyVolumes);

// Browsers only allow audio after a user gesture.
export function unlockAudio() {
  const c = ensure();
  if (c && c.state === 'suspended') c.resume();
}

function tone({ freq = 440, to = null, type = 'square', dur = 0.08, vol = 0.2, delay = 0, attack = 0.002, dest = null }) {
  const c = ensure();
  if (!c) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(dest || sfxGain);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise({ dur = 0.1, vol = 0.2, freq = 800, delay = 0 }) {
  const c = ensure();
  if (!c) return;
  const t = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f);
  f.connect(g);
  g.connect(sfxGain);
  src.start(t);
}

const NOTES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const hz = (semi, base = 440) => base * Math.pow(2, semi / 12);

export const sfx = {
  move: () => tone({ freq: 520, type: 'triangle', dur: 0.03, vol: 0.06 }),
  rotate: () => tone({ freq: 700, to: 900, type: 'triangle', dur: 0.04, vol: 0.07 }),
  spinRotate: () => tone({ freq: 900, to: 1500, type: 'sine', dur: 0.08, vol: 0.12 }),
  hold: () => tone({ freq: 400, to: 600, type: 'sine', dur: 0.07, vol: 0.1 }),
  softLock: () => tone({ freq: 180, type: 'triangle', dur: 0.06, vol: 0.12 }),
  hardDrop: () => {
    tone({ freq: 160, to: 60, type: 'sine', dur: 0.12, vol: 0.35 });
    noise({ dur: 0.06, vol: 0.12, freq: 1200 });
  },
  clear: (lines, combo = 0) => {
    const base = 523 * Math.pow(2, Math.min(combo, 10) / 12);
    for (let i = 0; i < Math.min(lines, 4); i++)
      tone({ freq: base * Math.pow(2, NOTES[i * 2] / 12), type: 'square', dur: 0.12, vol: 0.08, delay: i * 0.04 });
  },
  quad: () => [0, 4, 7, 12].forEach((n, i) => tone({ freq: hz(n, 523), type: 'sawtooth', dur: 0.2, vol: 0.07, delay: i * 0.05 })),
  tspin: () => {
    tone({ freq: 300, to: 1200, type: 'sawtooth', dur: 0.25, vol: 0.08 });
    [0, 7, 12].forEach((n, i) => tone({ freq: hz(n, 660), type: 'square', dur: 0.15, vol: 0.06, delay: 0.08 + i * 0.05 }));
  },
  pc: () => [0, 4, 7, 11, 12, 16, 19, 24].forEach((n, i) => tone({ freq: hz(n, 523), type: 'triangle', dur: 0.3, vol: 0.1, delay: i * 0.06 })),
  b2b: () => tone({ freq: 1046, to: 1568, type: 'sine', dur: 0.15, vol: 0.08, delay: 0.05 }),
  attack: () => noise({ dur: 0.18, vol: 0.15, freq: 3000 }),
  garbage: () => {
    tone({ freq: 110, to: 70, type: 'square', dur: 0.15, vol: 0.18 });
    noise({ dur: 0.1, vol: 0.12, freq: 400 });
  },
  warning: () => tone({ freq: 220, type: 'square', dur: 0.1, vol: 0.06 }),
  countdown: (n) => tone({ freq: n === 0 ? 880 : 440, type: 'square', dur: n === 0 ? 0.3 : 0.12, vol: 0.12 }),
  win: () => [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => tone({ freq: hz(n, 392), type: 'square', dur: 0.25, vol: 0.08, delay: i * 0.09 })),
  lose: () => [12, 7, 3, 0, -5].forEach((n, i) => tone({ freq: hz(n, 330), type: 'triangle', dur: 0.3, vol: 0.12, delay: i * 0.13 })),
  ko: () => {
    tone({ freq: 880, to: 220, type: 'sawtooth', dur: 0.3, vol: 0.1 });
    noise({ dur: 0.25, vol: 0.15, freq: 2000 });
  },
  click: () => tone({ freq: 800, type: 'sine', dur: 0.03, vol: 0.05 }),
};

// ----- Background music: a small procedural synth loop -----
const PROGRESSION = [
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [48, 52, 55, 59], // Cmaj7
  [55, 59, 62, 65], // G7
];
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

function scheduleBgm() {
  const c = ctx;
  const stepDur = 60 / 112 / 2; // 8th notes at 112 BPM
  while (bgmNextTime < c.currentTime + 0.3) {
    const bar = Math.floor(bgmStep / 8) % PROGRESSION.length;
    const chord = PROGRESSION[bar];
    const i = bgmStep % 8;
    const t = bgmNextTime - c.currentTime;
    const arp = [0, 1, 2, 3, 2, 1, 3, 2][i];
    tone({ freq: midi(chord[arp] + 12), type: 'triangle', dur: stepDur * 0.9, vol: 0.05, delay: t, dest: bgmGain });
    if (i % 4 === 0) tone({ freq: midi(chord[0] - 12), type: 'sine', dur: stepDur * 3.5, vol: 0.12, delay: t, dest: bgmGain });
    if (i % 2 === 1) noiseHat(t);
    bgmNextTime += stepDur;
    bgmStep++;
  }
}

function noiseHat(delay) {
  const c = ctx;
  const len = Math.floor(c.sampleRate * 0.03);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7000;
  const g = c.createGain();
  g.gain.value = 0.04;
  src.connect(f).connect(g).connect(bgmGain);
  src.start(c.currentTime + delay);
}

export function startMusic() {
  const c = ensure();
  if (!c || bgmTimer) return;
  bgmNextTime = c.currentTime + 0.1;
  bgmTimer = setInterval(scheduleBgm, 100);
}
export function stopMusic() {
  clearInterval(bgmTimer);
  bgmTimer = null;
}
