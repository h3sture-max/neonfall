// Login / register screen and the user box in the top bar.
import { $, $$, h, clear, toast, avatarImg } from './dom.js';
import { go } from './router.js';
import { api, auth } from '../net/api.js';
import { connect, net } from '../multiplayer/socket.js';

let mode = 'login';

function setMode(m) {
  mode = m;
  $$('#auth-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.auth === m));
  $$('#auth-form .reg-only').forEach((el) => el.classList.toggle('hidden', m !== 'register'));
  $('#auth-title').textContent = m === 'login' ? 'LOGIN' : 'SIGN UP';
  $('#auth-submit').textContent = m === 'login' ? '로그인' : '회원가입';
  $('#auth-form [name=password]').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('#auth-error').textContent = '';
}

export function initAuth() {
  $('#auth-tabs').addEventListener('click', (e) => e.target.dataset.auth && setMode(e.target.dataset.auth));
  setMode('login');
  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { username: f.get('username'), password: f.get('password') };
    if (mode === 'register') body.nickname = f.get('nickname') || f.get('username');
    $('#auth-submit').disabled = true;
    try {
      const r = await api.post(`/api/auth/${mode}`, body);
      auth.set(r.user);
      connect(); // reconnect the socket with the new session cookie
      toast(mode === 'login' ? `${r.user.name} 님, 환영합니다!` : '회원가입이 완료되었습니다!', { type: 'good' });
      e.target.reset();
      go('menu');
    } catch (err) {
      $('#auth-error').textContent = err.message;
    } finally {
      $('#auth-submit').disabled = false;
    }
  });
  auth.onChange(renderUserBox);
  net.on('session', ({ user }) => {
    if (!user.guest && auth.user && user.id === auth.user.id) auth.set({ ...auth.user, ...user });
    renderUserBox();
  });
}

export async function logout() {
  await api.post('/api/auth/logout').catch(() => {});
  auth.set(null);
  connect();
  toast('로그아웃했습니다.');
  go('menu');
}

export function renderUserBox() {
  const box = clear($('#user-box'));
  const u = auth.user;
  if (!u) {
    box.append(h('span.muted.small', net.user?.guest ? net.user.name : ''), h('button.btn.btn-small', { onclick: () => go('auth') }, '로그인'));
    return;
  }
  box.append(
    h('button.user-chip', { onclick: () => go('profile', u.id), title: '프로필' }, avatarImg(u), h('span', u.name), u.rating ? h('span.mono.muted.small', `${u.rating}`) : null),
    h('button.btn.btn-small', { onclick: logout }, '로그아웃'),
  );
}
