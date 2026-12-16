// Getting a timetable picture or PDF ready for POST /api/exams-read (#38).
// Pictures: JPEG, max 2000 px on the long side, quality 0.85, so small print stays readable
// (compressPhoto's 1024 px is for place photos and too small for this).
// PDFs: sent as they are while they fit the 4 MB request limit; a bigger one gets
// "send a screenshot instead". Nothing is kept: the file only goes to /api/exams-read.

export const MAX_EDGE = 2000;
export const JPEG_QUALITY = 0.85;
// The server takes up to 4 MB of request body; base64 makes a file 4/3 bigger.
export const MAX_BASE64 = 4 * 1024 * 1024 - 1024;

export class UploadError extends Error {}

const TOO_BIG_PDF = 'This PDF is too big to send. Take a screenshot of your exam schedule and upload that instead.';
const NOT_READABLE = 'That file isn’t a picture or PDF we can read. Upload a screenshot (JPEG or PNG) or a PDF.';

// Scale (w, h) so the long side is at most `max`; never scales up.
export function fitSize(w, h, max = MAX_EDGE) {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const base64Of = (dataUrl) => dataUrl.slice(dataUrl.indexOf(',') + 1);

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new UploadError(NOT_READABLE));
    r.readAsDataURL(file);
  });
}

function timetablePicture(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        // Modern browsers apply EXIF orientation when drawing an <img>.
        const { width, height } = fitSize(img.naturalWidth, img.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; // a transparent PNG screenshot would turn black as a JPEG
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const data = base64Of(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
        canvas.width = canvas.height = 0; // free memory on low-end phones
        URL.revokeObjectURL(url);
        if (data.length > MAX_BASE64) reject(new UploadError('This picture is too big to send. Crop it to your exam schedule and try again.'));
        else resolve({ file: data, type: 'image/jpeg' });
      } catch {
        URL.revokeObjectURL(url);
        reject(new UploadError(NOT_READABLE));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new UploadError(NOT_READABLE));
    };
    img.src = url;
  });
}

// A File from the picker -> { file: base64, type } for /api/exams-read. Rejects with an UploadError
// whose message can be shown to the student.
export async function prepareTimetable(file) {
  if (!file) throw new UploadError(NOT_READABLE);
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (isPdf) {
    if (Math.ceil(file.size / 3) * 4 > MAX_BASE64) throw new UploadError(TOO_BIG_PDF);
    const data = base64Of(await readAsDataUrl(file));
    if (data.length > MAX_BASE64) throw new UploadError(TOO_BIG_PDF);
    return { file: data, type: 'application/pdf' };
  }
  if (file.type && !file.type.startsWith('image/')) throw new UploadError(NOT_READABLE);
  return timetablePicture(file);
}
