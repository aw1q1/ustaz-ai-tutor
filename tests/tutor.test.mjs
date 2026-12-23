import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TurnGuard, fixRows, sameTitle, dropStageDirections } from '../js/guards.js';
import { SearchIndex, normalize, fileKind } from '../js/materials.js';
import { toolDeclarations, runTool, BOARD_TOOLS } from '../js/tools.js';
import { buildSystemInstruction } from '../js/prompt.js';
import { toChalk, lightness } from '../js/chalk.js';
import { detectDir } from '../js/whiteboard.js';
import { socketUrl } from '../js/live-client.js';

test('a turn that draws without speaking is nudged once', () => {
  const g = new TurnGuard();
  g.boardCall('show_table');
  assert.equal(g.turnEnd(), true);
  g.boardCall('show_table');
  assert.equal(g.turnEnd(), false, 'never nudges twice for one question');
  g.studentSpoke();
  g.boardCall('show_table');
  g.audio(4);
  assert.equal(g.turnEnd(), false, 'spoke, so nothing to repair');
});

test('searching the files alone is not a silent turn', () => {
  const g = new TurnGuard();
  g.boardCall('search_material');
  assert.equal(g.turnEnd(), false);
});

test('flat table rows are cut back into rows', () => {
  // As received in a real lesson.
  assert.deepEqual(fixRows(['1', 'Mona', '2', 'Karim'], 2), [['1', 'Mona'], ['2', 'Karim']]);
  assert.deepEqual(fixRows([['1', 'Mona']], 2), [['1', 'Mona']]);
  assert.deepEqual(fixRows(undefined, 2), []);
});

test('a repeated heading is recognised', () => {
  assert.ok(sameTitle('SQL JOINs', ' sql  joins '));
  assert.ok(!sameTitle('', ''));
});

test('stage directions are cut from the transcript, normal brackets stay', () => {
  assert.equal(dropStageDirections('تعالى نبدأ. *(تجهيز السبورة)* طبعًا'), 'تعالى نبدأ. طبعًا');
  assert.equal(dropStageDirections('COUNT(*) و SUM(total)'), 'COUNT(*) و SUM(total)');
});

const files = [
  { id: 'a', name: 'joins.md', kind: 'text', pages: [{ n: 1, text: 'LEFT JOIN returns every row from the left table' }] },
  { id: 'b', name: 'normal.pptx', kind: 'pptx', pages: [{ n: 1, text: 'مقدمة' }, { n: 2, text: 'المفتاح الأساسي يميز كل صف' }] },
];

test('search finds the right page in English and Arabic', () => {
  const index = new SearchIndex();
  index.build(files);
  assert.equal(index.search('left join')[0].file, 'joins.md');
  const ar = index.search('المفتاح الاساسى')[0];
  assert.equal(ar.file, 'normal.pptx');
  assert.equal(ar.slide, 2);
  assert.deepEqual(index.search('photosynthesis'), []);
  assert.equal(normalize('إلى'), normalize('الي'));
});

test('file types', () => {
  assert.equal(fileKind('Lecture.PDF'), 'pdf');
  assert.equal(fileKind('photo.png'), null);
});

test('with thinking on, every tool is non-blocking', () => {
  const kinds = (o) => new Set(toolDeclarations(o)[0].functionDeclarations.map((f) => f.behavior));
  assert.ok(kinds().has('BLOCKING'));
  assert.deepEqual([...kinds({ thinking: 'LOW' })], ['NON_BLOCKING']);
});

test('every declared board tool is implemented', async () => {
  const board = new Proxy({}, { get: () => () => ({ ok: true }) });
  for (const t of BOARD_TOOLS) {
    const r = await runTool({ name: t.name, args: {} }, { board });
    assert.equal(r.response.ok, true, t.name);
  }
});

test('the prompt follows the settings', () => {
  const make = (s) => buildSystemInstruction({ settings: { mode: 'explain', strictSources: true, ...s }, files, focus: 'a' });
  assert.match(make({ gender: 'f' }), /FEMININE/);
  assert.match(make({ gender: 'm' }), /MASCULINE/);
  assert.match(make({}), /Teach ONLY from the course material/);
  assert.match(make({ maxInlineChars: 60 }), /Only PART of the material/);
});

test('dark ink turns into chalk, chalk stays', () => {
  assert.equal(toChalk('#000'), '#F4F1E6');
  assert.equal(toChalk('#c62828'), '#FF9B85');
  assert.equal(toChalk('#F7D560'), '#F7D560');
  assert.equal(toChalk('none'), 'none');
  assert.ok(lightness('#fff') > 0.99);
});

test('an Arabic sentence that opens in English still reads right to left', () => {
  assert.equal(detectDir('LEFT JOIN مع شرط إن order_id يكون NULL'), 'rtl');
  assert.equal(detectDir('customer_id'), 'ltr');
  assert.equal(detectDir('250'), 'auto');
});

test('tokens and keys go to the endpoint that accepts them', () => {
  assert.match(socketUrl({ token: 'auth_tokens/x' }), /Constrained\?access_token=auth_tokens%2Fx$/);
  assert.match(socketUrl({ key: 'k' }), /BidiGenerateContent\?key=k$/);
});

test('the demo lesson only uses tools that exist, in order', () => {
  const lesson = JSON.parse(fs.readFileSync(new URL('../demo/lesson.json', import.meta.url), 'utf8'));
  const names = new Set(BOARD_TOOLS.map((t) => t.name));
  let last = 0;
  for (const e of lesson.events) {
    assert.ok(e.t >= last && e.t <= lesson.duration);
    last = e.t;
    if (e.type === 'board') assert.ok(names.has(e.name), e.name);
    if (e.type === 'say' || e.type === 'student') assert.ok(e.text && e.en);
  }
});
