// Repairs for things the live model gets wrong. Each one was seen in recorded lessons.

/** Below this many seconds of speech, a turn that used the board counts as silent. */
export const MIN_SPEECH = 1.2;

export const SPEAK_NUDGE =
  '(You used the board but the student heard nothing. Explain it aloud now in the same short, friendly way. Do not draw it again.)';

/**
 * Watches one tutor turn at a time. Board calls are answered silently so they do
 * not cut the voice, and the model sometimes takes that as the end of its turn:
 * it draws and never speaks. After such a turn, turnEnd() returns true once.
 */
export class TurnGuard {
  constructor() {
    this.nudged = false;
    this.reset();
  }

  reset() {
    this.seconds = 0;
    this.board = 0;
  }

  /** The student said something, so a new exchange starts. */
  studentSpoke() {
    this.nudged = false;
    this.reset();
  }

  audio(seconds) {
    this.seconds += seconds;
  }

  boardCall(name) {
    if (name !== 'search_material') this.board++;
  }

  turnEnd() {
    const silent = this.board > 0 && this.seconds < MIN_SPEECH;
    this.reset();
    if (!silent || this.nudged) return false;
    this.nudged = true;
    return true;
  }
}

/** Rows sometimes arrive as one flat list ("1","Mona","2","Karim"). Cut it by column count. */
export function fixRows(rows, columns) {
  if (!Array.isArray(rows)) return [];
  if (rows.every(Array.isArray)) return rows;
  const flat = rows.flat();
  const width = Math.max(1, columns);
  const out = [];
  for (let i = 0; i < flat.length; i += width) out.push(flat.slice(i, i + width));
  return out;
}

/** The same heading is often sent twice in a row, the second time with a subtitle. */
export function sameTitle(a, b) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return !!norm(a) && norm(a) === norm(b);
}

/** Removes stage directions such as "*(بيكتب على السبورة)*" from the written transcript. */
export function dropStageDirections(text) {
  return text.replace(/\s*\*\([^)*]*\)\*\s*/g, ' ');
}
