// Clear classification, score and attack (garbage lines sent) calculation.

export const ATTACK_TABLE = {
  none: [0, 0, 1, 2, 4],
  mini: [0, 0, 1, 2, 4],
  full: [0, 2, 4, 6, 6],
};
// Extra attack for consecutive line clears (index = combo count; 0 = first clear)
export const COMBO_TABLE = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5];
export const B2B_BONUS = 1;
export const PERFECT_CLEAR_BONUS = 10;

const SCORE_TABLE = {
  none: [0, 100, 300, 500, 800],
  mini: [100, 200, 400, 400, 400],
  full: [400, 800, 1200, 1600, 1600],
};
const PC_SCORE = [0, 800, 1200, 1800, 2000];

const LINE_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];

// A "difficult" clear keeps/extends Back-to-Back: a 4-line clear or any T-Spin that clears lines.
export function isDifficult(lines, spin) {
  return lines > 0 && (lines >= 4 || spin !== 'none');
}

export function clearName(lines, spin) {
  if (spin === 'full') return lines ? `T-SPIN ${LINE_NAMES[lines]}` : 'T-SPIN';
  if (spin === 'mini') return lines ? `T-SPIN MINI ${LINE_NAMES[lines]}` : 'T-SPIN MINI';
  return LINE_NAMES[lines];
}

/**
 * Evaluates a lock.
 * @param {object} p
 * @param {number} p.lines - lines cleared by this lock
 * @param {'none'|'mini'|'full'} p.spin
 * @param {number} p.b2b - B2B chain BEFORE this lock (-1 = none yet, 0 = one difficult clear, 1 = B2B x1...)
 * @param {number} p.combo - combo BEFORE this lock (-1 = no active combo)
 * @param {boolean} p.perfectClear
 * @param {number} [p.level=1]
 * @returns {{attack:number, score:number, b2b:number, combo:number, b2bActive:boolean, name:string}}
 */
export function evaluateClear({ lines, spin, b2b, combo, perfectClear, level = 1 }) {
  let attack = 0;
  let score = 0;
  let nextB2b = b2b;
  let nextCombo = combo;
  let b2bActive = false;

  if (lines > 0) {
    nextCombo = combo + 1;
    attack += ATTACK_TABLE[spin][Math.min(lines, 4)];
    if (spin === 'mini' && lines === 1) attack = 0;
    let base = SCORE_TABLE[spin][Math.min(lines, 4)];
    if (isDifficult(lines, spin)) {
      if (b2b >= 0) {
        b2bActive = true;
        attack += B2B_BONUS;
        base = Math.floor(base * 1.5);
      }
      nextB2b = b2b + 1;
    } else {
      nextB2b = -1; // a plain single/double/triple breaks Back-to-Back
    }
    attack += COMBO_TABLE[Math.min(nextCombo, COMBO_TABLE.length - 1)];
    score += base * level + 50 * nextCombo * level;
    if (perfectClear) {
      attack += PERFECT_CLEAR_BONUS;
      score += (b2bActive && lines >= 4 ? 3200 : PC_SCORE[Math.min(lines, 4)]) * level;
    }
  } else {
    nextCombo = -1;
    score += SCORE_TABLE[spin][0] * (spin === 'none' ? 0 : level);
  }
  return {
    attack,
    score,
    b2b: nextB2b,
    combo: nextCombo,
    b2bActive,
    name: clearName(lines, spin),
  };
}

export function computeStats(stats, frames) {
  const seconds = Math.max(frames / 60, 1 / 60);
  return {
    apm: (stats.attack / seconds) * 60,
    pps: stats.pieces / seconds,
    kpp: stats.pieces ? stats.keys / stats.pieces : 0,
    lpm: (stats.lines / seconds) * 60,
  };
}
