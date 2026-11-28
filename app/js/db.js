// Recipes are stored on the phone in IndexedDB. Nothing is sent anywhere.

const DB_NAME = 'receptsamlaren';
const STORE = 'recipes';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(store)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

const req2promise = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export async function allRecipes() {
  const db = await open();
  const list = await req2promise(db.transaction(STORE).objectStore(STORE).getAll());
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getRecipe(id) {
  const db = await open();
  return req2promise(db.transaction(STORE).objectStore(STORE).get(id));
}

export function saveRecipe(recipe) {
  return tx('readwrite', (s) => { s.put(recipe); return recipe; });
}

export function deleteRecipe(id) {
  return tx('readwrite', (s) => { s.delete(id); });
}

/** Asks the browser not to clear the data when the phone runs low on space. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* not supported: fine */ }
}
