// Settings screen: key bindings, handling (DAS/ARR/SDF), gameplay, visuals, audio.
// Everything is saved to localStorage immediately and survives browser restarts.
import { $, h, clear, toast } from './dom.js';
import { getSettings, updateSettings, resetSettings, DEFAULT_SETTINGS, DEFAULT_COLORS } from '../utils/storage.js';
import { sfx } from '../utils/audio.js';
import { HANDLING_LIMITS } from '../engine/gameState.js';

const ACTION_LABELS = {
  moveLeft: '왼쪽 이동', moveRight: '오른쪽 이동', softDrop: '소프트 드롭', hardDrop: '하드 드롭',
  rotateCCW: '좌회전 (반시계)', rotateCW: '우회전 (시계)', rotate180: '180° 회전', hold: '홀드',
  pause: '일시정지', retry: '재시작 (솔로)',
};

const ARROWS = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
const keyName = (code) => ARROWS[code] || code.replace(/^Key/, '').replace(/^Digit/, '').replace(/(Left|Right)$/, (m) => (m === 'Left' ? ' L' : ' R'));

let listening = null;

function slider(label, value, { min, max, step, fmt = (v) => v, onInput }) {
  const val = h('span.val', fmt(value));
  const input = h('input', { type: 'range', min, max, step, value, oninput: (e) => { const v = Number(e.target.value); val.textContent = fmt(v); onInput(v); } });
  return h('div.setting-row', h('span', label), h('div.ctl', input, val));
}

function toggle(label, checked, onChange) {
  return h('div.setting-row', h('span', label), h('div.ctl', h('input', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked) })));
}

export function renderSettings() {
  const root = $('#settings-root');
  clear(root);
  const s = getSettings();

  // --- key bindings
  const keysCard = h('div.card', h('h2', '조작 키'));
  for (const action of Object.keys(ACTION_LABELS)) {
    const btns = h('div.key-btns');
    (s.keys[action] || []).forEach((code, i) => {
      btns.append(h('button.key-btn', { title: '클릭하여 변경, 우클릭으로 삭제', onclick: (e) => listen(e.currentTarget, action, i), oncontextmenu: (e) => { e.preventDefault(); updateSettings((x) => x.keys[action].splice(i, 1)); renderSettings(); } }, keyName(code)));
    });
    if ((s.keys[action] || []).length < 3) btns.append(h('button.key-btn.add', { onclick: (e) => listen(e.currentTarget, action, -1) }, '+'));
    keysCard.append(h('div.setting-row', h('span', ACTION_LABELS[action]), btns));
  }
  keysCard.append(h('p.muted.small', '키를 클릭한 뒤 원하는 키를 누르세요. 우클릭하면 삭제됩니다. 한 동작에 최대 3개까지 지정할 수 있습니다.'));
  keysCard.append(h('button.btn.btn-small', { onclick: () => { updateSettings((x) => (x.keys = structuredClone(DEFAULT_SETTINGS.keys))); renderSettings(); } }, '키 설정 초기화'));

  // --- handling
  const hd = s.handling;
  const ms = (f) => `${f}F · ${Math.round((f * 1000) / 60)}ms`;
  const handlingCard = h('div.card', h('h2', '핸들링'),
    slider('DAS (자동 이동 시작 지연)', hd.das, { min: HANDLING_LIMITS.das[0], max: HANDLING_LIMITS.das[1], step: 0.5, fmt: ms, onInput: (v) => updateSettings((x) => (x.handling.das = v)) }),
    slider('ARR (자동 반복 간격)', hd.arr, { min: HANDLING_LIMITS.arr[0], max: HANDLING_LIMITS.arr[1], step: 0.5, fmt: (v) => (v === 0 ? '0F · 즉시' : ms(v)), onInput: (v) => updateSettings((x) => (x.handling.arr = v)) }),
    slider('SDF (소프트 드롭 배율)', hd.sdf, { min: 5, max: 41, step: 1, fmt: (v) => (v >= 41 ? '∞' : `${v}×`), onInput: (v) => updateSettings((x) => (x.handling.sdf = v)) }),
    h('p.muted.small', 'DAS는 방향키를 누르고 있을 때 연속 이동이 시작되기까지의 시간, ARR은 연속 이동의 간격입니다. 1F = 1/60초.'));

  // --- gameplay
  const gameCard = h('div.card', h('h2', '게임 플레이'),
    toggle('고스트 피스 표시', s.game.ghost, (v) => updateSettings((x) => (x.game.ghost = v))),
    toggle('격자 표시', s.game.grid, (v) => updateSettings((x) => (x.game.grid = v))),
    slider('다음 블록 미리보기 개수', s.game.nextCount, { min: 1, max: 6, step: 1, onInput: (v) => updateSettings((x) => (x.game.nextCount = v)) }),
    h('div.setting-row', h('span', '기본 공격 대상 (다인전)'),
      h('select', { onchange: (e) => updateSettings((x) => (x.game.targeting = e.target.value)) },
        [['even', '균등 분배'], ['random', '무작위'], ['ko', 'KO 우선 (위험한 상대)'], ['attackers', '나를 공격한 상대']].map(([v, l]) => h('option', { value: v, selected: s.game.targeting === v }, l)))));

  // --- visuals
  const colorRow = h('div.color-row');
  for (const t of Object.keys(DEFAULT_COLORS)) {
    colorRow.append(h('label', h('input', { type: 'color', value: s.visual.colors[t], oninput: (e) => updateSettings((x) => (x.visual.colors[t] = e.target.value)) }), t === 'G' ? '쓰레기' : t));
  }
  const visualCard = h('div.card', h('h2', '화면'),
    h('div.setting-row', h('span', '블록 색상'), h('button.btn.btn-small', { onclick: () => { updateSettings((x) => (x.visual.colors = { ...DEFAULT_COLORS })); renderSettings(); } }, '기본값')),
    colorRow,
    h('div.setting-row', h('span', '배경 색상'), h('input', { type: 'color', value: s.visual.background, oninput: (e) => { updateSettings((x) => (x.visual.background = e.target.value)); applyVisuals(); } })),
    toggle('화면 효과 (공격 수치 등)', s.visual.effects, (v) => updateSettings((x) => (x.visual.effects = v))),
    toggle('파티클', s.visual.particles, (v) => updateSettings((x) => (x.visual.particles = v))),
    toggle('화면 흔들림', s.visual.shake, (v) => updateSettings((x) => (x.visual.shake = v))),
    toggle('애니메이션', s.visual.animations, (v) => { updateSettings((x) => (x.visual.animations = v)); applyVisuals(); }));

  // --- audio
  const pct = (v) => `${Math.round(v * 100)}%`;
  const audioCard = h('div.card', h('h2', '사운드'),
    slider('효과음 음량', s.audio.sfx, { min: 0, max: 1, step: 0.05, fmt: pct, onInput: (v) => updateSettings((x) => (x.audio.sfx = v)) }),
    slider('배경음악 음량', s.audio.bgm, { min: 0, max: 1, step: 0.05, fmt: pct, onInput: (v) => updateSettings((x) => (x.audio.bgm = v)) }),
    h('div.row.gap.mt', h('button.btn.btn-small', { onclick: () => sfx.tspin() }, '효과음 테스트'), h('button.btn.btn-small', { onclick: () => sfx.pc() }, 'All Clear 테스트')));

  const resetCard = h('div.card', h('h2', '초기화'),
    h('p.muted.small', '모든 설정을 기본값으로 되돌립니다.'),
    h('button.btn.btn-danger', { onclick: () => { resetSettings(); applyVisuals(); renderSettings(); toast('설정을 초기화했습니다.'); } }, '전체 설정 초기화'));

  root.append(keysCard, handlingCard, gameCard, visualCard, audioCard, resetCard);
}

function listen(btn, action, index) {
  if (listening) listening.cleanup();
  btn.classList.add('listening');
  btn.textContent = '키 입력…';
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    if (e.code === 'Escape' && action !== 'pause') return renderSettings();
    updateSettings((x) => {
      // a physical key can only be bound to one action
      for (const a of Object.keys(x.keys)) x.keys[a] = x.keys[a].filter((c) => c !== e.code);
      const list = x.keys[action] || (x.keys[action] = []);
      if (index >= 0 && index < list.length) list[index] = e.code;
      else list.push(e.code);
    });
    renderSettings();
  };
  const cleanup = () => {
    window.removeEventListener('keydown', onKey, true);
    listening = null;
  };
  listening = { cleanup };
  window.addEventListener('keydown', onKey, true);
}

export function applyVisuals() {
  const s = getSettings();
  document.documentElement.style.setProperty('--bg', s.visual.background);
  document.body.classList.toggle('no-anim', !s.visual.animations);
}
