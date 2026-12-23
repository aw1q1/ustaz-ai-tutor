// The board: the tutor writes, draws and highlights here through function calls.
import * as libs from './libs.js';
import { chalkify, drawStrokes } from './chalk.js';
import { fixRows, sameTitle } from './guards.js';

const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g;
const LTR_RE = /[A-Za-z\u00C0-\u024F]/g;

/**
 * Direction by weight, not by first letter: "LEFT JOIN مع شرط إن order_id يكون NULL"
 * is an Arabic sentence that happens to open with an English term.
 */
export function detectDir(text = '') {
  const s = String(text);
  const rtl = (s.match(RTL_RE) || []).length;
  const ltr = (s.match(LTR_RE) || []).length;
  if (!rtl && !ltr) return 'auto';
  return rtl >= (rtl + ltr) * 0.25 ? 'rtl' : 'ltr';
}

function esc(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const STYLES = ['normal', 'key', 'note', 'warning', 'example'];
const COLORS = ['blue', 'red', 'green', 'purple', 'orange', 'black'];

export class Whiteboard {
  constructor(root, { onQuizAnswer, getPageImage, onChange } = {}) {
    this.root = root;
    this.onQuizAnswer = onQuizAnswer;
    this.getPageImage = getPageImage;
    this.onChange = onChange;
    this.pages = [];
    this.current = -1;
    this.counter = 0;
    this.terms = [];
    this.newPage();
    // warm up the common renderers
    libs.marked().catch(() => {});
    libs.DOMPurify().catch(() => {});
  }

  // ---------- pages ----------

  newPage() {
    const el = document.createElement('div');
    el.className = 'wb-page';
    this.root.appendChild(el);
    this.pages.push(el);
    this.show(this.pages.length - 1);
    return el;
  }

  show(i) {
    if (i < 0 || i >= this.pages.length) return;
    this.pages.forEach((p, k) => (p.hidden = k !== i));
    this.current = i;
    this.root.dispatchEvent(new CustomEvent('pagechange', { detail: { index: i, total: this.pages.length } }));
  }

  get page() {
    return this.pages[this.pages.length - 1];
  }

  isEmpty() {
    return !this.page.children.length;
  }

  clear() {
    if (this.isEmpty()) return { ok: true };
    this.newPage();
    this.changed();
    return { ok: true, note: 'Old board saved as a previous page.' };
  }

  changed() {
    this.onChange?.();
  }

  // ---------- items ----------

  add(el, { scroll = true } = {}) {
    // Jump to the live page if the student was browsing an older one.
    if (this.current !== this.pages.length - 1) this.show(this.pages.length - 1);
    const id = `b${++this.counter}`;
    el.dataset.id = id;
    el.classList.add('wb-item', 'wb-enter');
    const tag = document.createElement('span');
    tag.className = 'wb-id';
    tag.textContent = id;
    el.appendChild(tag);
    this.page.appendChild(el);
    requestAnimationFrame(() => el.classList.add('wb-in'));
    if (scroll) setTimeout(() => this.reveal(el), 60);
    this.changed();
    return id;
  }

  /** Scrolls only the board, and keeps the new item clear of the caption. */
  reveal(el) {
    const view = this.root;
    const box = el.getBoundingClientRect();
    const frame = view.getBoundingClientRect();
    const room = 110;
    if (box.bottom > frame.bottom - room || box.top < frame.top) {
      const top = view.scrollTop + box.top - frame.top - Math.max(20, (frame.height - room - box.height) / 2);
      view.scrollTo({ top, behavior: 'smooth' });
    }
  }

  async md(text) {
    const [marked, purify] = await Promise.all([libs.marked(), libs.DOMPurify()]);
    const html = marked.parse(String(text || ''), { breaks: true, gfm: true });
    // No images or inline styles: board text comes from a model that read the student's files.
    return purify.sanitize(html, { FORBID_TAGS: ['img', 'style', 'form', 'input', 'video', 'audio'], FORBID_ATTR: ['style'] });
  }

  async decorateMd(container) {
    container.querySelectorAll('p, li, td, th, h1, h2, h3, h4, blockquote').forEach((n) => {
      n.setAttribute('dir', detectDir(n.textContent));
    });
    // render inline $...$ math if present
    if (/\$[^$]+\$/.test(container.textContent)) {
      try {
        const katex = await libs.katex();
        container.querySelectorAll('p, li, td').forEach((n) => {
          if (!/\$[^$]+\$/.test(n.textContent)) return;
          n.innerHTML = n.innerHTML.replace(/\$([^$<>]+)\$/g, (_, tex) => {
            try {
              return katex.renderToString(tex, { throwOnError: false });
            } catch {
              return tex;
            }
          });
        });
      } catch {}
    }
  }

  title({ text, subtitle }) {
    const last = this.page.lastElementChild;
    if (last?.classList.contains('wb-title') && sameTitle(last.querySelector('h2')?.textContent, text)) {
      if (subtitle && !last.querySelector('.wb-sub')) {
        last.querySelector('h2').insertAdjacentHTML('afterend', `<div class="wb-sub" dir="${detectDir(subtitle)}">${esc(subtitle)}</div>`);
        this.changed();
      }
      return { ok: true, item_id: last.dataset.id };
    }
    const el = document.createElement('div');
    el.className = 'wb-title';
    el.innerHTML = `<h2 dir="${detectDir(text)}">${esc(text)}</h2>${
      subtitle ? `<div class="wb-sub" dir="${detectDir(subtitle)}">${esc(subtitle)}</div>` : ''
    }`;
    return { ok: true, item_id: this.add(el) };
  }

  async text({ text, style = 'normal', color }) {
    const el = document.createElement('div');
    el.className = `wb-text wb-style-${STYLES.includes(style) ? style : 'normal'}` + (COLORS.includes(color) ? ` ink-${color}` : '');
    el.innerHTML = await this.md(text);
    el.setAttribute('dir', detectDir(text));
    await this.decorateMd(el);
    return { ok: true, item_id: this.add(el) };
  }

  term({ term_en, meaning_ar, example }) {
    const el = document.createElement('div');
    el.className = 'wb-term wb-small';
    el.innerHTML = `
      <div class="wb-term-en" dir="ltr">${esc(term_en)}</div>
      <div class="wb-term-ar" dir="${detectDir(meaning_ar)}">${esc(meaning_ar || '')}</div>
      ${example ? `<div class="wb-term-ex" dir="${detectDir(example)}">${esc(example)}</div>` : ''}`;
    const id = this.add(el);
    if (!this.terms.find((t) => t.term_en.toLowerCase() === String(term_en).toLowerCase())) {
      this.terms.push({ term_en, meaning_ar, example, id });
      this.root.dispatchEvent(new CustomEvent('term', { detail: { term_en, meaning_ar, example } }));
    }
    return { ok: true, item_id: id };
  }

  async steps({ title, steps = [] }) {
    const el = document.createElement('div');
    el.className = 'wb-steps';
    el.innerHTML = title ? `<h3 dir="${detectDir(title)}">${esc(title)}</h3>` : '';
    const ol = document.createElement('ol');
    for (const s of steps) {
      const li = document.createElement('li');
      li.innerHTML = (await this.md(s)).replace(/^<p>|<\/p>\s*$/g, '');
      li.setAttribute('dir', detectDir(s));
      ol.appendChild(li);
    }
    el.appendChild(ol);
    const id = this.add(el);
    // reveal steps one by one, like writing them
    [...ol.children].forEach((li, i) => {
      li.style.animationDelay = `${0.35 + i * 0.9}s`;
      li.classList.add('wb-step-reveal');
    });
    return { ok: true, item_id: id };
  }

  async table({ title, headers = [], rows = [] }) {
    const el = document.createElement('div');
    rows = fixRows(rows, headers.length);
    el.className = 'wb-table' + (headers.length <= 3 ? ' wb-small' : '');
    // Column order follows the language of the headers.
    el.setAttribute('dir', detectDir(headers.join(' ')) === 'rtl' ? 'rtl' : 'ltr');
    const cell = async (c) => (await this.md(String(c ?? ''))).replace(/^<p>|<\/p>\s*$/g, '');
    let html = title ? `<h3 dir="${detectDir(title)}">${esc(title)}</h3>` : '';
    html += '<div class="wb-table-wrap"><table><thead><tr>';
    for (const h of headers) html += `<th dir="${detectDir(h)}">${await cell(h)}</th>`;
    html += '</tr></thead><tbody>';
    for (const r of rows) {
      html += '<tr>';
      for (const c of r) html += `<td dir="${detectDir(c)}">${await cell(c)}</td>`;
      html += '</tr>';
    }
    html += '</tbody></table></div>';
    el.innerHTML = html;
    return { ok: true, item_id: this.add(el) };
  }

  async diagram({ mermaid_code, title }) {
    const el = document.createElement('div');
    el.className = 'wb-diagram';
    if (title) el.innerHTML = `<h3 dir="${detectDir(title)}">${esc(title)}</h3>`;
    const box = document.createElement('div');
    box.className = 'wb-diagram-box';
    el.appendChild(box);
    const code = String(mermaid_code || '')
      .replace(/^```(?:mermaid)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim();
    try {
      const mermaid = await libs.mermaid();
      const { svg } = await mermaid.render(`mmd-${Date.now()}-${this.counter}`, code);
      box.innerHTML = svg;
    } catch (e) {
      // mermaid leaves a temporary error node behind; remove it and let the tutor retry
      document.querySelectorAll('[id^="dmmd-"], [id^="mmd-"]').forEach((n) => {
        if (!n.closest('.wb-diagram')) n.remove();
      });
      return {
        ok: false,
        error:
          'Diagram not drawn, Mermaid syntax error: ' +
          String(e?.message || e).slice(0, 300) +
          '. Fix the syntax (simpler labels, quote labels with spaces/symbols) and call draw_diagram again.',
      };
    }
    const id = this.add(el);
    drawStrokes(box.querySelector('svg'));
    return { ok: true, item_id: id };
  }

  async code({ language = '', code = '', caption }) {
    const el = document.createElement('div');
    el.className = 'wb-code';
    let html;
    try {
      const hljs = await libs.hljs();
      html =
        language && hljs.getLanguage(language)
          ? hljs.highlight(code, { language }).value
          : hljs.highlightAuto(code).value;
    } catch {
      html = esc(code);
    }
    el.innerHTML = `${language ? `<div class="wb-code-lang">${esc(language)}</div>` : ''}<pre dir="ltr"><code class="hljs">${html}</code></pre>${
      caption ? `<div class="wb-caption" dir="${detectDir(caption)}">${esc(caption)}</div>` : ''
    }`;
    return { ok: true, item_id: this.add(el) };
  }

  async equation({ latex, caption }) {
    const el = document.createElement('div');
    el.className = 'wb-eq';
    try {
      const katex = await libs.katex();
      el.innerHTML = katex.renderToString(String(latex || ''), { displayMode: true, throwOnError: false });
    } catch {
      el.innerHTML = `<pre dir="ltr">${esc(latex)}</pre>`;
    }
    if (caption) el.insertAdjacentHTML('beforeend', `<div class="wb-caption" dir="${detectDir(caption)}">${esc(caption)}</div>`);
    return { ok: true, item_id: this.add(el) };
  }

  async sketch({ svg, caption }) {
    const purify = await libs.DOMPurify();
    const clean = purify.sanitize(String(svg || ''), { USE_PROFILES: { svg: true, svgFilters: true } });
    if (!/<svg[\s>]/i.test(clean)) return { ok: false, error: 'svg must be a complete <svg> element' };
    const el = document.createElement('div');
    el.className = 'wb-sketch';
    el.innerHTML = clean;
    const svgEl = el.querySelector('svg');
    if (svgEl && !svgEl.getAttribute('viewBox')) {
      const w = parseFloat(svgEl.getAttribute('width')) || 600;
      const h = parseFloat(svgEl.getAttribute('height')) || 300;
      svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    svgEl?.removeAttribute('width');
    svgEl?.removeAttribute('height');
    if (svgEl) chalkify(svgEl);
    if (caption) el.insertAdjacentHTML('beforeend', `<div class="wb-caption" dir="${detectDir(caption)}">${esc(caption)}</div>`);
    const id = this.add(el);
    if (svgEl) drawStrokes(svgEl);
    return { ok: true, item_id: id };
  }

  async sourcePage({ file_name, page }) {
    if (!this.getPageImage) return { ok: false, error: 'not available' };
    const res = await this.getPageImage(file_name, page);
    if (!res) return { ok: false, error: `Could not find "${file_name}" page ${page}. Use the exact file name.` };
    const el = document.createElement('div');
    el.className = 'wb-source';
    if (res.dataUrl) {
      el.innerHTML = `<img alt="" src="${res.dataUrl}"><div class="wb-caption" dir="ltr">${esc(res.file)} · ${esc(
        res.label,
      )} ${res.page}</div>`;
    } else {
      el.innerHTML = `<div class="wb-source-text" dir="${detectDir(res.text)}">${esc(res.text).replace(/\n/g, '<br>')}</div>
        <div class="wb-caption" dir="ltr">${esc(res.file)} · ${esc(res.label)} ${res.page}</div>`;
    }
    return { ok: true, item_id: this.add(el), shown: `${res.file} ${res.label} ${res.page}`, image: res.jpeg };
  }

  highlight({ item_id, note }) {
    const el = this.root.querySelector(`[data-id="${CSS.escape(String(item_id))}"]`);
    if (!el) return { ok: false, error: `No board item ${item_id}` };
    const page = el.closest('.wb-page');
    const idx = this.pages.indexOf(page);
    if (idx >= 0 && idx !== this.current) this.show(idx);
    el.classList.remove('wb-hl');
    void el.offsetWidth;
    el.classList.add('wb-hl');
    if (note) {
      const n = document.createElement('div');
      n.className = 'wb-note';
      n.setAttribute('dir', detectDir(note));
      n.textContent = note;
      el.appendChild(n);
    }
    this.reveal(el);
    this.changed();
    return { ok: true };
  }

  quiz({ question, options = [], correct_index, explanation }) {
    const el = document.createElement('div');
    el.className = 'wb-quiz';
    el.innerHTML = `<div class="wb-quiz-q" dir="${detectDir(question)}">${esc(question)}</div>`;
    const list = document.createElement('div');
    list.className = 'wb-quiz-opts';
    const letters = 'ABCDEFG';
    options.slice(0, letters.length).forEach((opt, i) => {
      const b = document.createElement('button');
      b.className = 'wb-quiz-opt';
      b.setAttribute('dir', detectDir(question));
      b.innerHTML = `<b>${letters[i]}</b><span dir="${detectDir(opt)}">${esc(opt)}</span>`;
      b.onclick = () => {
        if (el.dataset.answered) return;
        el.dataset.answered = '1';
        const right = i === Number(correct_index);
        b.classList.add(right ? 'right' : 'wrong');
        list.children[Number(correct_index)]?.classList.add('right');
        if (explanation) {
          el.insertAdjacentHTML('beforeend', `<div class="wb-quiz-exp" dir="${detectDir(explanation)}">${esc(explanation)}</div>`);
        }
        this.changed();
        this.reveal(el);
        this.onQuizAnswer?.({ question, chosen: opt, correct: right, correctAnswer: options[Number(correct_index)] });
      };
      list.appendChild(b);
    });
    el.appendChild(list);
    this.lastQuiz = list.children[Number(correct_index)];
    return { ok: true, item_id: this.add(el), note: 'Wait for the student to click an answer; you will be told the result.' };
  }

  /** The recorded lesson presses the right answer itself. */
  answerLastQuiz() {
    this.lastQuiz?.click();
  }

  // ---------- persistence / context ----------

  serialize() {
    return {
      pages: this.pages.map((p) => p.innerHTML),
      counter: this.counter,
      terms: this.terms,
    };
  }

  restore(state) {
    if (!state || !state.pages) return;
    this.root.innerHTML = '';
    this.pages = [];
    for (const html of state.pages) {
      const el = this.newPage();
      el.innerHTML = html;
      el.querySelectorAll('.wb-enter').forEach((n) => n.classList.add('wb-in'));
      el.querySelectorAll('.wb-quiz').forEach((q) => {
        // quizzes from older sessions are view-only
        q.dataset.answered = q.dataset.answered || '1';
      });
    }
    if (!this.pages.length) this.newPage();
    this.counter = state.counter || 0;
    this.terms = state.terms || [];
    this.show(this.pages.length - 1);
  }

  reset() {
    this.root.innerHTML = '';
    this.pages = [];
    this.counter = 0;
    this.terms = [];
    this.newPage();
    this.changed();
  }

  /** Plain-text summary of the live page, for reconnect context. */
  summary(maxChars = 1500) {
    const items = [...this.page.querySelectorAll('.wb-item')].map((el) => {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.wb-id, svg, .katex-mathml').forEach((n) => n.remove());
      return `[${el.dataset.id}] ${clone.textContent.replace(/\s+/g, ' ').trim()}`;
    });
    let s = items.join('\n');
    if (s.length > maxChars) s = '…' + s.slice(-maxChars);
    return s;
  }
}
