// Minimal IndexedDB wrapper. Stores: courses, files, state (board/transcript per course).
const DB_NAME = 'ai-tutor';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('courses')) db.createObjectStore('courses', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) {
        const s = db.createObjectStore('files', { keyPath: 'id' });
        s.createIndex('courseId', 'courseId');
      }
      if (!db.objectStoreNames.contains('state')) db.createObjectStore('state', { keyPath: 'courseId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => (result = r));
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const db = {
  async listCourses() {
    return tx('courses', 'readonly', (s) => reqP(s.getAll()));
  },
  async putCourse(c) {
    return tx('courses', 'readwrite', (s) => reqP(s.put(c)));
  },
  async deleteCourse(id) {
    const files = await this.listFiles(id);
    for (const f of files) await this.deleteFile(f.id);
    await tx('state', 'readwrite', (s) => reqP(s.delete(id)));
    return tx('courses', 'readwrite', (s) => reqP(s.delete(id)));
  },
  async listFiles(courseId) {
    return tx('files', 'readonly', (s) => reqP(s.index('courseId').getAll(courseId)));
  },
  async getFile(id) {
    return tx('files', 'readonly', (s) => reqP(s.get(id)));
  },
  async putFile(f) {
    return tx('files', 'readwrite', (s) => reqP(s.put(f)));
  },
  async deleteFile(id) {
    return tx('files', 'readwrite', (s) => reqP(s.delete(id)));
  },
  async getState(courseId) {
    return tx('state', 'readonly', (s) => reqP(s.get(courseId)));
  },
  async putState(state) {
    return tx('state', 'readwrite', (s) => reqP(s.put(state)));
  },
};

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
