// Sharing: a designed recipe card (image), plain text, and a link that opens the recipe as a web page.

import { isListHeading, SOURCE_LABELS } from './parser.js';

export const APP_NAME = 'Receptsamlaren';

export function metaParts(r) {
  const parts = [];
  if (r.category && r.category !== 'Övrigt') parts.push(r.category);
  if (r.servings) parts.push(/^\d+([-–]\d+)?$/.test(r.servings) ? `${r.servings} portioner` : r.servings);
  if (r.time) parts.push(r.time);
  return parts;
}

export function sourceLine(r) {
  const where = r.sourceType && r.sourceType !== 'other' ? 'Instagram' : '';
  if (r.creator && where) return `Recept från ${r.creator} på ${where}`;
  if (r.creator) return `Recept från ${r.creator}`;
  if (where) return `Recept från ${where}`;
  return '';
}

// ---------------------------------------------------------------------------
// Text

export function recipeToText(r) {
  const out = [r.title || 'Recept'];
  const meta = metaParts(r);
  if (meta.length) out.push(meta.join(' · '));
  if (r.ingredients && r.ingredients.length) {
    out.push('', 'INGREDIENSER');
    r.ingredients.forEach((line, i) => {
      if (isListHeading(line)) { if (i > 0) out.push(''); out.push(line); } else out.push(`• ${line}`);
    });
  }
  if (r.steps && r.steps.length) {
    out.push('', 'GÖR SÅ HÄR');
    let n = 0;
    r.steps.forEach((line, i) => {
      if (isListHeading(line)) { if (i > 0) out.push(''); out.push(line); } else out.push(`${++n}. ${line}`);
    });
  }
  const src = sourceLine(r);
  if (src || r.sourceUrl) out.push('');
  if (src) out.push(src);
  if (r.sourceUrl) out.push(r.sourceUrl);
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Link: the recipe itself travels in the link, compressed, so no server is needed.

const KEYS = { title: 't', category: 'c', servings: 's', time: 'm', ingredients: 'i', steps: 'p', tags: 'g', sourceUrl: 'u', sourceType: 'y', creator: 'r' };

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function encodeRecipe(r) {
  const compact = {};
  for (const [k, short] of Object.entries(KEYS)) {
    const v = r[k];
    if (v && (!Array.isArray(v) || v.length)) compact[short] = v;
  }
  const json = new TextEncoder().encode(JSON.stringify(compact));
  if (typeof CompressionStream === 'function') {
    try { return `1${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`; } catch { /* fall through */ }
  }
  return `0${toBase64Url(json)}`;
}

export async function decodeRecipe(payload) {
  const kind = payload.charAt(0);
  let bytes = fromBase64Url(payload.slice(1));
  if (kind === '1') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  else if (kind !== '0') throw new Error('Okänt länkformat');
  const compact = JSON.parse(new TextDecoder().decode(bytes));
  const r = {};
  for (const [k, short] of Object.entries(KEYS)) if (compact[short] !== undefined) r[k] = compact[short];
  r.ingredients = Array.isArray(r.ingredients) ? r.ingredients.map(String) : [];
  r.steps = Array.isArray(r.steps) ? r.steps.map(String) : [];
  r.tags = Array.isArray(r.tags) ? r.tags.map(String) : [];
  for (const k of ['title', 'category', 'servings', 'time', 'sourceUrl', 'sourceType', 'creator']) r[k] = r[k] ? String(r[k]) : '';
  if (r.sourceUrl && !/^https?:\/\//i.test(r.sourceUrl)) r.sourceUrl = '';
  if (!SOURCE_LABELS[r.sourceType]) r.sourceType = r.sourceUrl ? 'other' : '';
  return r;
}

export function shareLinkFor(payload, base) {
  return `${base.split('#')[0]}#/delat/${payload}`;
}

export function payloadFromLink(text) {
  const m = String(text || '').match(/#\/delat\/([01][A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// Card image

const CARD = {
  width: 1080,
  pad: 84,
  bg: '#FBF8F2',
  band: '#F2ECE1',
  ink: '#1F2622',
  muted: '#6F7570',
  accent: '#2F5D46',
  warm: '#C0603A',
  line: '#E3DBCD',
  serif: '"Fraunces", Georgia, "Times New Roman", serif',
  sans: '"Inter", -apple-system, "Helvetica Neue", Arial, sans-serif',
};

function wrap(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) {
      if (!line && ctx.measureText(word).width > maxWidth) {
        // A single very long word (a URL, say): break it by characters.
        let part = '';
        for (const ch of word) {
          if (ctx.measureText(part + ch).width > maxWidth) { lines.push(part); part = ch; } else part += ch;
        }
        line = part;
      } else line = test;
    } else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

function setSpacing(ctx, px) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
}

function drawCover(ctx, img, x, y, w, h) {
  const ir = img.naturalWidth / img.naturalHeight;
  const r = w / h;
  let sw = img.naturalWidth; let sh = img.naturalHeight; let sx = 0; let sy = 0;
  if (ir > r) { sw = sh * r; sx = (img.naturalWidth - sw) / 2; } else { sh = sw / r; sy = (img.naturalHeight - sh) * 0.4; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/** Lays out (and, with draw=true, paints) the card. Returns its height. */
function layoutCard(ctx, r, img, s, draw) {
  const W = CARD.width;
  const P = CARD.pad;
  const inner = W - 2 * P;
  const px = (n) => Math.round(n * s);
  let y = 0;

  if (draw) { ctx.fillStyle = CARD.bg; ctx.fillRect(0, 0, W, ctx.canvas.height); }

  if (img) {
    const h = px(720);
    if (draw) drawCover(ctx, img, 0, 0, W, h);
    y = h + px(76);
  } else {
    if (draw) { ctx.fillStyle = CARD.accent; ctx.fillRect(0, 0, W, px(18)); }
    y = px(120);
  }

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const meta = metaParts(r);
  if (meta.length) {
    ctx.font = `600 ${px(25)}px ${CARD.sans}`;
    setSpacing(ctx, px(3));
    y += px(25);
    if (draw) { ctx.fillStyle = CARD.accent; ctx.fillText(meta.join('  ·  ').toLocaleUpperCase('sv'), P, y); }
    setSpacing(ctx, 0);
    y += px(34);
  }

  ctx.font = `600 ${px(82)}px ${CARD.serif}`;
  const titleLines = wrap(ctx, r.title || 'Recept', inner);
  for (const line of titleLines) {
    y += px(86);
    if (draw) { ctx.fillStyle = CARD.ink; ctx.fillText(line, P, y); }
  }

  const src = sourceLine(r);
  if (src) {
    ctx.font = `400 ${px(30)}px ${CARD.sans}`;
    y += px(58);
    if (draw) { ctx.fillStyle = CARD.muted; ctx.fillText(src, P, y); }
  }

  const section = (label) => {
    y += px(70);
    if (draw) { ctx.fillStyle = CARD.line; ctx.fillRect(P, y, inner, Math.max(2, px(2))); }
    y += px(66);
    ctx.font = `700 ${px(24)}px ${CARD.sans}`;
    setSpacing(ctx, px(3.5));
    if (draw) { ctx.fillStyle = CARD.accent; ctx.fillText(label, P, y); }
    setSpacing(ctx, 0);
    y += px(22);
  };

  const body = px(34);
  const lh = px(48);

  // Ingredients: one or two columns
  const ingredients = r.ingredients || [];
  if (ingredients.length) {
    section('INGREDIENSER');
    const twoCols = ingredients.length >= 8;
    const gap = px(48);
    const colW = twoCols ? (inner - gap) / 2 : inner;
    const bulletX = px(28);
    // Measure every item first so the columns can be balanced.
    const items = ingredients.map((line) => {
      const heading = isListHeading(line);
      ctx.font = heading ? `600 ${px(30)}px ${CARD.sans}` : `400 ${body}px ${CARD.sans}`;
      const lines = wrap(ctx, line, colW - (heading ? 0 : bulletX));
      return { heading, lines, h: lines.length * lh + (heading ? px(14) : 0) + px(6) };
    });
    const total = items.reduce((a, b) => a + b.h, 0);
    let split = items.length;
    if (twoCols) {
      let acc = 0;
      for (let i = 0; i < items.length; i++) {
        if (acc + items[i].h / 2 > total / 2) { split = i; break; }
        acc += items[i].h;
      }
      // Never leave a heading at the bottom of the first column.
      while (split > 0 && items[split - 1].heading) split--;
    }
    const startY = y;
    let colBottom = y;
    [items.slice(0, split), items.slice(split)].forEach((col, ci) => {
      let cy = startY;
      const x0 = P + ci * (colW + gap);
      col.forEach((it, idx) => {
        if (it.heading) {
          cy += idx === 0 ? 0 : px(14);
          ctx.font = `600 ${px(30)}px ${CARD.sans}`;
          it.lines.forEach((l) => { cy += lh; if (draw) { ctx.fillStyle = CARD.ink; ctx.fillText(l, x0, cy); } });
        } else {
          ctx.font = `400 ${body}px ${CARD.sans}`;
          it.lines.forEach((l, li) => {
            cy += lh;
            if (draw) {
              if (li === 0) { ctx.fillStyle = CARD.warm; ctx.beginPath(); ctx.arc(x0 + px(7), cy - px(11), px(5.5), 0, Math.PI * 2); ctx.fill(); }
              ctx.fillStyle = CARD.ink; ctx.fillText(l, x0 + bulletX, cy);
            }
          });
        }
        cy += px(6);
      });
      colBottom = Math.max(colBottom, cy);
    });
    y = colBottom;
  }

  const steps = r.steps || [];
  if (steps.length) {
    section('GÖR SÅ HÄR');
    const numW = px(70);
    let n = 0;
    steps.forEach((line, i) => {
      if (isListHeading(line)) {
        ctx.font = `600 ${px(30)}px ${CARD.sans}`;
        y += i === 0 ? 0 : px(18);
        wrap(ctx, line, inner).forEach((l) => { y += lh; if (draw) { ctx.fillStyle = CARD.ink; ctx.fillText(l, P, y); } });
        y += px(6);
        return;
      }
      n += 1;
      ctx.font = `400 ${body}px ${CARD.sans}`;
      const lines = wrap(ctx, line, inner - numW);
      y += i === 0 ? 0 : px(20);
      lines.forEach((l, li) => {
        y += lh;
        if (draw) {
          if (li === 0) {
            ctx.font = `600 ${px(40)}px ${CARD.serif}`;
            ctx.fillStyle = CARD.accent;
            ctx.fillText(String(n), P, y + px(2));
            ctx.font = `400 ${body}px ${CARD.sans}`;
          }
          ctx.fillStyle = CARD.ink;
          ctx.fillText(l, P + numW, y);
        }
      });
    });
  }

  // Footer band
  y += px(90);
  const footH = px(112);
  if (draw) {
    ctx.fillStyle = CARD.band;
    ctx.fillRect(0, y, W, footH);
    const mid = y + footH / 2 + px(9);
    ctx.font = `400 ${px(26)}px ${CARD.sans}`;
    ctx.fillStyle = CARD.muted;
    const left = r.sourceType && r.sourceType !== 'other' ? `Instagram${r.creator ? ` · ${r.creator}` : ''}` : (r.creator || '');
    if (left) ctx.fillText(left, P, mid);
    ctx.textAlign = 'right';
    ctx.font = `600 ${px(30)}px ${CARD.serif}`;
    ctx.fillStyle = CARD.accent;
    ctx.fillText(APP_NAME, W - P, mid);
    ctx.textAlign = 'left';
  }
  y += footH;
  return Math.ceil(y);
}

async function fontsReady() {
  if (!document.fonts || !document.fonts.load) return;
  await Promise.all([
    document.fonts.load('600 80px "Fraunces"'),
    document.fonts.load('400 34px "Inter"'),
    document.fonts.load('600 30px "Inter"'),
    document.fonts.load('700 24px "Inter"'),
  ]).catch(() => {});
}

/** Draws the card and returns a JPEG blob. `img` is an HTMLImageElement or null. */
export async function renderCard(r, img) {
  await fontsReady();
  const scratch = document.createElement('canvas').getContext('2d');
  scratch.canvas.width = CARD.width; scratch.canvas.height = 10;
  // Shrink type for very long recipes so the card stays readable as one image.
  let s = 1;
  let h = layoutCard(scratch, r, img, s, false);
  for (const next of [0.88, 0.78, 0.7]) {
    if (h <= 4400) break;
    s = next; h = layoutCard(scratch, r, img, s, false);
  }
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width;
  canvas.height = Math.min(h, 14000);
  const ctx = canvas.getContext('2d');
  layoutCard(ctx, r, img, s, true);
  const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Kortet kunde inte skapas'))), 'image/jpeg', 0.92));
  canvas.width = 0; canvas.height = 0;
  return blob;
}

export function fileName(r, ext) {
  const base = (r.title || 'recept').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'recept';
  return `${base}.${ext}`;
}
