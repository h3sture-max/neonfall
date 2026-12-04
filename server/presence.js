// Who is online, their sockets, gameplay prefs (handling) and block lists.
import { sanitizeHandling } from '../client/js/engine/gameState.js';

const TARGET_MODES = ['even', 'random', 'ko', 'attackers'];

export class Presence {
  constructor(io) {
    this.io = io;
    this.users = new Map(); // uid -> {user, sockets:Set, prefs, blocked:Set}
  }
  add(socket, user) {
    let e = this.users.get(user.id);
    if (!e) {
      e = { user, sockets: new Set(), prefs: { handling: sanitizeHandling({}), targetMode: 'even' }, blocked: new Set() };
      this.users.set(user.id, e);
    } else e.user = user;
    e.sockets.add(socket);
    return e;
  }
  // returns true when the user has no sockets left
  remove(socket) {
    const uid = socket.data.user?.id;
    const e = uid && this.users.get(uid);
    if (!e) return false;
    e.sockets.delete(socket);
    if (e.sockets.size === 0) {
      this.users.delete(uid);
      return true;
    }
    return false;
  }
  get(uid) {
    return this.users.get(uid);
  }
  socketsOf(uid) {
    return [...(this.users.get(uid)?.sockets || [])];
  }
  isOnline(uid) {
    return this.users.has(uid);
  }
  prefsOf(uid) {
    return this.users.get(uid)?.prefs || { handling: sanitizeHandling({}), targetMode: 'even' };
  }
  setPrefs(uid, prefs = {}) {
    const e = this.users.get(uid);
    if (!e) return;
    if (prefs.handling) e.prefs.handling = sanitizeHandling(prefs.handling);
    if (TARGET_MODES.includes(prefs.targetMode)) e.prefs.targetMode = prefs.targetMode;
  }
  setBlocked(uid, ids) {
    const e = this.users.get(uid);
    if (e) e.blocked = new Set(ids);
  }
  isBlocked(receiverId, senderId) {
    return !!this.users.get(receiverId)?.blocked.has(senderId);
  }
  updateUser(uid, patch) {
    const e = this.users.get(uid);
    if (!e) return null;
    Object.assign(e.user, patch);
    for (const s of e.sockets) s.data.user = e.user;
    return e.user;
  }
  count() {
    return this.users.size;
  }
}
