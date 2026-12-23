// AI Tutor: app orchestration (UI, courses, materials, call lifecycle, board sync).
import { LiveClient } from './live-client.js';
import { Microphone, Speaker } from './audio.js';
import { db, uid } from './storage.js';
import { extract, SearchIndex, renderPdfPage, canvasToJpegB64, pageLabel, fileKind } from './materials.js';
import { Whiteboard, detectDir } from './whiteboard.js';
import { toolDeclarations, runTool, toolLabel } from './tools.js';
import { buildSystemInstruction, kickoffMessage } from './prompt.js';
import { TurnGuard, SPEAK_NUDGE, dropStageDirections } from './guards.js';
import { VoiceLine } from './chalk.js';
import { DemoLesson } from './demo.js';

const $ = (s) => document.querySelector(s);

const VOICES = [
  'Charon', 'Puck', 'Kore', 'Fenrir', 'Orus', 'Aoede', 'Leda', 'Zephyr', 'Iapetus', 'Algieba', 'Alnilam', 'Rasalgethi',
  'Sadaltager', 'Schedar', 'Umbriel', 'Enceladus', 'Algenib', 'Achird', 'Zubenelgenubi', 'Gacrux', 'Callirrhoe',
  'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Pulcherrima', 'Vindemiatrix', 'Sadachbia', 'Sulafat',
];

const DEFAULTS = {
  apiKey: '',
  studentName: '',
  tutorName: 'أستاذ',
  gender: 'm',
  dialect: 'eg',
  voice: 'Charon',
  languageCode: 'ar',
  strictSources: true,
  model: 'gemini-live-1',
  customModel: '',
  silenceMs: '800',
  startSensitivity: 'START_SENSITIVITY_HIGH',
  thinking: '',
  volume: 1,
  debug: false,
  mode: 'explain',
  maxInlineChars: 120000,
};

// ---------------- state ----------------
const state = {
  settings: { ...DEFAULTS, ...JSON.parse(localStorage.getItem('tutor.settings') || '{}') },
  courses: [],
  courseId: localStorage.getItem('tutor.course') || null,
  files: [],
  focusFileId: null,
  index: new SearchIndex(),
  serverKey: false,
  auth: null,
  demo: null,
  // call
  inCall: false,
  client: null,
  mic: null,
  speaker: null,
  resumeHandle: null,
  userClosing: false,
  reconnecting: false,
  retries: 0,
  guard: new TurnGuard(),
  waitTimer: null,
  muted: false,
  // transcript
  transcript: [],
  lastRole: null,
  toolChain: Promise.resolve(),
  flushSignal: null,
  flushResolve: null,
};

function saveSettings() {
  localStorage.setItem('tutor.settings', JSON.stringify(state.settings));
}

// ---------------- UI helpers ----------------
let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), kind === 'error' ? 7000 : 3500);
}

function setStatus(kind, text) {
  const p = $('#statusPill');
  p.className = 'pill pill-' + kind;
  p.textContent = text;
}

function setTutorState(text) {
  $('#tutorState').textContent = text;
}

function activity(text) {
  const a = $('#activity');
  a.innerHTML = '';
  const s = document.createElement('span');
  s.className = 'act';
  s.textContent = text;
  a.appendChild(s);
}

const icon = (id) => `<svg><use href="#i-${id}"/></svg>`;

function esc(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------------- board ----------------
let saveTimer;
const board = new Whiteboard($('#board'), {
  onChange: () => {
    updateBoardEmpty();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistState, 800);
  },
  onQuizAnswer: ({ question, chosen, correct, correctAnswer }) => {
    const msg = `(The student answered the quiz question "${question}": chose "${chosen}" — ${
      correct ? 'CORRECT' : `WRONG, the correct answer is "${correctAnswer}"`
    }. React briefly, explain why, then continue.)`;
    if (state.inCall && state.client?.ready) state.client.sendText(msg);
    else {
      if (!state.demo) toast(correct ? 'إجابة صح' : 'إجابة غلط');
    };
  },
  getPageImage: (fileName, page) => getPageImage(fileName, page),
});

$('#board').addEventListener('pagechange', (e) => {
  $('#pageInfo').textContent = `${e.detail.index + 1} / ${e.detail.total}`;
});
$('#board').addEventListener('term', () => renderGlossary());

function updateBoardEmpty() {
  const empty = board.pages.length === 1 && board.isEmpty();
  $('#boardEmpty').hidden = !empty;
}

$('#prevPage').onclick = () => board.show(board.current - 1);
$('#nextPage').onclick = () => board.show(board.current + 1);
$('#newBoardBtn').onclick = () => board.clear();
$('#resetBoardBtn').onclick = () => {
  if (confirm('تمسح كل صفحات السبورة والمصطلحات للمادة دي؟')) {
    board.reset();
    renderGlossary();
  }
};
$('#exportBtn').onclick = exportNotes;

async function getPageImage(fileName, page) {
  const want = String(fileName || '').toLowerCase().trim();
  const f =
    state.files.find((x) => x.name.toLowerCase() === want) ||
    state.files.find((x) => x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase().replace(/\.\w+$/, '')));
  if (!f) return null;
  const n = Math.min(Math.max(1, Number(page) || 1), f.pages.length || 1);
  const label = pageLabel(f.kind);
  if (f.kind === 'pdf') {
    const full = await db.getFile(f.id);
    if (full?.blob) {
      const canvas = await renderPdfPage(full.blob, n, 1.6);
      return {
        file: f.name,
        page: n,
        label,
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
        jpeg: canvasToJpegB64(canvas, 1024, 0.8),
      };
    }
  }
  const p = f.pages.find((x) => x.n === n);
  return { file: f.name, page: n, label, text: p?.text || '(empty)' };
}

// ---------------- glossary / transcript ----------------
function renderGlossary() {
  const ul = $('#glossary');
  ul.innerHTML = '';
  for (const t of board.terms) {
    const li = document.createElement('li');
    li.innerHTML = `<button><span class="g-en">${esc(t.term_en)}</span><br><span class="g-ar" dir="${detectDir(t.meaning_ar)}">${esc(
      t.meaning_ar || '',
    )}</span></button>`;
    li.firstChild.onclick = () => {
      if (!t.id) return;
      document.body.classList.remove('side-open');
      board.highlight({ item_id: t.id });
    };
    ul.appendChild(li);
  }
  $('#termCount').textContent = board.terms.length;
  $('#glossaryEmpty').hidden = board.terms.length > 0;
}

function addTranscript(role, text, { append = true } = {}) {
  const box = $('#transcript');
  const last = state.transcript[state.transcript.length - 1];
  if (append && last && last.role === role && !last.closed) {
    last.text = role === 'tutor' ? dropStageDirections(last.text + text) : last.text + text;
    last.el.querySelector('.t').textContent = last.text;
  } else {
    const el = document.createElement('div');
    el.className = 'msg ' + role;
    const who = role === 'user' ? state.settings.studentName || 'أنا' : role === 'tutor' ? state.settings.tutorName : '';
    el.innerHTML = `${who ? `<span class="who">${esc(who)}</span>` : ''}<span class="t"></span>`;
    el.querySelector('.t').textContent = text;
    box.appendChild(el);
    state.transcript.push({ role, text, el, closed: role === 'system' });
  }
  box.scrollTop = box.scrollHeight;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistState, 1500);
}

function closeTurn(role) {
  for (let i = state.transcript.length - 1; i >= 0; i--) {
    const m = state.transcript[i];
    if (m.role === role) {
      m.closed = true;
      break;
    }
  }
}

function recentTranscript(maxChars = 2500) {
  let s = state.transcript
    .filter((m) => m.role !== 'system')
    .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.text.trim()}`)
    .join('\n');
  if (s.length > maxChars) s = '…' + s.slice(-maxChars);
  return s;
}

let captionTimer;
function showCaption(text) {
  const c = $('#caption');
  c.className = 'caption';
  const t = text.trim();
  if (!t) return;
  c.textContent = t.length > 220 ? '…' + t.slice(-220) : t;
  c.hidden = false;
  c.classList.remove('fade');
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => c.classList.add('fade'), 4000);
}

// ---------------- tabs ----------------
document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => {
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t === tab);
      t.setAttribute('aria-selected', t === tab);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + tab.dataset.tab));
  };
});

// ---------------- courses ----------------
async function loadCourses() {
  state.courses = (await db.listCourses()).sort((a, b) => a.created - b.created);
  if (!state.courses.length) {
    const c = { id: uid('course'), name: 'مادتي', created: Date.now() };
    await db.putCourse(c);
    state.courses = [c];
  }
  if (!state.courses.find((c) => c.id === state.courseId)) state.courseId = state.courses[0].id;
  renderCourseSelect();
  await openCourse(state.courseId);
}

function renderCourseSelect() {
  const sel = $('#courseSelect');
  sel.innerHTML = state.courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  sel.value = state.courseId;
}

async function openCourse(id) {
  if (state.inCall) await endCall();
  clearTimeout(saveTimer);
  state.courseId = id;
  localStorage.setItem('tutor.course', id);
  state.files = (await db.listFiles(id)).sort((a, b) => a.added - b.added).map(stripBlob);
  const st = await db.getState(id);
  state.focusFileId = st?.focusFileId || null;
  board.reset();
  if (st?.board) board.restore(st.board);
  $('#transcript').innerHTML = '';
  state.transcript = [];
  for (const m of st?.transcript || []) {
    addTranscript(m.role, m.text, { append: false });
    closeTurn(m.role);
  }
  rebuildIndex();
  renderFiles();
  renderGlossary();
  updateBoardEmpty();
}

function stripBlob(f) {
  const { blob, ...rest } = f;
  return rest;
}

async function persistState() {
  // The demo lesson borrows the board; it must not replace the student's own.
  if (!state.courseId || state.demo) return;
  await db.putState({
    courseId: state.courseId,
    board: board.serialize(),
    transcript: state.transcript.slice(-300).map((m) => ({ role: m.role, text: m.text })),
    focusFileId: state.focusFileId,
    updated: Date.now(),
  });
}

$('#courseSelect').onchange = (e) => openCourse(e.target.value);
$('#newCourseBtn').onclick = async () => {
  const name = prompt('اسم المادة الجديدة:');
  if (!name) return;
  const c = { id: uid('course'), name: name.trim(), created: Date.now() };
  await db.putCourse(c);
  state.courses.push(c);
  state.courseId = c.id;
  renderCourseSelect();
  await openCourse(c.id);
};
$('#renameCourseBtn').onclick = async () => {
  const c = state.courses.find((x) => x.id === state.courseId);
  const name = prompt('الاسم الجديد:', c?.name);
  if (!name || !c) return;
  c.name = name.trim();
  await db.putCourse(c);
  renderCourseSelect();
};
$('#deleteCourseBtn').onclick = async () => {
  const c = state.courses.find((x) => x.id === state.courseId);
  if (!c || !confirm(`تحذف المادة "${c.name}" وكل ملفاتها والسبورة بتاعتها؟ مش هينفع ترجعها.`)) return;
  await db.deleteCourse(c.id);
  state.courseId = null;
  await loadCourses();
};

// ---------------- files ----------------
function rebuildIndex() {
  state.index.build(state.files);
  const total = state.files.filter((f) => f.active !== false).reduce((a, f) => a + f.pages.reduce((b, p) => b + p.text.length, 0), 0);
  const budget = state.settings.maxInlineChars;
  $('#budgetHint').textContent = state.files.length
    ? total > budget
      ? `المادة كبيرة (${Math.round(total / 1000)}k حرف): الأستاذ هيقرا أول ${Math.round(budget / 1000)}k حرف كاملين ويدوّر في الباقي لما يحتاج. اختار "ابدأ منه" للملف اللي عايز تذاكره.`
      : `الأستاذ هيقرا كل الملفات المختارة كاملة (${Math.round(total / 1000)}k حرف).`
    : '';
}

function renderFiles() {
  const ul = $('#fileList');
  ul.innerHTML = '';
  for (const f of state.files) {
    const li = document.createElement('li');
    li.className = 'file' + (f.id === state.focusFileId ? ' focus' : '');
    const chars = f.pages.reduce((a, p) => a + p.text.length, 0);
    const empty = chars < 50 * Math.max(1, f.pages.length) * 0.2;
    li.innerHTML = `
      <button class="fname" title="افتح الملف">${esc(f.name)}</button>
      <button class="fdel icon-btn" aria-label="حذف ${esc(f.name)}">${icon('close')}</button>
      <div class="fmeta">
        <span>${f.pages.length} ${{ pdf: 'صفحة', pptx: 'سلايد', docx: 'جزء', text: 'جزء' }[f.kind] || ''}</span>
        <label title="الأستاذ يقراه كامل"><input type="checkbox" ${f.active !== false ? 'checked' : ''}> في الشرح</label>
        <button class="focus-btn">${f.id === state.focusFileId ? 'بنذاكره دلوقتي' : 'ابدأ منه'}</button>
        ${empty ? '<span class="warn">صور بس، مفيش نص يتقري</span>' : ''}
      </div>`;
    li.querySelector('.fname').onclick = () => openViewer(f.id, 1);
    li.querySelector('.fdel').onclick = async () => {
      if (!confirm(`تحذف "${f.name}"؟`)) return;
      await db.deleteFile(f.id);
      state.files = state.files.filter((x) => x.id !== f.id);
      if (state.focusFileId === f.id) state.focusFileId = null;
      rebuildIndex();
      renderFiles();
      persistState();
    };
    li.querySelector('input[type=checkbox]').onchange = async (e) => {
      f.active = e.target.checked;
      const full = await db.getFile(f.id);
      full.active = f.active;
      await db.putFile(full);
      rebuildIndex();
      if (state.inCall) toast('التغيير هيتطبق في المكالمة الجاية');
    };
    li.querySelector('.focus-btn').onclick = () => {
      state.focusFileId = state.focusFileId === f.id ? null : f.id;
      renderFiles();
      persistState();
      if (state.inCall && state.focusFileId) {
        state.client?.sendText(`(The student wants to study "${f.name}" now. Start explaining it from the beginning.)`);
      }
    };
    ul.appendChild(li);
  }
}

async function handleFiles(list) {
  const files = [...list].filter((f) => fileKind(f.name));
  const skipped = [...list].filter((f) => !fileKind(f.name));
  if (skipped.length) toast('اتجاهل: ' + skipped.map((f) => f.name).join('، ') + ' (نوع مش مدعوم)', 'error');
  if (!files.length) return;
  const prog = $('#uploadProgress');
  prog.hidden = false;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const setP = (p) => {
      prog.querySelector('div').style.width = `${((i + p) / files.length) * 100}%`;
      prog.querySelector('span').textContent = `بقرا ${file.name}… ${Math.round(p * 100)}%`;
    };
    setP(0);
    try {
      const res = await extract(file, setP);
      const rec = {
        id: uid('file'),
        courseId: state.courseId,
        name: file.name,
        kind: res.kind,
        pages: res.pages,
        blob: res.blob || null,
        active: true,
        added: Date.now(),
      };
      await db.putFile(rec);
      state.files.push(stripBlob(rec));
      if (state.inCall && state.client?.ready) {
        state.client.sendContext(
          `[Note] The student just uploaded a new file "${rec.name}" (${rec.pages.length} ${pageLabel(rec.kind)}s). Use search_material to read from it.`,
        );
      }
    } catch (e) {
      console.error(e);
      toast(`مقدرتش أقرا ${file.name}: ${e.message}`, 'error');
    }
  }
  prog.hidden = true;
  rebuildIndex();
  renderFiles();
  toast('الملفات جاهزة');
}

$('#fileInput').onchange = (e) => {
  handleFiles(e.target.files);
  e.target.value = '';
};
const dz = $('#dropZone');
['dragenter', 'dragover'].forEach((ev) =>
  dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.add('over');
  }),
);
['dragleave', 'drop'].forEach((ev) =>
  dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.remove('over');
  }),
);
dz.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));
// allow dropping anywhere on the page
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  if (!dz.contains(e.target)) {
    e.preventDefault();
    if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
  }
});

// ---------------- source viewer ----------------
const viewer = { fileId: null, page: 1 };

async function openViewer(fileId, page) {
  const f = state.files.find((x) => x.id === fileId);
  if (!f) return;
  viewer.fileId = fileId;
  viewer.page = Math.min(Math.max(1, page), f.pages.length || 1);
  $('#viewerTitle').textContent = f.name;
  $('#viewerPage').textContent = `${viewer.page} / ${f.pages.length}`;
  const body = $('#viewerBody');
  body.innerHTML = '<p class="muted">…</p>';
  if (!$('#viewerDialog').open) $('#viewerDialog').showModal();
  const img = await getPageImage(f.name, viewer.page);
  body.innerHTML = '';
  if (img?.dataUrl) {
    const im = new Image();
    im.src = img.dataUrl;
    body.appendChild(im);
  } else {
    const d = document.createElement('div');
    d.className = 'vtext';
    d.textContent = img?.text || '';
    body.appendChild(d);
  }
}

$('#viewerPrev').onclick = () => openViewer(viewer.fileId, viewer.page - 1);
$('#viewerNext').onclick = () => openViewer(viewer.fileId, viewer.page + 1);
$('#viewerClose').onclick = () => $('#viewerDialog').close();
$('#viewerShow').onclick = async () => {
  const f = state.files.find((x) => x.id === viewer.fileId);
  $('#viewerDialog').close();
  const r = await board.sourcePage({ file_name: f.name, page: viewer.page });
  if (state.inCall && state.client?.ready) {
    if (r.image) state.client.sendImage(r.image);
    state.client.sendContext(`[Note] The student put "${f.name}" ${pageLabel(f.kind)} ${viewer.page} on the board (item ${r.item_id}).`);
  }
};
$('#viewerExplain').onclick = async () => {
  const f = state.files.find((x) => x.id === viewer.fileId);
  const page = viewer.page;
  $('#viewerDialog').close();
  const ask = `(The student is looking at "${f.name}" ${pageLabel(f.kind)} ${page} and wants you to explain it. It is on the board now. Explain it step by step using the board.)`;
  const r = await board.sourcePage({ file_name: f.name, page });
  if (state.inCall && state.client?.ready) {
    if (r.image) state.client.sendImage(r.image);
    state.client.sendText(ask);
  } else {
    state.pendingKickoff = ask;
    state.pendingImage = r.image;
    startCall();
  }
};

// ---------------- settings ----------------
function fillSettingsForm() {
  const form = $('#settingsForm');
  $('#voiceSelect').innerHTML = VOICES.map((v) => `<option>${v}</option>`).join('');
  for (const [k, v] of Object.entries(state.settings)) {
    const el = form.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v;
  }
  if (!['gemini-live-1', 'gemini-4-live'].includes(state.settings.model)) {
    form.elements.model.value = 'custom';
    form.elements.customModel.value = state.settings.model;
  }
  $('#customModelWrap').hidden = form.elements.model.value !== 'custom';
  $('#keySource').textContent = state.serverKey
    ? 'فيه مفتاح في ملف .env، وهيتستخدم لو سبت الخانة فاضية.'
    : state.settings.apiKey
      ? 'فيه مفتاح محفوظ في المتصفح.'
      : 'لسه مفيش مفتاح.';
}

$('#settingsBtn').onclick = () => {
  fillSettingsForm();
  $('#settingsDialog').showModal();
};
$('#settingsForm').elements.model.onchange = (e) => ($('#customModelWrap').hidden = e.target.value !== 'custom');
$('#settingsDialog').addEventListener('close', () => {
  if ($('#settingsDialog').returnValue !== 'save') return;
  const form = $('#settingsForm');
  const s = state.settings;
  for (const k of Object.keys(DEFAULTS)) {
    const el = form.elements[k];
    if (!el) continue;
    s[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value.trim();
  }
  if (s.model === 'custom') s.model = s.customModel || 'gemini-live-1';
  saveSettings();
  state.speaker?.setVolume(s.volume);
  if (state.client) state.client.debug = s.debug;
  renderChips();
  toast(state.inCall ? 'اتحفظ. بعض الإعدادات هتتطبق في المكالمة الجاية.' : 'اتحفظ');
});

$('#modeSelect').value = state.settings.mode;
$('#modeSelect').onchange = (e) => {
  state.settings.mode = e.target.value;
  saveSettings();
  if (state.inCall && state.client?.ready) {
    const m = { explain: 'lesson/explanation', qa: 'question answering', quiz: 'quiz/revision' }[e.target.value];
    state.client.sendText(`(The student switched the session to ${m} mode. Adapt now: ${
      e.target.value === 'quiz' ? 'start asking revision questions one at a time.' : e.target.value === 'qa' ? 'ask what they want to ask about.' : 'continue explaining the material step by step.'
    })`);
  }
};

// ---------------- quick chips ----------------
function renderChips() {
  const f = state.settings.gender === 'f';
  const chips = [
    ['مش فاهم، بسّطها', f ? 'أنا مش فاهمة الجزء ده، ممكن تشرحه بطريقة أبسط وبمثال؟' : 'أنا مش فاهم الجزء ده، ممكن تشرحه بطريقة أبسط وبمثال؟'],
    ['ارسمهالي', 'ممكن ترسم لي الفكرة دي على السبورة؟'],
    ['مثال', 'اديني مثال عملي على الكلام ده.'],
    ['اسألني', 'اسألني سؤال على اللي شرحته عشان أتأكد إني فاهم.'],
    ['لخّص', 'لخّص لي اللي شرحناه لحد دلوقتي على السبورة في نقط.'],
    ['كمّل', 'تمام، كمّل.'],
    ['عيد', 'ممكن تعيد آخر حتة تاني؟'],
  ];
  const box = $('#chips');
  box.innerHTML = '';
  for (const [label, text] of chips) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => sendUserText(text);
    box.appendChild(b);
  }
}

/** Sends a message that expects an answer, and says so if none comes. */
function ask(text) {
  state.guard.studentSpoke();
  state.client?.sendText(text);
  clearTimeout(state.waitTimer);
  state.waitTimer = setTimeout(() => {
    if (state.inCall) toast('الأستاذ اتأخر في الرد. ابعت سؤالك تاني.', 'error');
  }, 15000);
}

function sendUserText(text) {
  if (!text.trim()) return;
  if (!state.inCall || !state.client?.ready) {
    state.pendingKickoff = text;
    startCall();
    return;
  }
  state.speaker?.clear();
  closeTurn('tutor');
  addTranscript('user', text, { append: false });
  closeTurn('user');
  ask(text);
}

$('#textForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#textInput').value;
  $('#textInput').value = '';
  sendUserText(v);
};

// ---------------- call lifecycle ----------------
const hasKey = () => !!(state.settings.apiKey || state.serverKey);

/** A pasted key wins. Otherwise the local server trades its .env key for a short-lived token. */
async function getAuth({ fresh = true } = {}) {
  if (state.settings.apiKey) return { key: state.settings.apiKey };
  if (!state.serverKey) throw Object.assign(new Error('NO_KEY'), { code: 'NO_KEY' });
  // Resuming a session needs the token that opened it.
  if (!fresh && state.auth?.token) return state.auth;
  const r = await fetch('api/token', { method: 'POST', headers: { 'x-ustaz': '1' } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || 'Token request failed');
  return { token: body.token };
}

function modelName() {
  return state.settings.model || 'gemini-live-1';
}

function buildSetup({ handle, withContext, languageCodeOverride } = {}) {
  const s = state.settings;
  const focus = state.focusFileId;
  const systemText = buildSystemInstruction({
    settings: s,
    files: state.files,
    focus,
    boardSummary: board.isEmpty() ? '' : board.summary(),
    recentTranscript: withContext ? recentTranscript() : '',
  });
  const speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.voice || 'Charon' } } };
  const lc = languageCodeOverride !== undefined ? languageCodeOverride : s.languageCode;
  if (lc) speechConfig.languageCode = lc;
  const generationConfig = { responseModalities: ['AUDIO'], speechConfig };
  if (s.thinking) generationConfig.thinkingConfig = { thinkingLevel: s.thinking };
  const setup = {
    model: `models/${modelName()}`,
    generationConfig,
    systemInstruction: { parts: [{ text: systemText }] },
    tools: toolDeclarations({ thinking: s.thinking }),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: s.startSensitivity || 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        silenceDurationMs: Number(s.silenceMs) || 800,
        prefixPaddingMs: 200,
      },
    },
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: handle ? { handle } : {},
  };
  return setup;
}

function makeClient() {
  const c = new LiveClient({ debug: state.settings.debug });
  c.addEventListener('audio', (e) => {
    clearTimeout(state.waitTimer);
    state.guard.audio(state.speaker?.play(e.detail) || 0);
  });
  c.addEventListener('interrupted', () => {
    state.speaker?.clear();
    flushBoard();
    const last = [...state.transcript].reverse().find((m) => m.role === 'tutor');
    if (last && !last.closed) last.el.classList.add('cut');
    closeTurn('tutor');
  });
  c.addEventListener('inputTranscript', (e) => {
    state.guard.studentSpoke();
    closeTurn('tutor');
    addTranscript('user', e.detail);
  });
  c.addEventListener('outputTranscript', (e) => {
    closeTurn('user');
    addTranscript('tutor', e.detail);
    const last = state.transcript[state.transcript.length - 1];
    if (last?.role === 'tutor') showCaption(last.text);
  });
  c.addEventListener('turnComplete', () => {
    clearTimeout(state.waitTimer);
    if (state.guard.turnEnd()) c.sendText(SPEAK_NUDGE);
    closeTurn('tutor');
    closeTurn('user');
  });
  c.addEventListener('toolCall', (e) => handleToolCalls(e.detail));
  c.addEventListener('goAway', () => {
    if (state.inCall) reconnect('goAway');
  });
  c.addEventListener('resumption', (e) => {
    const u = e.detail;
    if (u.resumable && u.newHandle) state.resumeHandle = u.newHandle;
  });
  c.addEventListener('close', (e) => {
    if (c !== state.client || !c.everReady) return;
    if (!state.inCall || state.userClosing) return;
    const { code, reason } = e.detail;
    console.warn('Live socket closed', code, reason);
    if (/api key|auth|permission|credential/i.test(reason || '')) {
      failCall('المفتاح مش شغال: ' + reason);
      return;
    }
    reconnect(`close ${code}`);
  });
  return c;
}

async function connectClient({ handle, withContext } = {}) {
  let lcTries = [state.settings.languageCode];
  if (state.settings.languageCode && state.settings.languageCode !== 'ar') lcTries.push('ar');
  if (state.settings.languageCode) lcTries.push('');
  lcTries = [...new Set(lcTries)];
  let lastErr;
  for (const lc of lcTries) {
    // Each new session uses up a token, so every attempt asks for its own.
    state.auth = await getAuth({ fresh: !handle });
    const client = makeClient();
    state.client = client;
    try {
      await client.connect(state.auth, buildSetup({ handle, withContext, languageCodeOverride: lc }));
      if (lc !== state.settings.languageCode) {
        toast(`لغة الصوت "${state.settings.languageCode}" مش مقبولة، استخدمت "${lc || 'تلقائي'}".`);
      }
      return client;
    } catch (e) {
      lastErr = e;
      // 1007 = invalid argument (e.g. unsupported language code); try the next option
      if (e.code === 1007 && /lang|locale|bcp|speech/i.test(e.message)) continue;
      throw e;
    }
  }
  throw lastErr;
}

async function startCall() {
  if (state.inCall) return;
  if (state.demo) await stopDemo();
  const btn = $('#callBtn');
  btn.disabled = true;
  setStatus('connecting', 'بيتصل…');
  setTutorState('بيتصل…');
  try {
    if (!hasKey()) throw Object.assign(new Error('NO_KEY'), { code: 'NO_KEY' });
    state.speaker = new Speaker({
      onLevel: (l) => (levels.out = l),
      onActive: (a) => {
        setTutorState(a ? 'بيتكلم… (اتكلم عشان تقاطعه)' : state.muted ? 'المايك مقفول' : 'سامعك');
      },
    });
    await state.speaker.start();
    state.speaker.setVolume(state.settings.volume);

    state.mic = new Microphone({
      onChunk: (b64) => {
        if (state.client?.ready) state.client.sendAudio(b64);
      },
      onLevel: (l) => (levels.mic = l),
    });
    try {
      await state.mic.start();
    } catch (e) {
      throw Object.assign(new Error('MIC'), { code: 'MIC', cause: e });
    }

    state.inCall = true;
    state.userClosing = false;
    state.resumeHandle = null;
    state.retries = 0;
    const hasHistory = state.transcript.some((m) => m.role !== 'system');
    await connectClient({ withContext: hasHistory });

    setStatus('live', 'متصل');
    setTutorState('سامعك');
    btn.textContent = 'إنهاء المكالمة';
    btn.classList.add('end');
    $('#micBtn').disabled = false;
    addTranscript('system', `بدأت المكالمة ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`, { append: false });

    if (state.pendingImage) state.client.sendImage(state.pendingImage);
    let kickoff;
    if (state.pendingKickoff) {
      kickoff = state.pendingKickoff;
      if (!kickoff.startsWith('(')) {
        addTranscript('user', kickoff, { append: false });
        closeTurn('user');
      }
    } else if (hasHistory) {
      kickoff =
        '(The call started again. Greet briefly in one sentence, remind the student in one sentence where we stopped, and ask whether to continue or start something new.)';
    } else {
      kickoff = kickoffMessage(state.settings, state.files, state.files.find((f) => f.id === state.focusFileId));
    }
    state.pendingKickoff = null;
    state.pendingImage = null;
    ask(kickoff);
  } catch (e) {
    console.error(e);
    state.inCall = false;
    await cleanupMedia();
    state.client?.close();
    state.client = null;
    if (e.code === 'NO_KEY') {
      failCall('محتاج مفتاح Gemini الأول. حطه في الإعدادات.');
      fillSettingsForm();
      $('#settingsDialog').showModal();
    } else if (e.code === 'MIC') {
      failCall('مقدرتش أفتح المايك. اسمح للمتصفح يستخدم المايك وجرّب تاني.');
    } else if (/api key|api_key|permission|unauthenticated/i.test(e.message || '')) {
      failCall('مفتاح Gemini مش شغال: ' + e.message + ' — راجع المفتاح في الإعدادات');
    } else if (/model|not found|not supported/i.test(e.message || '')) {
      failCall('الموديل مش متاح: ' + e.message + ' — جرّب موديل تاني من الإعدادات.');
    } else if (e.code === 1007) {
      failCall('الإعدادات اترفضت من Gemini: ' + e.message);
    } else if (e.code === 1008) {
      failCall('Gemini رفض الاتصال (المفتاح أو الموديل): ' + e.message);
    } else {
      failCall('مقدرتش أتصل: ' + (e.message || e));
    }
  } finally {
    btn.disabled = false;
  }
}

function failCall(msg) {
  setStatus('error', 'فيه مشكلة');
  setTutorState('مش متصل');
  toast(msg, 'error');
  addTranscript('system', msg, { append: false });
  resetCallUi();
}

async function reconnect(why) {
  if (state.reconnecting || !state.inCall) return;
  state.reconnecting = true;
  setStatus('connecting', 'بيرجع يتصل…');
  console.info('Reconnecting:', why);
  const old = state.client;
  state.client = null;
  old?.close();
  try {
    while (state.inCall) {
      state.retries++;
      try {
        if (state.resumeHandle && state.retries <= 2) {
          await connectClient({ handle: state.resumeHandle });
        } else {
          state.resumeHandle = null;
          await connectClient({ withContext: true });
          state.client.sendText('(We were disconnected for a moment and reconnected. Continue naturally from where we stopped, without greeting again.)');
        }
        state.retries = 0;
        setStatus('live', 'متصل');
        break;
      } catch (e) {
        console.warn('reconnect failed', e);
        if (state.retries >= 5) {
          await endCall();
          failCall('الاتصال اتقطع ومقدرتش أرجّعه. جرّب تبدأ المكالمة تاني.');
          break;
        }
        await new Promise((r) => setTimeout(r, 1000 * state.retries));
      }
    }
  } finally {
    state.reconnecting = false;
  }
}

async function endCall() {
  state.userClosing = true;
  clearTimeout(state.waitTimer);
  state.inCall = false;
  state.client?.close();
  state.client = null;
  flushBoard();
  await cleanupMedia();
  resetCallUi();
  setStatus('idle', 'غير متصل');
  setTutorState('جاهز');
  persistState();
}

async function cleanupMedia() {
  await state.mic?.stop();
  await state.speaker?.stop();
  state.mic = null;
  state.speaker = null;
  levels.mic = levels.out = 0;
}

function resetCallUi() {
  const btn = $('#callBtn');
  btn.textContent = 'ابدأ المكالمة';
  btn.classList.remove('end');
  $('#micBtn').disabled = true;
}

$('#callBtn').onclick = () => (state.inCall ? endCall() : startCall());

function toggleMute() {
  if (!state.inCall) return;
  state.muted = !state.muted;
  state.mic?.setMuted(state.muted);
  $('#micBtn').classList.toggle('muted', state.muted);
  $('#micBtn').innerHTML = icon(state.muted ? 'micoff' : 'mic');
  $('#micBtn').setAttribute('aria-label', state.muted ? 'افتح المايك' : 'كتم المايك');
  setTutorState(state.muted ? 'المايك مقفول' : 'سامعك');
}
$('#micBtn').onclick = toggleMute;
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea, select')) return;
  if (e.key === 'm' || e.key === 'M' || e.key === 'ة') toggleMute();
});

// ---------------- tool calls (board synced with speech) ----------------
function newFlushSignal() {
  state.flushSignal = new Promise((r) => (state.flushResolve = r));
}
newFlushSignal();

function flushBoard() {
  state.flushResolve?.();
  newFlushSignal();
}

function handleToolCalls(calls) {
  for (const fc of calls) {
    state.guard.boardCall(fc.name);
    activity(toolLabel(fc));
    if (fc.name === 'search_material') {
      // the model is waiting: answer right away
      runTool(fc, toolCtx).then((r) => respond(fc, r));
      continue;
    }
    // Show board items when the speech reaches them, not seconds early.
    const delayMs = Math.min(state.speaker?.backlogSeconds() || 0, 8) * 1000;
    const due = performance.now() + delayMs;
    const signal = state.flushSignal;
    state.toolChain = state.toolChain
      .then(async () => {
        const wait = due - performance.now();
        if (wait > 30) await Promise.race([new Promise((r) => setTimeout(r, wait)), signal]);
        const r = await runTool(fc, toolCtx);
        if (r.image && state.client?.ready) state.client.sendImage(r.image);
        respond(fc, r);
      })
      .catch((e) => console.error(e));
  }
}

function respond(fc, r) {
  const fr = { id: fc.id, name: fc.name, response: r.response };
  if (r.scheduling && !state.settings.thinking) fr.scheduling = r.scheduling;
  state.client?.sendToolResponse([fr]);
}

const toolCtx = {
  board,
  search: (q) => state.index.search(q, 5),
};

// ---------------- voice line ----------------
const levels = { mic: 0, out: 0 };
const voice = new VoiceLine($('#voice'));
let shown = 0;
function animate() {
  if (state.demo) levels.out = state.demo.level;
  const speaking = levels.out > 0.02 || (!state.inCall && !levels.mic);
  const target = speaking ? levels.out * 1.8 : state.muted ? 0 : levels.mic * 2.6;
  shown += (Math.min(1, target) - shown) * 0.3;
  if (shown < 0.004) shown = 0;
  voice.draw(shown, speaking ? '#123F35' : '#D68A00');
  levels.out *= 0.9;
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// ---------------- recorded lesson ----------------
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const english = !navigator.languages.some((l) => l.toLowerCase().startsWith('ar'));

function demoCaption(e) {
  const c = $('#caption');
  clearTimeout(captionTimer);
  c.className = 'caption' + (e.type === 'student' ? ' student' : '');
  c.innerHTML = `<span dir="${detectDir(e.text)}">${esc(e.text)}</span>${english ? `<span class="en" lang="en">${esc(e.en)}</span>` : ''}`;
  c.hidden = false;
}

async function startDemo() {
  if (state.demo || state.inCall) return;
  $('#demoBtn').disabled = true;
  await persistState();
  const demo = new DemoLesson({
    board,
    onEvent: (e) => {
      if (e.type === 'board') activity(toolLabel(e));
      if (e.type === 'say' || e.type === 'student') {
        demoCaption(e);
        addTranscript(e.type === 'say' ? 'tutor' : 'user', e.type === 'say' ? e.text + ' ' : e.text);
        closeTurn(e.type === 'say' ? 'user' : 'tutor');
      }
    },
    onTick: (t, total) => {
      $('#demoFill').style.width = `${Math.min(100, (t / total) * 100)}%`;
      $('#demoTime').textContent = `${clock(t)} / ${clock(total)}`;
    },
    onEnd: () => {
      setTutorState('الدرس خلص');
      setPauseIcon(true);
    },
  });
  try {
    await demo.load();
    clearTimeout(saveTimer);
    state.demo = demo;
    document.body.classList.add('demo');
    document.body.classList.remove('side-open');
    $('#demoBar').hidden = false;
    board.reset();
    $('#transcript').innerHTML = '';
    state.transcript = [];
    renderGlossary();
    document.querySelector('[data-tab=transcript]').click();
    $('#boardEmpty').hidden = true;
    setStatus('live', 'درس متسجل');
    setTutorState('بيشرح');
    setPauseIcon(false);
    await demo.start();
  } catch (e) {
    console.error(e);
    toast('الدرس المتسجل ما اشتغلش. جرّب تاني.', 'error');
    await stopDemo();
  } finally {
    $('#demoBtn').disabled = false;
  }
}

function setPauseIcon(paused) {
  $('#demoPause').innerHTML = icon(paused ? 'play' : 'pause');
  $('#demoPause').setAttribute('aria-label', paused ? 'تشغيل' : 'إيقاف مؤقت');
}

async function stopDemo() {
  const demo = state.demo;
  if (!demo) return;
  demo.stop();
  await demo.busy;
  document.body.classList.remove('demo');
  $('#demoBar').hidden = true;
  $('#caption').hidden = true;
  activity('');
  document.querySelector('[data-tab=sources]').click();
  setStatus('idle', 'غير متصل');
  setTutorState('جاهز');
  // state.demo stays set until the student's own board is back, so nothing is saved over it.
  await openCourse(state.courseId);
  clearTimeout(saveTimer);
  state.demo = null;
}

$('#demoBtn').onclick = startDemo;
$('#demoExit').onclick = stopDemo;
$('#demoPause').onclick = async () => {
  const demo = state.demo;
  if (!demo) return;
  if (demo.audio.ended) {
    await stopDemo();
    return startDemo();
  }
  demo.toggle();
  setPauseIcon(demo.audio.paused);
};

$('#sideBtn').onclick = () => {
  const open = document.body.classList.toggle('side-open');
  $('#sideBtn').setAttribute('aria-expanded', open);
};

// ---------------- export ----------------
async function exportNotes() {
  const course = state.courses.find((c) => c.id === state.courseId)?.name || 'notes';
  let css = '';
  try {
    css = await (await fetch('css/style.css')).text();
  } catch {}
  const pages = board.pages
    .map((p, i) => `<section class="wb-page"><div class="page-no">صفحة ${i + 1}</div>${p.innerHTML}</section>`)
    .join('');
  const glossary = board.terms
    .map((t) => `<li><b dir="ltr">${esc(t.term_en)}</b>: <span dir="auto">${esc(t.meaning_ar || '')}</span></li>`)
    .join('');
  const transcript = state.transcript
    .filter((m) => m.role !== 'system')
    .map((m) => `<p class="msg ${m.role}" dir="auto"><b>${m.role === 'user' ? esc(state.settings.studentName || 'أنا') : esc(state.settings.tutorName)}:</b> ${esc(m.text)}</p>`)
    .join('');
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(course)} ، ملخص</title>
<link href="https://fonts.googleapis.com/css2?family=Aref+Ruqaa:wght@400;700&family=IBM+Plex+Sans+Arabic:wght@400;600&family=Kalam:wght@400;700&family=JetBrains+Mono&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
<style>${css}
html,body{height:auto}body{display:block;overflow:auto;padding:30px}
.wb-page{margin:0 auto 24px;padding:28px 34px;border-radius:6px;background:#123F35;color:#F4F1E6;print-color-adjust:exact;-webkit-print-color-adjust:exact}.wb-id{display:none}.page-no{flex:0 0 100%;color:#B9CCC1;font-size:.8rem}
.wb-enter{opacity:1!important;transform:none!important}.wb-enter>*{animation:none!important}.wb-step-reveal{opacity:1!important;animation:none!important}
.notes-box{max-width:980px;margin:30px auto}</style></head><body>
<h1>${esc(course)} ، ملخص الجلسة</h1><p class="muted">${new Date().toLocaleString('ar-EG')}</p>
${pages}
${glossary ? `<div class="notes-box"><h2>المصطلحات</h2><ul>${glossary}</ul></div>` : ''}
${transcript ? `<div class="notes-box"><h2>المحادثة</h2>${transcript}</div>` : ''}
</body></html>`;
  const blob = new Blob([html], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${course} - ملخص ${new Date().toISOString().slice(0, 10)}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- boot ----------------
async function boot() {
  renderChips();
  try {
    const r = await fetch('api/status', { cache: 'no-store' });
    if (r.ok) state.serverKey = !!(await r.json()).hasKey;
  } catch {}
  await loadCourses();
  if (!hasKey()) {
    setStatus('idle', 'محتاج مفتاح');
  }
  window.addEventListener('beforeunload', () => persistState());
}

boot();

// exposed for debugging in the console
window.tutor = {
  state,
  board,
  runTool: (name, args) => runTool({ name, args }, toolCtx),
  buildSetup,
  /** Dev helper: feed fake server messages through the real handlers; returns what the client sent. */
  async simulate(messages) {
    const c = makeClient();
    const sent = [];
    c.send = (o) => (sent.push(o), true);
    c.ready = true;
    state.client = c;
    for (const m of messages) {
      if (m.wait) await new Promise((r) => setTimeout(r, m.wait));
      else c.handle(m);
    }
    return sent;
  },
};
