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
  return loadScript(CDN + '@highlightjs/cdn-assets@11.10.0/highlight.min.js', 'hljs');
}

export async function mermaid() {
  if (!cache.mermaid) {
    cache.mermaid = import(CDN + 'mermaid@11.4.1/dist/mermaid.esm.min.mjs').then((m) => {
      const mm = m.default;
      mm.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        look: 'handDrawn',
        fontFamily: 'Kalam, "Aref Ruqaa", cursive',
        themeVariables: {
          darkMode: true,
          fontSize: '18px',
          background: '#123F35',
          mainBkg: '#174A3F',
          primaryColor: '#174A3F',
          primaryTextColor: '#F4F1E6',
          primaryBorderColor: '#F7D560',
          secondaryColor: '#1B5548',
          tertiaryColor: '#174A3F',
          lineColor: '#F4F1E6',
          textColor: '#F4F1E6',
          classText: '#F4F1E6',
          edgeLabelBackground: '#123F35',
          noteBkgColor: '#F7D560',
          noteTextColor: '#17231F',
        },
        flowchart: { htmlLabels: true, curve: 'basis' },
      });
      return mm;
    });
  }
  return cache.mermaid;
}
