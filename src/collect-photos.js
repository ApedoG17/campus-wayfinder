// Door photos for /collect.html (D37), kept in this phone's IndexedDB by door id until sent.

const DB = 'cw-collect';
const STORE = 'photos';
const MAX_SIDE = 1280;
const QUALITY = 0.7;

function run(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(STORE, mode);
      const got = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(got?.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

export const putPhoto = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const getPhoto = (id) => run('readonly', (s) => s.get(id));
export const photoIds = () => run('readonly', (s) => s.getAllKeys());
export const dropPhotos = (ids) => run('readwrite', (s) => { for (const id of ids) s.delete(id); });

// A camera picture -> a small JPEG. Redrawing it also drops the location and phone details
// that cameras hide in the file.
export async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => { canvas.toBlob(r, 'image/jpeg', QUALITY); });
    if (!blob) throw new Error('no picture');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
