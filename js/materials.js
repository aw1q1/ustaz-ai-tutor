// Course material: text extraction (PDF, PPTX, DOCX, TXT/MD), chunking, and BM25 search.
import * as libs from './libs.js';

const CHUNK_CHARS = 1400;

export function fileKind(name) {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'pptx') return 'pptx';
  if (ext === 'docx') return 'docx';
  if (['txt', 'md', 'markdown', 'csv', 'json', 'sql', 'py', 'js', 'java', 'cpp', 'c', 'cs', 'html'].includes(ext))
    return 'text';
  return null;
}

function clean(t) {
  return t
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Returns { kind, pages: [{n, text}], blob? } */
export async function extract(file, onProgress) {
  const kind = fileKind(file.name);
  if (!kind) throw new Error('نوع الملف ده مش مدعوم: ' + file.name);
  const buf = await file.arrayBuffer();

  if (kind === 'pdf') {
    const pdfjs = await libs.pdfjs();
    const doc = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let text = '';
      for (const it of tc.items) {
        text += it.str;
        text += it.hasEOL ? '\n' : ' ';
      }
      pages.push({ n: i, text: clean(text) });
      onProgress?.(i / doc.numPages);
    }
    await doc.destroy();
    return { kind, pages, blob: new Blob([buf], { type: 'application/pdf' }) };
  }

  if (kind === 'pptx') {
    const JSZip = await libs.JSZip();
    const zip = await JSZip.loadAsync(buf);
    const slideFiles = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
      .sort((a, b) => Number(a.match(/(\d+)\.xml/)[1]) - Number(b.match(/(\d+)\.xml/)[1]));
    const pages = [];
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i]).async('string');
      const num = Number(slideFiles[i].match(/(\d+)\.xml/)[1]);
      let text = xmlText(xml);
      const notesPath = `ppt/notesSlides/notesSlide${num}.xml`;
      if (zip.file(notesPath)) {
        const notes = xmlText(await zip.file(notesPath).async('string'));
        if (notes && notes.replace(/\d+/g, '').trim()) text += '\n[Speaker notes] ' + notes;
      }
      pages.push({ n: i + 1, text: clean(text) });
      onProgress?.((i + 1) / slideFiles.length);
    }
    return { kind, pages };
  }

  if (kind === 'docx') {
    const mammoth = await libs.mammoth();
    const res = await mammoth.extractRawText({ arrayBuffer: buf });
    return { kind, pages: paginate(clean(res.value)) };
  }

  const text = new TextDecoder().decode(buf);
  return { kind, pages: paginate(clean(text)) };
}

function xmlText(xml) {
  // Each <a:p> is a paragraph; <a:t> holds runs of text.
  const paras = xml.split(/<\/a:p>/);
  const out = [];
  for (const p of paras) {
    const runs = [...p.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1]));
    if (runs.length) out.push(runs.join(''));
  }
  return out.join('\n');
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function paginate(text, size = 3000) {
  const pages = [];
  const paras = text.split(/\n\n+/);
  let cur = '';
  for (const p of paras) {
    if (cur && (cur + '\n\n' + p).length > size) {
      pages.push(cur);
      cur = p;
    } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) pages.push(cur);
  return pages.map((t, i) => ({ n: i + 1, text: t }));
}

export function pageLabel(kind) {
  return kind === 'pptx' ? 'slide' : kind === 'pdf' ? 'page' : 'part';
}

// ---------- Search (BM25) ----------

const AR_DIACRITICS = /[\u0617-\u061A\u064B-\u0652\u0640]/g;

export function normalize(s) {
  return s
    .toLowerCase()
    .replace(AR_DIACRITICS, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

const STOP = new Set(
  'the a an of to in and or is are was were be for on with as by at this that it its from into than then which what how why when who can will not no yes do does did ال في من على الى إلى عن مع ده دي هو هي ان أن يعني'.split(
    ' ',
  ),
);

function tokens(s) {
  return normalize(s)
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export class SearchIndex {
  constructor() {
    this.docs = [];
    this.df = new Map();
    this.avgLen = 0;
  }

  build(files) {
    this.docs = [];
    this.df = new Map();
    for (const f of files) {
      const label = pageLabel(f.kind);
      for (const p of f.pages) {
        if (!p.text) continue;
        const pieces = splitText(p.text, CHUNK_CHARS);
        pieces.forEach((text, i) => {
          const tf = new Map();
          const toks = tokens(text + ' ' + f.name);
          for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
          for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
          this.docs.push({ file: f.name, fileId: f.id, page: p.n, label, part: i, text, tf, len: toks.length });
        });
      }
    }
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / (this.docs.length || 1);
  }

  search(query, k = 5) {
    const q = [...new Set(tokens(query))];
    if (!q.length || !this.docs.length) return [];
    const N = this.docs.length;
    const k1 = 1.4;
    const b = 0.75;
    const scored = [];
    for (const d of this.docs) {
      let s = 0;
      for (const t of q) {
        let f = d.tf.get(t) || 0;
        if (!f) {
          // light prefix match helps with plurals (class/classes)
          for (const [term, c] of d.tf) {
            if (term.length > 3 && (term.startsWith(t) || t.startsWith(term))) {
              f += c * 0.5;
            }
          }
          if (!f) continue;
        }
        const df = this.df.get(t) || 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / this.avgLen)));
      }
      if (s > 0) scored.push({ d, s });
    }
    scored.sort((a, b2) => b2.s - a.s);
    return scored.slice(0, k).map(({ d, s }) => ({
      file: d.file,
      [d.label]: d.page,
      score: Number(s.toFixed(2)),
      text: d.text,
    }));
  }
}

function splitText(text, size) {
  if (text.length <= size) return [text];
  const out = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const cut = text.lastIndexOf('\n', end);
      if (cut > i + size * 0.5) end = cut;
    }
    out.push(text.slice(i, end).trim());
    i = end;
  }
  return out.filter(Boolean);
}

// ---------- PDF page rendering ----------

export async function renderPdfPage(blob, pageNum, scale = 1.6) {
  const pdfjs = await libs.pdfjs();
  const buf = await blob.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  const n = Math.min(Math.max(1, pageNum), doc.numPages);
  const page = await doc.getPage(n);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  await doc.destroy();
  return canvas;
}

/** JPEG base64 (no prefix) of a canvas, downscaled to maxW. */
export function canvasToJpegB64(canvas, maxW = 1024, quality = 0.8) {
  let c = canvas;
  if (canvas.width > maxW) {
    c = document.createElement('canvas');
    c.width = maxW;
    c.height = Math.round((canvas.height * maxW) / canvas.width);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  }
  return c.toDataURL('image/jpeg', quality).split(',')[1];
}
