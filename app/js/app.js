import { CATEGORIES, SOURCE_LABELS, parseRecipeText, parseSourceUrl, isListHeading, linesToList, tagsFromText } from './parser.js';
import { allRecipes, getRecipe, saveRecipe, deleteRecipe, newId, requestPersistence } from './db.js';
import { prepareImage, blobToImage, blobToDataUrl, dataUrlToBlob } from './images.js';
import { recipeToText, encodeRecipe, decodeRecipe, shareLinkFor, payloadFromLink, renderCard, fileName, metaParts, sourceLine } from './share.js';
import { icon } from './icons.js';

const $app = document.getElementById('app');
const $sheets = document.getElementById('sheets');
const $toast = document.getElementById('toast');

const state = { recipes: [], loaded: false, query: '', filter: 'alla', listScroll: 0, view: '' };
let cleanup = [];

// ---------------------------------------------------------------------------
// Small helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
const norm = (s) => String(s || '').toLocaleLowerCase('sv').normalize('NFC');
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const PLACEHOLDER = {
  Frukost: '#EFDDB6', Lunch: '#E4D9C3', Middag: '#E3CDBB', Förrätt: '#E6D6CF', Soppa: '#E7DABB', Sallad: '#D3E2CC',
  Tillbehör: '#DCD9C3', Bakning: '#EAD3BD', Efterrätt: '#EFD0D2', Snacks: '#E9DFC0', Dryck: '#CFE0E4', Övrigt: '#DEDAD2',
};
const placeholderColor = (r) => PLACEHOLDER[r.category] || PLACEHOLDER.Övrigt;
const initial = (r) => (r.title || '?').trim().charAt(0).toLocaleUpperCase('sv');

let toastTimer;
function toast(msg, ms = 2600) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), ms);
}

// Object URLs for stored images, reused while the recipe is unchanged.
const urlCache = new Map();
function blobUrl(r, kind) {
  const blob = r[kind];
  if (!blob) return '';
  const key = `${r.id}:${kind}`;
  const hit = urlCache.get(key);
  if (hit && hit.stamp === r.updatedAt) return hit.url;
  if (hit) URL.revokeObjectURL(hit.url);
  const url = URL.createObjectURL(blob);
  urlCache.set(key, { url, stamp: r.updatedAt });
  return url;
}
function forgetUrls(id) {
  for (const kind of ['thumb', 'image']) {
    const hit = urlCache.get(`${id}:${kind}`);
    if (hit) { URL.revokeObjectURL(hit.url); urlCache.delete(`${id}:${kind}`); }
  }
}

async function ensureLoaded() {
  if (!state.loaded) {
    state.recipes = await allRecipes();
    state.loaded = true;
  }
}

function upsertLocal(r) {
  const i = state.recipes.findIndex((x) => x.id === r.id);
  if (i >= 0) state.recipes[i] = r; else state.recipes.unshift(r);
}

function sanitize(input) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const list = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);
  const r = {
    id: str(input.id) || newId(),
    title: str(input.title) || 'Recept utan namn',
    category: CATEGORIES.includes(input.category) ? input.category : 'Övrigt',
    servings: str(input.servings),
    time: str(input.time),
    ingredients: list(input.ingredients),
    steps: list(input.steps),
    tags: list(input.tags),
    notes: str(input.notes),
    sourceUrl: safeUrl(str(input.sourceUrl)),
    sourceType: SOURCE_LABELS[input.sourceType] ? input.sourceType : '',
    creator: str(input.creator),
    originalText: str(input.originalText),
    favorite: input.favorite === true,
    createdAt: Number(input.createdAt) || Date.now(),
    updatedAt: Number(input.updatedAt) || Date.now(),
  };
  if (r.creator && !r.creator.startsWith('@') && /^[\w.]+$/.test(r.creator)) r.creator = `@${r.creator}`;
  if (r.sourceUrl && !r.sourceType) r.sourceType = (parseSourceUrl(r.sourceUrl) || {}).type || 'other';
  return r;
}

// ---------------------------------------------------------------------------
// Bottom sheets

function openSheet(html, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip" aria-hidden="true"></div><button class="icon-btn small sheet-x" data-close aria-label="Stäng">${icon.close}</button>${html}</div>`;
  $sheets.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  document.documentElement.classList.add('sheet-open');
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.classList.remove('open');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { wrap.remove(); if (!$sheets.children.length) document.documentElement.classList.remove('sheet-open'); }, 260);
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  cleanup.push(close);
  return { el: wrap.querySelector('.sheet'), close };
}

function actionSheet(title, actions) {
  return new Promise((resolve) => {
    let picked = null;
    const s = openSheet(`
      ${title ? `<h2 class="sheet-title">${esc(title)}</h2>` : ''}
      <div class="action-list">
        ${actions.map((a, i) => `<button class="action ${a.danger ? 'danger' : ''}" data-i="${i}">${a.icon || ''}<span>${esc(a.label)}</span></button>`).join('')}
      </div>
      <button class="btn block ghost" data-close>Avbryt</button>`, { onClose: () => resolve(picked) });
    s.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      picked = actions[Number(b.dataset.i)].value;
      s.close();
    });
  });
}

// ---------------------------------------------------------------------------
// Router

function route() {
  if (state.view === 'list') state.listScroll = window.scrollY;
  cleanup.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  cleanup = [];
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [page, arg] = parts;
  if (!page) return viewList();
  if (page === 'recept' && arg) return viewDetail(decodeURIComponent(arg));
  if (page === 'nytt') return viewEditor(null);
  if (page === 'redigera' && arg) return viewEditor(decodeURIComponent(arg));
  if (page === 'delat' && arg) return viewShared(arg);
  if (page === 'hjalp') return viewHelp();
  location.replace('#/');
  return undefined;
}

function show(view, html) {
  state.view = view;
  $app.innerHTML = html;
  $app.dataset.view = view;
}

// ---------------------------------------------------------------------------
// List

function filtered() {
  const words = norm(state.query).split(/\s+/).filter(Boolean);
  return state.recipes.filter((r) => {
    if (state.filter === 'favoriter' && !r.favorite) return false;
    if (state.filter !== 'alla' && state.filter !== 'favoriter' && (r.category || 'Övrigt') !== state.filter) return false;
    if (!words.length) return true;
    const hay = norm([r.title, r.category, r.creator, SOURCE_LABELS[r.sourceType], ...(r.tags || []), ...(r.ingredients || [])].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

function cardHtml(r) {
  const thumb = blobUrl(r, 'thumb');
  const meta = [r.category && r.category !== 'Övrigt' ? r.category : '', r.time].filter(Boolean).join(' · ');
  return `<a class="card" href="#/recept/${encodeURIComponent(r.id)}">
    <div class="card-img" style="--ph:${placeholderColor(r)}">
      ${thumb ? `<img src="${thumb}" alt="" loading="lazy" decoding="async">` : `<span class="ph-letter">${esc(initial(r))}</span>`}
      ${r.sourceType ? `<span class="badge">${esc(SOURCE_LABELS[r.sourceType])}</span>` : ''}
      ${r.favorite ? `<span class="fav-dot" aria-label="Favorit">${icon.starFill}</span>` : ''}
    </div>
    <div class="card-body">
      <h3>${esc(r.title)}</h3>
      ${meta ? `<p>${esc(meta)}</p>` : ''}
    </div>
  </a>`;
}

function chipsHtml() {
  const counts = new Map();
  for (const r of state.recipes) counts.set(r.category || 'Övrigt', (counts.get(r.category || 'Övrigt') || 0) + 1);
  const favs = state.recipes.filter((r) => r.favorite).length;
  const chips = [['alla', 'Alla', state.recipes.length]];
  if (favs) chips.push(['favoriter', 'Favoriter', favs]);
  for (const c of CATEGORIES) if (counts.has(c)) chips.push([c, c, counts.get(c)]);
  if (!chips.some(([v]) => v === state.filter)) state.filter = 'alla';
  return chips.map(([v, label, n]) => `<button class="chip ${state.filter === v ? 'on' : ''}" data-filter="${esc(v)}" aria-pressed="${state.filter === v}">${v === 'favoriter' ? icon.starFill : ''}${esc(label)}<span>${n}</span></button>`).join('');
}

function installHint() {
  if (isStandalone() || !isIOS() || store.get('hideInstall')) return '';
  return `<div class="install">
    <div><strong>Lägg appen på hemskärmen</strong>
    <p>Tryck på ${icon.share} i Safari och välj <b>Lägg till på hemskärmen</b>. Gör det innan du sparar recept, eftersom appen och Safari sparar var för sig.</p></div>
    <button class="icon-btn small" data-act="hide-install" aria-label="Dölj">${icon.close}</button>
  </div>`;
}

async function viewList() {
  await ensureLoaded();
  const n = state.recipes.length;
  show('list', `
    <header class="list-head safe-top">
      <div class="title-row">
        <h1 class="big-title">Recept</h1>
        <div class="head-actions">
          <button class="icon-btn" data-act="menu" aria-label="Meny">${icon.more}</button>
          <a class="add-btn" href="#/nytt">${icon.plus}<span>Lägg till</span></a>
        </div>
      </div>
      ${installHint()}
    </header>
    ${n ? `<div class="filters">
      <label class="search">${icon.search}<input id="q" type="search" placeholder="Sök recept, ingrediens eller tagg" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search"></label>
      <div class="chips" id="chips">${chipsHtml()}</div>
    </div>
    <main class="grid" id="grid"></main>` : `
    <main class="empty">
      <div class="empty-art" aria-hidden="true">${icon.text}</div>
      <h2>Samla dina recept här</h2>
      <p>Hittar du ett recept i en reel, ett inlägg eller en händelse på Instagram? Kopiera länken och texten, och klistra in dem här. Appen sorterar ut ingredienser och steg åt dig.</p>
      <a class="btn primary" href="#/nytt">${icon.plus} Lägg till ditt första recept</a>
      <a class="btn ghost" href="#/hjalp">${icon.help} Så fungerar det</a>
    </main>`}
  `);

  const grid = document.getElementById('grid');
  const renderGrid = () => {
    if (!grid) return;
    const list = filtered();
    grid.innerHTML = list.length ? list.map(cardHtml).join('') : `<p class="no-hits">Inga recept matchar${state.query ? ` ”${esc(state.query)}”` : ''}.</p>`;
  };
  renderGrid();
  window.scrollTo(0, state.listScroll || 0);

  const q = document.getElementById('q');
  if (q) q.addEventListener('input', () => { state.query = q.value; renderGrid(); });

  $app.onclick = async (e) => {
    const chip = e.target.closest('[data-filter]');
    if (chip) {
      state.filter = chip.dataset.filter;
      document.getElementById('chips').innerHTML = chipsHtml();
      renderGrid();
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'hide-install') { store.set('hideInstall', '1'); act.closest('.install').remove(); }
    if (act.dataset.act === 'menu') openMenu();
  };
}

async function openMenu() {
  const n = state.recipes.length;
  const pick = await actionSheet('', [
    { label: 'Så fungerar det', value: 'help', icon: icon.help },
    { label: `Säkerhetskopiera ${n} recept`, value: 'export', icon: icon.download },
    { label: 'Återställ från säkerhetskopia', value: 'import', icon: icon.upload },
  ]);
  if (pick === 'help') location.hash = '#/hjalp';
  if (pick === 'export') exportAll();
  if (pick === 'import') importBackup();
}

// ---------------------------------------------------------------------------
// Recipe page

function listHtml(lines, ordered) {
  let n = 0;
  return lines.map((line) => {
    if (isListHeading(line)) return `<li class="sub">${esc(line.replace(/:$/, ''))}</li>`;
    n += 1;
    return `<li class="item" data-check>${ordered ? `<span class="num">${n}</span>` : '<span class="tick" aria-hidden="true"></span>'}<span class="txt">${esc(line)}</span></li>`;
  }).join('');
}

function recipeBody(r, { shared = false } = {}) {
  const meta = metaParts(r);
  const src = sourceLine(r);
  const url = safeUrl(r.sourceUrl);
  const kind = SOURCE_LABELS[r.sourceType];
  return `
    ${meta.length ? `<p class="eyebrow">${esc(meta.join(' · '))}</p>` : ''}
    <h1 class="recipe-title">${esc(r.title)}</h1>
    ${src || url ? `<p class="source">${src ? esc(src) : ''}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">${kind && r.sourceType !== 'other' ? 'Öppna på Instagram' : 'Öppna länken'} ${icon.external}</a>` : ''}</p>` : ''}
    ${r.tags && r.tags.length ? `<p class="tags">${r.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
    ${r.ingredients.length ? `<section class="block"><h2>Ingredienser</h2><ul class="ingredients">${listHtml(r.ingredients, false)}</ul></section>` : ''}
    ${r.steps.length ? `<section class="block"><h2>Gör så här</h2><ol class="steps">${listHtml(r.steps, true)}</ol></section>` : ''}
    ${!shared && r.notes ? `<section class="block notes"><h2>Mina anteckningar</h2><p>${esc(r.notes).replace(/\n/g, '<br>')}</p></section>` : ''}
    ${!r.ingredients.length && !r.steps.length ? `<p class="muted-box">Inga ingredienser eller steg ännu. ${shared ? '' : 'Tryck på Redigera för att fylla i.'}</p>` : ''}`;
}

function wireChecks(root) {
  root.addEventListener('click', (e) => {
    const li = e.target.closest('[data-check]');
    if (li && !e.target.closest('a')) li.classList.toggle('done');
  });
}

async function viewDetail(id) {
  await ensureLoaded();
  const r = state.recipes.find((x) => x.id === id) || await getRecipe(id);
  if (!r) { toast('Receptet finns inte längre'); location.replace('#/'); return; }
  const img = blobUrl(r, 'image');
  show('detail', `
    <header class="bar floating safe-top">
      <a class="icon-btn solid" href="#/" aria-label="Tillbaka">${icon.back}</a>
      <div class="bar-actions">
        <button class="icon-btn solid ${r.favorite ? 'fav-on' : ''}" data-act="fav" aria-label="Favorit" aria-pressed="${r.favorite}">${r.favorite ? icon.starFill : icon.star}</button>
        <button class="icon-btn solid" data-act="share" aria-label="Dela">${icon.share}</button>
        <button class="icon-btn solid" data-act="more" aria-label="Mer">${icon.more}</button>
      </div>
    </header>
    ${img ? `<div class="hero"><img src="${img}" alt=""></div>` : `<div class="hero none" style="--ph:${placeholderColor(r)}"><span class="ph-letter">${esc(initial(r))}</span></div>`}
    <article class="recipe">
      ${recipeBody(r)}
      <button class="btn primary block share-big" data-act="share">${icon.share} Dela receptet</button>
    </article>`);
  window.scrollTo(0, 0);
  wireChecks($app);

  $app.onclick = async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'fav') {
      r.favorite = !r.favorite;
      await saveRecipe(r);
      upsertLocal(r);
      act.classList.toggle('fav-on', r.favorite);
      act.setAttribute('aria-pressed', String(r.favorite));
      act.innerHTML = r.favorite ? icon.starFill : icon.star;
      toast(r.favorite ? 'Tillagd i favoriter' : 'Borttagen från favoriter', 1600);
    }
    if (act.dataset.act === 'share') openShare(r);
    if (act.dataset.act === 'more') {
      const pick = await actionSheet(r.title, [
        { label: 'Redigera', value: 'edit', icon: icon.edit },
        { label: 'Ta bort receptet', value: 'delete', icon: icon.trash, danger: true },
      ]);
      if (pick === 'edit') location.hash = `#/redigera/${encodeURIComponent(r.id)}`;
      if (pick === 'delete' && window.confirm(`Ta bort ”${r.title}”? Det går inte att ångra.`)) {
        await deleteRecipe(r.id);
        forgetUrls(r.id);
        state.recipes = state.recipes.filter((x) => x.id !== r.id);
        toast('Receptet är borttaget');
        location.replace('#/');
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Share sheet

async function shareOrFallback(data, fallback) {
  try {
    if (navigator.share && (!data.files || (navigator.canShare && navigator.canShare(data)))) {
      await navigator.share(data);
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }
  await fallback();
}

function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch { window.prompt('Kopiera:', text); }
}

function openShare(r) {
  let cardFile = null;
  let link = '';
  let previewUrl = '';
  const s = openSheet(`
    <h2 class="sheet-title">Dela receptet</h2>
    <div class="card-preview" id="preview"><div class="spinner" aria-label="Skapar bild"></div></div>
    <button class="btn primary block" data-share="image" disabled>${icon.image} Dela som bild</button>
    <div class="btn-row">
      <button class="btn" data-share="link" disabled>${icon.link} Dela länk</button>
      <button class="btn" data-share="text">${icon.text} Dela som text</button>
    </div>
    <p class="hint">Bilden passar i Meddelanden, WhatsApp och Instagram. Länken öppnar receptet som en snygg webbsida, och mottagaren kan spara det i sin egen Receptsamlaren. Dina anteckningar delas inte.</p>
  `, { onClose: () => { if (previewUrl) setTimeout(() => URL.revokeObjectURL(previewUrl), 500); } });

  const imgBtn = s.el.querySelector('[data-share="image"]');
  const linkBtn = s.el.querySelector('[data-share="link"]');

  // Prepare both up front, so the share sheet opens straight from the tap (iOS requires that).
  (async () => {
    try {
      const img = r.image ? await blobToImage(r.image) : null;
      const blob = await renderCard(r, img);
      cardFile = new File([blob], fileName(r, 'jpg'), { type: 'image/jpeg' });
      previewUrl = URL.createObjectURL(blob);
      const box = s.el.querySelector('#preview');
      if (box) box.innerHTML = `<img src="${previewUrl}" alt="Förhandsvisning av receptkortet">`;
      imgBtn.disabled = false;
    } catch (err) {
      console.error(err);
      const box = s.el.querySelector('#preview');
      if (box) box.innerHTML = '<p class="hint">Bilden kunde inte skapas. Dela som text eller länk i stället.</p>';
    }
  })();
  encodeRecipe(r).then((p) => { link = shareLinkFor(p, location.href); linkBtn.disabled = false; });

  s.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-share]');
    if (!b || b.disabled) return;
    const kind = b.dataset.share;
    if (kind === 'image' && cardFile) {
      await shareOrFallback({ files: [cardFile], title: r.title }, async () => download(cardFile));
    }
    if (kind === 'link' && link) {
      await shareOrFallback({ title: r.title, url: link }, () => copy(link, 'Länken är kopierad'));
    }
    if (kind === 'text') {
      const text = recipeToText(r);
      await shareOrFallback({ title: r.title, text }, () => copy(text, 'Texten är kopierad'));
    }
  });
}

// ---------------------------------------------------------------------------
// Editor

const TYPE_OPTIONS = [['reel', 'Reel'], ['post', 'Inlägg'], ['story', 'Händelse'], ['other', 'Annan länk']];

// Steps are shown numbered with a blank line between them, so long steps are easy to tell apart.
function stepsForEdit(steps) {
  let n = 0;
  return steps.map((l) => (isListHeading(l) ? l : `${++n}. ${l}`)).join('\n\n');
}

function stripListMarks(lines, numbered) {
  return lines.map((l) => (numbered ? l.replace(/^\s*(?:steg\s*)?\d{1,2}\s*[.):]\s+/i, '') : l).replace(/^[•·\-–*]\s+/, '').trim()).filter(Boolean);
}

async function viewEditor(id) {
  await ensureLoaded();
  const existing = id ? (state.recipes.find((x) => x.id === id) || await getRecipe(id)) : null;
  if (id && !existing) { location.replace('#/'); return; }
  const r = existing ? { ...existing } : sanitize({ title: ' ' });
  if (!existing) r.title = '';
  const draft = { image: r.image || null, thumb: r.thumb || null, imageUrl: existing ? blobUrl(existing, 'image') : '' };
  let dirty = false;
  let editedSinceParse = false;
  const backHref = existing ? `#/recept/${encodeURIComponent(existing.id)}` : '#/';

  show('editor', `
    <header class="bar sticky safe-top">
      <a class="text-btn" href="${backHref}" data-act="cancel">Avbryt</a>
      <h1 class="bar-title">${existing ? 'Redigera' : 'Nytt recept'}</h1>
      <button class="text-btn strong" data-act="save">Spara</button>
    </header>
    <form class="editor" novalidate>
      <section class="import ${existing ? 'compact' : ''}">
        ${existing ? '' : `<h2>Från Instagram</h2>
        <p>Kopiera länken (Dela → Kopiera länk) och texten från reelen, inlägget eller händelsen. Tryck sedan på Klistra in, en gång för länken och en gång för texten.</p>`}
        <button type="button" class="btn primary block" data-act="paste">${icon.paste} Klistra in</button>
        <details ${existing ? '' : 'open'}>
          <summary>${existing ? 'Originaltext' : 'Text från inlägget'}</summary>
          <textarea name="raw" rows="4" placeholder="Du kan också trycka och hålla här och välja Klistra in.">${esc(r.originalText)}</textarea>
          <button type="button" class="btn block" data-act="parse">${icon.sparkle} Fyll i receptet från texten</button>
        </details>
        <a class="help-link" href="#/hjalp">Hur kopierar jag texten från Instagram?</a>
      </section>

      <section class="fields">
        <div class="photo ${draft.imageUrl ? 'has' : ''}" id="photo">
          ${draft.imageUrl ? `<img src="${draft.imageUrl}" alt="">` : ''}
          <label class="photo-btn">${icon.image}<span>${draft.imageUrl ? 'Byt bild' : 'Lägg till bild eller skärmdump'}</span><input type="file" accept="image/*" name="photo" hidden></label>
          ${draft.imageUrl ? `<button type="button" class="photo-remove" data-act="remove-photo" aria-label="Ta bort bilden">${icon.close}</button>` : ''}
        </div>

        <label class="field"><span>Namn</span><input name="title" value="${esc(r.title)}" placeholder="Till exempel Krämig citronpasta" autocomplete="off" enterkeyhint="next"></label>
        <div class="field-row">
          <label class="field"><span>Kategori</span>
            <select name="category"><option value="">Välj</option>${CATEGORIES.map((c) => `<option ${r.category === c && (existing || c !== 'Övrigt') ? 'selected' : ''}>${c}</option>`).join('')}</select>
          </label>
          <label class="field"><span>Portioner</span><input name="servings" value="${esc(r.servings)}" inputmode="numeric" placeholder="4"></label>
          <label class="field"><span>Tid</span><input name="time" value="${esc(r.time)}" placeholder="30 min"></label>
        </div>
        <label class="field"><span>Ingredienser <em>en per rad. Skriv till exempel ”Sås:” för en underrubrik</em></span>
          <textarea name="ingredients" rows="6" placeholder="400 g pasta&#10;2 dl grädde&#10;1 citron">${esc(r.ingredients.join('\n'))}</textarea></label>
        <label class="field"><span>Gör så här <em>ett steg per rad</em></span>
          <textarea name="steps" rows="6" placeholder="1. Koka pastan.&#10;&#10;2. Värm grädden med citronskal.">${esc(stepsForEdit(r.steps))}</textarea></label>

        <fieldset class="field">
          <span>Källa</span>
          <div class="segmented" role="radiogroup">
            ${TYPE_OPTIONS.map(([v, label]) => `<label><input type="radio" name="sourceType" value="${v}" ${r.sourceType === v ? 'checked' : ''}><span>${label}</span></label>`).join('')}
          </div>
        </fieldset>
        <label class="field"><span>Länk</span><input name="sourceUrl" type="url" value="${esc(r.sourceUrl)}" placeholder="https://www.instagram.com/reel/…" autocomplete="off" inputmode="url"></label>
        <label class="field"><span>Konto</span><input name="creator" value="${esc(r.creator)}" placeholder="@konto" autocomplete="off" autocapitalize="off"></label>
        <label class="field"><span>Taggar <em>separera med komma</em></span><input name="tags" value="${esc((r.tags || []).join(', '))}" placeholder="vegetariskt, snabbt" autocomplete="off" autocapitalize="off"></label>
        <label class="field"><span>Mina anteckningar <em>delas inte</em></span><textarea name="notes" rows="3" placeholder="Till exempel: halva mängden socker räcker">${esc(r.notes)}</textarea></label>
      </section>
      ${existing ? `<button type="button" class="btn block danger-text" data-act="delete">${icon.trash} Ta bort receptet</button>` : ''}
    </form>`);
  window.scrollTo(0, 0);

  const form = $app.querySelector('form');
  const f = (name) => form.elements[name];
  const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, 640)}px`; };
  form.querySelectorAll('textarea').forEach((ta) => { grow(ta); ta.addEventListener('input', () => grow(ta)); });

  form.addEventListener('input', (e) => {
    dirty = true;
    if (e.target.name && e.target.name !== 'raw') editedSinceParse = true;
    if (e.target.name === 'sourceUrl') {
      const src = parseSourceUrl(e.target.value);
      if (src) {
        setType(src.type);
        if (src.creator && !f('creator').value) f('creator').value = src.creator;
      }
    }
  });
  // Return on the keyboard should not save a half-finished recipe.
  form.addEventListener('submit', (e) => { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); });

  const setType = (type) => { const el = form.querySelector(`input[name="sourceType"][value="${type}"]`); if (el) el.checked = true; };
  const setVal = (name, v) => { const el = f(name); el.value = v; if (el.tagName === 'TEXTAREA') grow(el); };

  function applySource(src) {
    if (!src) return;
    setVal('sourceUrl', src.url);
    setType(src.type);
    if (src.creator && !f('creator').value) setVal('creator', src.creator);
  }

  function applyParsed(p) {
    if (p.title) setVal('title', p.title);
    if (p.ingredients.length) setVal('ingredients', p.ingredients.join('\n'));
    if (p.steps.length) setVal('steps', stepsForEdit(p.steps));
    if (p.servings) setVal('servings', p.servings);
    if (p.time) setVal('time', p.time);
    if (p.category && !f('category').value) f('category').value = p.category;
    if (p.creator && !f('creator').value) setVal('creator', p.creator);
    if (p.sourceUrl && !f('sourceUrl').value) applySource({ url: p.sourceUrl, type: p.sourceType, creator: '' });
    if (p.notes.length && !f('notes').value) setVal('notes', p.notes.join('\n'));
    editedSinceParse = false;
    dirty = true;
    const parts = [];
    if (p.ingredients.length) parts.push(`${p.ingredients.filter((l) => !isListHeading(l)).length} ingredienser`);
    if (p.steps.length) parts.push(`${p.steps.filter((l) => !isListHeading(l)).length} steg`);
    toast(parts.length ? `Hittade ${parts.join(' och ')}. Kontrollera och spara.` : 'Fyllde i det som gick. Komplettera och spara.', 3400);
    const fields = form.querySelector('.fields');
    if (fields) fields.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function parseRaw() {
    const raw = f('raw').value.trim();
    if (!raw) { toast('Klistra in texten från inlägget först'); f('raw').focus(); return; }
    if (editedSinceParse && (f('ingredients').value.trim() || f('steps').value.trim())
      && !window.confirm('Fylla i receptet från texten? Det du har skrivit i fälten ersätts.')) return;
    applyParsed(parseRecipeText(raw));
  }

  async function importShared(payload) {
    try {
      const shared = await decodeRecipe(payload);
      applyParsed({ ...shared, notes: [] });
      if (shared.category) f('category').value = shared.category;
      if (shared.tags.length && !f('tags').value) setVal('tags', shared.tags.join(', '));
      if (shared.sourceUrl) applySource({ url: shared.sourceUrl, type: shared.sourceType, creator: shared.creator });
      toast('Det delade receptet är ifyllt. Tryck på Spara.');
    } catch { toast('Länken kunde inte läsas'); }
  }

  async function paste() {
    let text = '';
    try { text = (await navigator.clipboard.readText()) || ''; } catch { text = ''; }
    text = text.trim();
    if (!text) {
      const details = form.querySelector('details');
      if (details) details.open = true;
      f('raw').focus();
      toast('Tryck och håll i rutan och välj Klistra in', 3200);
      return;
    }
    const payload = payloadFromLink(text);
    if (payload) { await importShared(payload); return; }
    const src = parseSourceUrl(text);
    const withoutUrl = text.replace(/https?:\/\/\S+/gi, '').trim();
    if (src && withoutUrl.length < 3) {
      applySource(src);
      dirty = true;
      const what = { reel: 'Länken till reelen', post: 'Länken till inlägget', story: 'Länken till händelsen' }[src.type] || 'Länken';
      toast(`${what} är inlagd. Kopiera nu texten och tryck på Klistra in igen.`, 4200);
      return;
    }
    // Text: add to what is already there (long captions can be copied in parts), then fill in the recipe.
    const raw = f('raw');
    const current = raw.value.trim();
    if (!current.includes(text)) setVal('raw', current ? `${current}\n\n${text}` : text);
    const details = form.querySelector('details');
    if (details) details.open = true;
    if (src) applySource(src);
    parseRaw();
  }

  form.querySelector('input[name="photo"]').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const { image, thumb } = await prepareImage(file);
      draft.image = image; draft.thumb = thumb;
      if (draft.imageUrl && (!existing || draft.imageUrl !== blobUrl(existing, 'image'))) URL.revokeObjectURL(draft.imageUrl);
      draft.imageUrl = URL.createObjectURL(image);
      dirty = true;
      renderPhoto();
    } catch { toast('Bilden kunde inte läsas'); }
  });

  function renderPhoto() {
    const box = document.getElementById('photo');
    box.classList.toggle('has', !!draft.imageUrl);
    box.querySelector('img')?.remove();
    box.querySelector('.photo-remove')?.remove();
    if (draft.imageUrl) {
      box.insertAdjacentHTML('afterbegin', `<img src="${draft.imageUrl}" alt="">`);
      box.insertAdjacentHTML('beforeend', `<button type="button" class="photo-remove" data-act="remove-photo" aria-label="Ta bort bilden">${icon.close}</button>`);
    }
    box.querySelector('.photo-btn span').textContent = draft.imageUrl ? 'Byt bild' : 'Lägg till bild eller skärmdump';
  }

  async function save() {
    const title = f('title').value.trim();
    if (!title) { toast('Ge receptet ett namn'); f('title').focus(); return; }
    const now = Date.now();
    const rec = sanitize({
      ...(existing || {}),
      id: existing ? existing.id : newId(),
      title,
      category: f('category').value || 'Övrigt',
      servings: f('servings').value,
      time: f('time').value,
      ingredients: stripListMarks(linesToList(f('ingredients').value), false),
      steps: stripListMarks(linesToList(f('steps').value), true),
      tags: tagsFromText(f('tags').value),
      notes: f('notes').value,
      sourceUrl: f('sourceUrl').value.trim(),
      sourceType: (form.querySelector('input[name="sourceType"]:checked') || {}).value || '',
      creator: f('creator').value,
      originalText: f('raw').value,
      favorite: existing ? existing.favorite : false,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    });
    if (rec.sourceUrl && !rec.sourceType) rec.sourceType = (parseSourceUrl(rec.sourceUrl) || {}).type || 'other';
    rec.image = draft.image || null;
    rec.thumb = draft.thumb || null;
    try {
      await saveRecipe(rec);
    } catch (err) {
      console.error(err);
      toast('Kunde inte spara. Är telefonens lagring full?', 4000);
      return;
    }
    forgetUrls(rec.id);
    upsertLocal(rec);
    dirty = false;
    requestPersistence();
    toast('Sparat');
    location.replace(`#/recept/${encodeURIComponent(rec.id)}`);
  }

  $app.onclick = async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'save') { e.preventDefault(); save(); }
    if (a === 'paste') paste();
    if (a === 'parse') parseRaw();
    if (a === 'remove-photo') { draft.image = null; draft.thumb = null; draft.imageUrl = ''; dirty = true; renderPhoto(); }
    if (a === 'cancel' && dirty && !window.confirm('Lämna utan att spara?')) e.preventDefault();
    if (a === 'delete' && existing && window.confirm(`Ta bort ”${existing.title}”? Det går inte att ångra.`)) {
      await deleteRecipe(existing.id);
      forgetUrls(existing.id);
      state.recipes = state.recipes.filter((x) => x.id !== existing.id);
      dirty = false;
      toast('Receptet är borttaget');
      location.replace('#/');
    }
  };

  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  cleanup.push(() => window.removeEventListener('beforeunload', beforeUnload));
}

// ---------------------------------------------------------------------------
// A recipe someone shared with a link

async function viewShared(payload) {
  let r;
  try { r = sanitize(await decodeRecipe(payload)); } catch {
    show('shared', `<main class="empty safe-top"><h2>Länken fungerar inte</h2><p>Den kan ha kortats av när den skickades. Be om att få den igen.</p><a class="btn primary" href="#/">Till mina recept</a></main>`);
    return;
  }
  await ensureLoaded();
  const already = state.recipes.find((x) => norm(x.title) === norm(r.title) && (x.sourceUrl || '') === (r.sourceUrl || ''));
  const inBrowser = !isStandalone() && isIOS();
  show('shared', `
    <header class="bar sticky safe-top">
      <a class="text-btn" href="#/">Mina recept</a>
      <h1 class="bar-title">Delat recept</h1>
      <span class="text-btn" aria-hidden="true"></span>
    </header>
    <article class="recipe paper">
      ${recipeBody(r, { shared: true })}
      <div class="shared-actions">
        ${already ? `<a class="btn block" href="#/recept/${encodeURIComponent(already.id)}">${icon.check} Finns redan i dina recept</a>`
          : `<button class="btn primary block" data-act="save-shared">${icon.plus} Spara i mina recept</button>`}
        ${inBrowser ? '<p class="hint">Har du Receptsamlaren på hemskärmen? Kopiera länken, öppna appen och tryck på Lägg till och sedan Klistra in. Safari och appen sparar recept var för sig.</p>' : ''}
      </div>
    </article>`);
  window.scrollTo(0, 0);
  wireChecks($app);
  $app.onclick = async (e) => {
    if (!e.target.closest('[data-act="save-shared"]')) return;
    const rec = sanitize({ ...r, id: newId(), createdAt: Date.now(), updatedAt: Date.now() });
    rec.image = null; rec.thumb = null;
    await saveRecipe(rec);
    upsertLocal(rec);
    requestPersistence();
    toast('Sparat i dina recept');
    location.replace(`#/recept/${encodeURIComponent(rec.id)}`);
  };
}

// ---------------------------------------------------------------------------
// Help

function viewHelp() {
  show('help', `
    <header class="bar sticky safe-top">
      <a class="icon-btn" href="#/" aria-label="Tillbaka">${icon.back}</a>
      <h1 class="bar-title">Så fungerar det</h1>
      <span class="icon-btn" aria-hidden="true"></span>
    </header>
    <article class="help">
      <section>
        <h2>1. Spara länken</h2>
        <p>Tryck på ${icon.share} <b>Dela</b> (pappersflygplanet) under reelen eller inlägget och välj <b>Kopiera länk</b>. Öppna Receptsamlaren, tryck på <b>Lägg till</b> och sedan <b>Klistra in</b>. Appen känner igen om det är en reel, ett inlägg eller en händelse.</p>
      </section>
      <section>
        <h2>2. Hämta texten</h2>
        <p>Receptet står oftast i bildtexten. Tryck på <b>mer</b> så att hela texten syns och kopiera den. Om Instagram inte låter dig markera texten:</p>
        <ol>
          <li>Ta en skärmdump (sidoknappen och volym upp samtidigt)</li>
          <li>Öppna skärmdumpen i Bilder och tryck och håll på texten</li>
          <li>Välj <b>Markera alla</b> och sedan <b>Kopiera</b></li>
        </ol>
        <p>Tryck på <b>Klistra in</b> igen i appen. Den fyller i namn, ingredienser, steg, portioner och tid. Är texten lång kan du kopiera den i flera delar och klistra in en i taget.</p>
      </section>
      <section>
        <h2>3. Kontrollera och spara</h2>
        <p>Automatiken gissar, så titta igenom fälten innan du sparar. Lägg gärna till skärmdumpen eller ett eget foto som bild. Den syns i listan och på kortet du delar.</p>
      </section>
      <section>
        <h2>Händelser</h2>
        <p>Händelser försvinner efter 24 timmar och länken slutar då att fungera. Spara därför alltid en skärmdump och texten, inte bara länken.</p>
      </section>
      <section>
        <h2>Recept som bara visas i videon</h2>
        <p>Står receptet inte i texten får du skriva in det själv. Pausa videon där ingredienserna visas och ta en skärmdump, så kan du kopiera texten ur den på samma sätt som ovan.</p>
      </section>
      <section>
        <h2>Dela</h2>
        <p>Öppna ett recept och tryck på <b>Dela receptet</b>. Välj <b>bild</b> för ett snyggt receptkort, <b>länk</b> för en webbsida som mottagaren kan spara, eller <b>text</b> för en enkel lista.</p>
      </section>
      <section>
        <h2>Dina recept stannar på telefonen</h2>
        <p>Recepten sparas bara i den här appen på din telefon, inte i molnet. Tar du bort appen från hemskärmen försvinner de. Ta därför en säkerhetskopia då och då via ${icon.more} på startsidan och spara filen i Filer eller iCloud Drive.</p>
      </section>
    </article>`);
  window.scrollTo(0, 0);
  $app.onclick = null;
}

// ---------------------------------------------------------------------------
// Backup

async function exportAll() {
  try {
    const recipes = await allRecipes();
    const out = [];
    for (const r of recipes) {
      const { image, thumb, ...rest } = r;
      out.push({ ...rest, image: image ? await blobToDataUrl(image) : null });
    }
    const json = JSON.stringify({ app: 'receptsamlaren', version: 1, exportedAt: new Date().toISOString(), recipes: out });
    const date = new Date().toISOString().slice(0, 10);
    const file = new File([json], `recept-sakerhetskopia-${date}.json`, { type: 'application/json' });
    await shareOrFallback({ files: [file], title: 'Säkerhetskopia av recept' }, async () => download(file));
    store.set('lastBackup', String(Date.now()));
  } catch (err) {
    console.error(err);
    toast('Säkerhetskopian kunde inte skapas');
  }
}

function importBackup() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || data.app !== 'receptsamlaren' || !Array.isArray(data.recipes)) throw new Error('fel format');
      await ensureLoaded();
      let added = 0;
      for (const raw of data.recipes) {
        const rec = sanitize(raw);
        const current = state.recipes.find((x) => x.id === rec.id);
        if (current && (current.updatedAt || 0) >= rec.updatedAt) continue;
        rec.image = null; rec.thumb = null;
        if (typeof raw.image === 'string' && raw.image.startsWith('data:image/')) {
          try { Object.assign(rec, await prepareImage(await dataUrlToBlob(raw.image))); } catch { /* keep the recipe without its photo */ }
        }
        await saveRecipe(rec);
        forgetUrls(rec.id);
        upsertLocal(rec);
        added += 1;
      }
      state.recipes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      toast(added ? `${added} recept återställda` : 'Alla recept i filen finns redan');
      if (state.view === 'list') viewList();
    } catch (err) {
      console.error(err);
      toast('Filen är ingen säkerhetskopia från Receptsamlaren', 3600);
    }
  });
  input.click();
}

// ---------------------------------------------------------------------------
// Start

window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
