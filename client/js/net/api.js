// REST API client + current-user state.
// Auth uses an httpOnly, SameSite cookie set by the server (JS can't read the token => XSS can't steal it).
// Mutating requests carry X-Requested-With, which cross-site forms cannot send (CSRF defence).
const listeners = new Set();

export const auth = {
  user: null,
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  set(user) {
    this.user = user;
    listeners.forEach((fn) => fn(user));
  },
};

async function request(method, url, body) {
  const opts = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new Error('서버에 연결할 수 없습니다.');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const err = new Error(data?.error || `요청 실패 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body = {}) => request('POST', url, body),
  put: (url, body = {}) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
};

export async function loadMe() {
  try {
    const r = await api.get('/api/auth/me');
    auth.set(r.user);
  } catch {
    auth.set(null);
  }
  return auth.user;
}
