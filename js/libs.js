// Lazy loaders for third-party libraries (CDN, pinned versions).
const CDN = 'https://cdn.jsdelivr.net/npm/';
const cache = {};

function loadScript(src, globalName) {
  if (cache[src]) return cache[src];
  cache[src] = new Promise((resolve, reject) => {
    if (globalName && window[globalName]) return resolve(window[globalName]);
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(globalName ? window[globalName] : true);
    s.onerror = () => {
      delete cache[src];
      reject(new Error('Failed to load ' + src));
    };
    document.head.appendChild(s);
  });
  return cache[src];
}

function loadCss(href) {
  if (cache[href]) return cache[href];
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  document.head.appendChild(l);
  cache[href] = Promise.resolve();
  return cache[href];
}

export async function pdfjs() {
  if (!cache.pdfjs) {
    cache.pdfjs = import(CDN + 'pdfjs-dist@4.10.38/build/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = CDN + 'pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
      return m;
    });
  }
  return cache.pdfjs;
}

export const mammoth = () => loadScript(CDN + 'mammoth@1.8.0/mammoth.browser.min.js', 'mammoth');
export const JSZip = () => loadScript(CDN + 'jszip@3.10.1/dist/jszip.min.js', 'JSZip');
export const marked = () => loadScript(CDN + 'marked@15.0.6/marked.min.js', 'marked');
export const DOMPurify = () => loadScript(CDN + 'dompurify@3.2.3/dist/purify.min.js', 'DOMPurify');

export async function katex() {
  loadCss(CDN + 'katex@0.16.11/dist/katex.min.css');
  return loadScript(CDN + 'katex@0.16.11/dist/katex.min.js', 'katex');
}

export async function hljs() {
  loadCss(CDN + '@highlightjs/cdn-assets@11.10.0/styles/github.min.css');
  return loadScript(CDN + '@highlightjs/cdn-assets@11.10.0/highlight.min.js', 'hljs');
}

export async function mermaid() {
  if (!cache.mermaid) {
    cache.mermaid = import(CDN + 'mermaid@11/dist/mermaid.esm.min.mjs').then((m) => {
      const mm = m.default;
      mm.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'neutral',
        look: 'handDrawn',
        fontFamily: 'Kalam, "IBM Plex Sans Arabic", sans-serif',
        flowchart: { htmlLabels: true, curve: 'basis' },
      });
      return mm;
    });
  }
  return cache.mermaid;
}

export const KATEX_CSS = CDN + 'katex@0.16.11/dist/katex.min.css';
export const HLJS_CSS = CDN + '@highlightjs/cdn-assets@11.10.0/styles/github.min.css';
