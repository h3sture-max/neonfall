// Accounts & sessions.
// - Passwords: bcrypt hashes only (never stored or logged in plain text).
// - Sessions: signed JWT in an httpOnly, SameSite=Lax cookie (Secure in production).
//   tokenVersion in the token lets us revoke every session (logout-all / password change).
// - Guests: get a signed guest token so they can reconnect to rooms/games.
import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { prisma, getRank } from './database.js';
import { cleanText } from './antiCheat.js';

export const COOKIE = 'nf_session';
const TOKEN_DAYS = 30;
const BCRYPT_COST = process.env.NODE_ENV === 'production' ? 12 : 10;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
let SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32 || SECRET.startsWith('change-me')) {
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET (>= 32 chars) must be set in production');
  SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('[auth] JWT_SECRET not set; using a temporary secret (sessions reset on restart).');
}
// A dummy hash so login takes the same time whether or not the user exists (no user enumeration).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return '비밀번호는 8자 이상이어야 합니다.';
  if (Buffer.byteLength(pw) > 72) return '비밀번호가 너무 깁니다 (최대 72바이트).';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '비밀번호에 영문과 숫자를 모두 포함하세요.';
  return null;
}
export function validateNickname(n) {
  const v = cleanText(n, 20);
  if (v.length < 2) return { error: '닉네임은 2~20자여야 합니다.' };
  if (/[<>"'`&]/.test(v)) return { error: '닉네임에 사용할 수 없는 문자가 있습니다.' };
  return { value: v };
}

function signUser(user) {
  return jwt.sign({ sub: user.id, v: user.tokenVersion, typ: 'user' }, SECRET, { expiresIn: `${TOKEN_DAYS}d` });
}
export function signGuest(guest) {
  return jwt.sign({ sub: guest.id, name: guest.name, typ: 'guest' }, SECRET, { expiresIn: '7d' });
}
function verify(token) {
  try {
    return jwt.verify(token, SECRET);
  } catch {
    return null;
  }
}

export function setSessionCookie(res, user) {
  res.cookie(COOKIE, signUser(user), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: TOKEN_DAYS * 86400_000,
    path: '/',
  });
}
export function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
}

export async function userFromToken(token) {
  const p = token && verify(token);
  if (!p || p.typ !== 'user') return null;
  const user = await prisma.user.findUnique({ where: { id: p.sub }, include: { profile: true } });
  if (!user || user.tokenVersion !== p.v) return null;
  return user;
}

// Shape used in memory / sent to clients. Never includes password hashes.
export async function sessionUser(dbUser) {
  const rank = await getRank(dbUser.id);
  return {
    id: dbUser.id,
    username: dbUser.username,
    name: dbUser.profile?.nickname || dbUser.username,
    guest: false,
    rating: Math.round(rank.rating),
    rd: Math.round(rank.rd),
    rankedGames: rank.gamesPlayed,
    hasAvatar: !!dbUser.profile?.avatarMime,
    avatarVersion: dbUser.profile?.avatarVersion || 0,
  };
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export async function optionalAuth(req, _res, next) {
  try {
    req.user = await userFromToken(req.cookies?.[COOKIE]);
  } catch {
    req.user = null;
  }
  next();
}
export function requireAuth(req, res, next) {
  optionalAuth(req, res, () => (req.user ? next() : res.status(401).json({ error: '로그인이 필요합니다.' })));
}

// Identifies a socket connection: logged-in user (cookie) > returning guest (token) > new guest.
export async function socketIdentity(socket) {
  const cookies = parseCookies(socket.handshake.headers.cookie || '');
  const dbUser = await userFromToken(cookies[COOKIE]).catch(() => null);
  if (dbUser) return { user: await sessionUser(dbUser) };
  const g = verify(socket.handshake.auth?.guestToken);
  if (g && g.typ === 'guest' && typeof g.sub === 'string' && g.sub.startsWith('g_')) {
    const user = { id: g.sub, name: g.name, guest: true, rating: null };
    return { user, guestToken: socket.handshake.auth.guestToken };
  }
  const user = { id: `g_${crypto.randomBytes(8).toString('hex')}`, name: `Guest${crypto.randomInt(1000, 9999)}`, guest: true, rating: null };
  return { user, guestToken: signGuest(user) };
}

export function authRouter({ onUserChanged } = {}) {
  const r = express.Router();
  const strict = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.' } });

  r.post('/register', strict, async (req, res) => {
    const { username, password, nickname } = req.body || {};
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) return res.status(400).json({ error: '아이디는 3~20자의 영문, 숫자, _ 만 가능합니다.' });
    const pwErr = validatePassword(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    const nick = validateNickname(nickname || username);
    if (nick.error) return res.status(400).json({ error: nick.error });
    const uname = username.toLowerCase();
    if (await prisma.user.findUnique({ where: { username: uname } })) return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    try {
      const user = await prisma.user.create({
        data: { username: uname, passwordHash, profile: { create: { nickname: nick.value } }, stats: { create: {} } },
        include: { profile: true },
      });
      setSessionCookie(res, user);
      res.status(201).json({ user: await sessionUser(user) });
    } catch (e) {
      if (e.code === 'P2002') return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
      throw e;
    }
  });

  r.post('/login', strict, async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: '아이디와 비밀번호를 입력하세요.' });
    const user = await prisma.user.findUnique({ where: { username: username.toLowerCase().slice(0, 20) }, include: { profile: true } });
    const ok = await bcrypt.compare(password.slice(0, 72), user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
    setSessionCookie(res, user);
    res.json({ user: await sessionUser(user) });
  });

  r.post('/logout', (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Invalidates every session of this account (all devices)
  r.post('/logout-all', requireAuth, async (req, res) => {
    await prisma.user.update({ where: { id: req.user.id }, data: { tokenVersion: { increment: 1 } } });
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  r.get('/me', optionalAuth, async (req, res) => {
    res.json({ user: req.user ? await sessionUser(req.user) : null });
  });

  r.post('/password', strict, requireAuth, async (req, res) => {
    const { current, next } = req.body || {};
    if (typeof current !== 'string' || !(await bcrypt.compare(current.slice(0, 72), req.user.passwordHash))) return res.status(401).json({ error: '현재 비밀번호가 올바르지 않습니다.' });
    const err = validatePassword(next);
    if (err) return res.status(400).json({ error: err });
    const user = await prisma.user.update({
      where: { id: req.user.id },
      data: { passwordHash: await bcrypt.hash(next, BCRYPT_COST), tokenVersion: { increment: 1 } },
    });
    setSessionCookie(res, user); // other devices are logged out, this one stays signed in
    onUserChanged?.(user.id);
    res.json({ ok: true });
  });

  return r;
}
