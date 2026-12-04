// Tiny DOM helpers. User-provided text is ALWAYS inserted with textContent
// (never innerHTML) so player names / chat cannot inject HTML or scripts (XSS).
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/**
 * h('div.card#id', {onclick, title, dataset:{}}, child1, 'text', ...)
 */
export function h(tag, attrs = {}, ...children) {
  const m = tag.match(/^([a-z0-9]+)((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m ? m[1] : 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1));
      else el.id = part.slice(1);
    }
  }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = {};
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function toast(message, { type = 'info', timeout = 3500, actions = [] } = {}) {
  const root = $('#toast-root');
  const el = h('div.toast', { class: `toast ${type}` }, h('div', message));
  if (actions.length) {
    el.appendChild(h('div.toast-actions', actions.map((a) => h('button.btn.btn-small', { onclick: () => { a.onClick(); el.remove(); } }, a.label))));
  }
  root.appendChild(el);
  if (timeout) setTimeout(() => el.remove(), timeout);
  return el;
}

export function modal(title, body, actions = [{ label: '닫기' }]) {
  const root = $('#modal-root');
  const close = () => back.remove();
  const back = h('div.modal-backdrop', { onclick: (e) => e.target === back && close() },
    h('div.modal', { role: 'dialog', 'aria-modal': 'true' },
      h('h2', title),
      body,
      h('div.modal-actions', actions.map((a) => h('button.btn', { class: a.primary ? 'btn btn-primary' : 'btn', onclick: async () => { if ((await a.onClick?.()) !== false) close(); } }, a.label)))));
  root.appendChild(back);
  const onKey = (e) => {
    if (e.key === 'Escape') { close(); window.removeEventListener('keydown', onKey); }
  };
  window.addEventListener('keydown', onKey);
  return { close, el: back };
}

export function confirmDialog(title, text) {
  return new Promise((resolve) => {
    modal(title, h('p', text), [
      { label: '취소', onClick: () => resolve(false) },
      { label: '확인', primary: true, onClick: () => resolve(true) },
    ]);
  });
}

export function avatarImg(user, cls = '') {
  const img = h('img.avatar', { class: `avatar ${cls}`, alt: '', loading: 'lazy' });
  img.src = user && user.id && user.hasAvatar ? `/api/users/${encodeURIComponent(user.id)}/avatar?v=${user.avatarVersion || 0}` : '/client/assets/images/avatar.svg';
  return img;
}

export function timeAgo(date) {
  const s = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 60) return '방금 전';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
