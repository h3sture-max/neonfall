// Persistent user settings & local records (localStorage), with defaults and migration.
const SETTINGS_KEY = 'nf.settings.v1';
const RECORDS_KEY = 'nf.records.v1';

export const DEFAULT_COLORS = {
  I: '#2fd6e8', O: '#f2c641', T: '#b35cf0', S: '#5fd65a', Z: '#f0525a', J: '#4f7cf5', L: '#f59a3c', G: '#7c8191',
};

export const DEFAULT_SETTINGS = {
  keys: {
    moveLeft: ['ArrowLeft'],
    moveRight: ['ArrowRight'],
    softDrop: ['ArrowDown'],
    hardDrop: ['Space'],
    rotateCCW: ['KeyZ'],
    rotateCW: ['KeyX', 'ArrowUp'],
    rotate180: ['KeyA'],
    hold: ['KeyC'],
    pause: ['Escape'],
    retry: ['KeyR'],
  },
  handling: { das: 10, arr: 2, sdf: 6 },
  game: { ghost: true, nextCount: 5, grid: true, targeting: 'even' },
  visual: {
    colors: { ...DEFAULT_COLORS },
    background: '#0a0d16',
    effects: true,
    particles: true,
    shake: true,
    animations: true,
  },
  audio: { sfx: 0.6, bgm: 0.3 },
};

function deepMerge(base, over) {
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return over === undefined ? base : over;
  const out = { ...base };
  if (over && typeof over === 'object') {
    for (const k of Object.keys(base)) if (k in over) out[k] = deepMerge(base[k], over[k]);
  }
  return out;
}

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled */
  }
}

const listeners = new Set();
let settings = deepMerge(DEFAULT_SETTINGS, read(SETTINGS_KEY));

export function getSettings() {
  return settings;
}
export function saveSettings(next) {
  settings = deepMerge(DEFAULT_SETTINGS, next);
  write(SETTINGS_KEY, settings);
  listeners.forEach((fn) => fn(settings));
}
export function updateSettings(mutator) {
  const copy = structuredClone(settings);
  mutator(copy);
  saveSettings(copy);
}
export function resetSettings() {
  saveSettings(structuredClone(DEFAULT_SETTINGS));
}
export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Local (offline/guest) records: { [modeId]: { best, history: [{value, date}] } }
export function getLocalRecords() {
  return read(RECORDS_KEY) || {};
}
export function saveLocalRecord(mode, value, better) {
  const all = getLocalRecords();
  const r = all[mode] || { best: null, history: [] };
  const isBest = r.best === null || better(value, r.best);
  if (isBest) r.best = value;
  r.history.unshift({ value, date: Date.now() });
  r.history = r.history.slice(0, 50);
  all[mode] = r;
  write(RECORDS_KEY, all);
  return { isBest, previous: r.best };
}
