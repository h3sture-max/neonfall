// Keyboard input: maps physical keys (KeyboardEvent.code) to game actions using the
// user's bindings. Game keys call preventDefault so arrows/space never scroll the page.
import { KEY } from '../engine/gameState.js';
import { getSettings } from '../utils/storage.js';

const META = ['pause', 'retry'];

function buildMap() {
  const map = new Map();
  const keys = getSettings().keys;
  for (const [action, codes] of Object.entries(keys)) for (const c of codes) map.set(c, action);
  return map;
}

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

export class InputController {
  constructor() {
    this.handler = null;
    this.down = new Set();
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onBlur = this.onBlur.bind(this);
  }
  attach(handler) {
    this.detach();
    this.handler = handler;
    this.map = buildMap();
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
    window.addEventListener('blur', this.onBlur);
  }
  detach() {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    window.removeEventListener('blur', this.onBlur);
    this.releaseAll();
    this.handler = null;
  }
  onKeyDown(e) {
    if (!this.handler || isTyping(e)) return;
    const action = this.map.get(e.code);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return; // we implement our own auto-repeat (DAS/ARR)
    if (META.includes(action)) return this.handler.onMeta?.(action);
    if (this.down.has(action)) return;
    this.down.add(action);
    this.handler.onAction?.(KEY[action], true);
  }
  onKeyUp(e) {
    if (!this.handler) return;
    const action = this.map.get(e.code);
    if (!action || META.includes(action)) return;
    e.preventDefault();
    // Only release if no other bound key for the same action is still held
    if (!this.down.has(action)) return;
    this.down.delete(action);
    this.handler.onAction?.(KEY[action], false);
  }
  // Losing focus would otherwise leave keys "stuck" down.
  onBlur() {
    this.releaseAll();
  }
  releaseAll() {
    if (this.handler) for (const a of this.down) this.handler.onAction?.(KEY[a], false);
    this.down.clear();
  }
}

export const input = new InputController();
