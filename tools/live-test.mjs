// Quick console test of the Gemini Live API with Arabic + a whiteboard tool call.
// Usage:  node tools/live-test.mjs ["your question"] [model]
// Reads GEMINI_API_KEY from the environment or from ../.env
// Prints the transcript and tool calls, and saves the spoken answer to tools/answer.wav
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let key = process.env.GEMINI_API_KEY || '';
if (!key) {
  try {
    const m = fs.readFileSync(path.join(here, '..', '.env'), 'utf8').match(/^\s*GEMINI_API_KEY\s*=\s*["']?([^"'\r\n]+)/m);
    if (m) key = m[1].trim();
  } catch {}
}
if (!key) {
  console.error('No GEMINI_API_KEY. Put it in .env next to server.js.');
  process.exit(1);
}

const question = process.argv[2] || 'اشرحلي يعني إيه polymorphism في الـ OOP، واكتب المصطلح على السبورة.';
const model = process.argv[3] || 'gemini-live-1';
const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${key}`;

const setup = {
  model: `models/${model}`,
  generationConfig: {
    responseModalities: ['AUDIO'],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } }, languageCode: 'ar' },
  },
  systemInstruction: {
    parts: [
      {
        text:
          'You are a friendly tutor on a voice call with an Egyptian student. Speak Egyptian Arabic (عامية مصرية), casual. Keep ALL technical terms in English. Use the whiteboard: call add_term for each new term. Keep answers to 3-4 sentences.',
      },
    ],
  },
  tools: [
    {
      functionDeclarations: [
        {
          name: 'add_term',
          description: 'Write a technical term card on the whiteboard.',
          behavior: 'NON_BLOCKING',
          parameters: {
            type: 'OBJECT',
            properties: { term_en: { type: 'STRING' }, meaning_ar: { type: 'STRING' } },
            required: ['term_en', 'meaning_ar'],
          },
        },
      ],
    },
  ],
  inputAudioTranscription: {},
  outputAudioTranscription: {},
  contextWindowCompression: { slidingWindow: {} },
  sessionResumption: {},
};

const ws = new WebSocket(url);
const audio = [];
let transcript = '';
const t0 = Date.now();
let firstAudio = 0;

ws.onopen = () => ws.send(JSON.stringify({ setup }));
ws.onmessage = async (ev) => {
  const raw = typeof ev.data === 'string' ? ev.data : await ev.data.text();
  const msg = JSON.parse(raw);
  if (msg.setupComplete) {
    console.log(`✔ setupComplete (model ${model}) after ${Date.now() - t0} ms`);
    console.log('→', question);
    ws.send(JSON.stringify({ realtimeInput: { text: question } }));
    return;
  }
  const sc = msg.serverContent;
  if (sc) {
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data) {
        if (!firstAudio) firstAudio = Date.now();
        audio.push(Buffer.from(p.inlineData.data, 'base64'));
      }
    }
    if (sc.outputTranscription?.text) {
      transcript += sc.outputTranscription.text;
      process.stdout.write(sc.outputTranscription.text);
    }
    if (sc.interrupted) console.log('\n[interrupted]');
    if (sc.turnComplete) {
      console.log(`\n✔ turnComplete. status=${sc.interactionStatus || '-'}`);
      finish();
    }
  }
  if (msg.toolCall) {
    for (const fc of msg.toolCall.functionCalls) {
      console.log(`\n🛠  ${fc.name}(${JSON.stringify(fc.args)}) id=${fc.id}`);
      ws.send(
        JSON.stringify({
          toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { ok: true }, scheduling: 'SILENT' }] },
        }),
      );
    }
  }
  if (msg.sessionResumptionUpdate?.newHandle) console.log('\n(resumption handle received)');
};
ws.onclose = (ev) => {
  console.log(`socket closed code=${ev.code} reason=${ev.reason}`);
  if (!audio.length) process.exit(ev.code === 1000 ? 0 : 1);
};
ws.onerror = () => {};

let done = false;
function finish() {
  if (done) return;
  done = true;
  const pcm = Buffer.concat(audio);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  const out = path.join(here, 'answer.wav');
  fs.writeFileSync(out, Buffer.concat([header, pcm]));
  console.log(`🔊 saved ${(pcm.length / 48000).toFixed(1)} s of audio to ${out}`);
  if (firstAudio) console.log(`⏱  first audio after ${firstAudio - t0} ms from connect`);
  ws.close(1000);
  setTimeout(() => process.exit(0), 300);
}
setTimeout(() => {
  console.log('\n(timeout)');
  finish();
}, 45000);
