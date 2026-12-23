// Records a real lesson from Gemini Live, so the demo can replay it without a key.
//
//   node tools/record-lesson.mjs [take-name]
//
// Uses the same prompt and board tools as the app. Every board call is stamped
// with the point in the audio where it arrived, which is how the app itself
// keeps the board in step with the voice.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSystemInstruction } from '../js/prompt.js';
import { toolDeclarations } from '../js/tools.js';
import { TurnGuard, SPEAK_NUDGE } from '../js/guards.js';
import { readKey, mintToken } from '../server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const take = process.argv[2] || 'take';
const outDir = path.join(here, 'takes');
fs.mkdirSync(outDir, { recursive: true });

const RATE = 24000;
const GAP = 1.6; // seconds of silence around a typed student message

const lecture = fs.readFileSync(path.join(here, '..', 'samples', 'sql-joins.md'), 'utf8');
const settings = { studentName: '', tutorName: 'أستاذ', gender: 'm', dialect: 'eg', strictSources: true, mode: 'explain' };
const files = [{ id: 'f1', name: 'sql-joins.md', kind: 'text', pages: [{ n: 1, text: lecture }] }];

const TURNS = [
  { hidden: '(The call just started. In ONE short sentence say what a JOIN is for, write the topic title on the board, then put the customers and orders tables on the board and point out that Salma has no orders. Speak for about 25 seconds in total, then stop.)' },
  { student: 'طيب إيه الفرق بين INNER JOIN و LEFT JOIN؟', hidden: 'طيب إيه الفرق بين INNER JOIN و LEFT JOIN؟ (Explain in about 25 seconds. Put one comparison table of the two results on the board while you talk.)' },
  { student: 'مش فاهم، ارسمهالي', hidden: 'مش فاهم، ارسمهالي (Draw it with draw_sketch: two overlapping circles, customers and orders, and show where Salma is. Explain in about 20 seconds with a simple everyday comparison.)' },
  { student: 'تمام، اسألني سؤال', hidden: 'تمام، اسألني سؤال (Ask one quiz_question with three options about which query finds customers with no orders. Read the question aloud and then wait.)' },
  { answer: true, hidden: '(The student answered the quiz question: chose the CORRECT answer. React warmly in one sentence, say in one sentence why it is right, and stop.)' },
];

const key = readKey();
if (!key) {
  console.error('Put GEMINI_API_KEY in .env first.');
  process.exit(1);
}

const token = await mintToken(key);
const ws = new WebSocket(
  `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`,
);

const audio = [];
let samples = 0;
const events = [];
const at = () => Number((samples / RATE).toFixed(2));
let turn = -1;
let boardIds = 0;
let settle;
let nudges = 0;
const guard = new TurnGuard();

function silence(seconds) {
  const n = Math.round(seconds * RATE);
  audio.push(Buffer.alloc(n * 2));
  samples += n;
}

function nextTurn() {
  turn++;
  if (turn >= TURNS.length) return finish();
  const t = TURNS[turn];
  guard.studentSpoke();
  if (t.student) {
    silence(GAP / 2);
    events.push({ t: at(), type: 'student', text: t.student });
    silence(GAP);
  } else if (t.answer) {
    silence(2.2);
    events.push({ t: at(), type: 'answer' });
    silence(0.7);
  }
  ws.send(JSON.stringify({ realtimeInput: { text: t.hidden } }));
}

ws.onopen = () =>
  ws.send(
    JSON.stringify({
      setup: {
        model: 'models/gemini-live-1',
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } }, languageCode: 'ar' },
        },
        systemInstruction: { parts: [{ text: buildSystemInstruction({ settings, files, focus: 'f1' }) }] },
        tools: toolDeclarations(),
        outputAudioTranscription: {},
      },
    }),
  );

ws.onmessage = async (ev) => {
  const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text());
  if (msg.setupComplete) return nextTurn();
  const sc = msg.serverContent;
  for (const p of sc?.modelTurn?.parts || []) {
    if (!p.inlineData?.data) continue;
    const buf = Buffer.from(p.inlineData.data, 'base64');
    audio.push(buf);
    samples += buf.length / 2;
    guard.audio(buf.length / 2 / RATE);
  }
  if (sc?.outputTranscription?.text) events.push({ t: at(), type: 'say', text: sc.outputTranscription.text, turn });
  if (msg.toolCall) {
    for (const fc of msg.toolCall.functionCalls) {
      events.push({ t: at(), type: 'board', name: fc.name, args: fc.args || {} });
      guard.boardCall(fc.name);
      const item_id = `b${++boardIds}`;
      ws.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { ok: true, item_id }, scheduling: 'SILENT' }] } }));
    }
  }
  if (sc?.turnComplete) {
    // Late board calls can trail the end of a turn, so wait a moment before moving on.
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (guard.turnEnd()) {
        nudges++;
        ws.send(JSON.stringify({ realtimeInput: { text: SPEAK_NUDGE } }));
      } else nextTurn();
    }, 1200);
  }
};
ws.onclose = (ev) => {
  if (ev.code !== 1000) {
    console.error('closed', ev.code, ev.reason);
    process.exit(1);
  }
};

function finish() {
  const pcm = Buffer.concat(audio);
  fs.writeFileSync(path.join(outDir, `${take}.pcm`), pcm);
  fs.writeFileSync(path.join(outDir, `${take}.json`), JSON.stringify({ duration: at(), events }, null, 1));
  console.log(`${take}: ${at()} s, ${nudges} silent turns repaired, ${events.filter((e) => e.type === 'board').map((e) => e.name).join(', ')}`);
  ws.close(1000);
  setTimeout(() => process.exit(0), 200);
}
setTimeout(() => {
  console.error('timed out at turn', turn);
  process.exit(1);
}, 100000);
