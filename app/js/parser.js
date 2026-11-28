// Turns the text of an Instagram post (or any pasted recipe text) into a structured recipe.
// Pure functions only: no DOM, so the same code runs in the app and in the Node tests.

export const CATEGORIES = [
  'Frukost', 'Lunch', 'Middag', 'Förrätt', 'Soppa', 'Sallad', 'Tillbehör',
  'Bakning', 'Efterrätt', 'Snacks', 'Dryck', 'Övrigt',
];

export const SOURCE_LABELS = { reel: 'Reel', post: 'Inlägg', story: 'Händelse', other: 'Länk' };

// ---------------------------------------------------------------------------
// Links

const URL_RE = /https?:\/\/[^\s<>"']+/i;

/** Reads an Instagram (or other) link: what kind of content it is, a clean URL and, for stories, the account. */
export function parseSourceUrl(raw) {
  if (!raw) return null;
  const found = String(raw).match(URL_RE);
  if (!found) return null;
  let url;
  try { url = new URL(found[0].replace(/[).,]+$/, '')); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  const instagram = host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am';
  if (!instagram) {
    url.search = url.search.replace(/([?&])(utm_[^=&]+|fbclid|igsh|igshid|si)=[^&]*/g, '$1').replace(/[?&]+$/, '');
    return { url: url.toString(), type: 'other', creator: '' };
  }
  const clean = `https://www.instagram.com/${parts.join('/')}/`;
  const first = (parts[0] || '').toLowerCase();
  if (first === 'reel' || first === 'reels' || first === 'tv') return { url: clean, type: 'reel', creator: '' };
  if (first === 'p') return { url: clean, type: 'post', creator: '' };
  if (first === 'stories') {
    const user = parts[1] && parts[1] !== 'highlights' ? parts[1] : '';
    return { url: clean, type: 'story', creator: user ? `@${user}` : '' };
  }
  // A profile link, or /username/reel/ID/ and /username/p/ID/ forms.
  const kind = (parts[1] || '').toLowerCase();
  const creator = parts[0] && !['explore', 's', 'share'].includes(first) ? `@${parts[0]}` : '';
  if (kind === 'reel' || kind === 'reels') return { url: clean, type: 'reel', creator };
  if (kind === 'p') return { url: clean, type: 'post', creator };
  return { url: clean, type: 'other', creator };
}

// ---------------------------------------------------------------------------
// Lines

const EMOJI_LEAD = /^[\s\p{Extended_Pictographic}\p{Emoji_Modifier}️‍⃣•·∙●○◦▪▫◾◽■□►▶▸➤➜→⇒✓✔︎*~_+|>–—-]+/u;
const KEYCAP = /^\s*(\d{1,2})️?⃣/u;
const NUMBERED = /^\s*(?:steg\s*)?(\d{1,2})\s*(?:[.):]|\s-\s)\s*(?!\d)/i;
const STEG = /^\s*steg\s*(\d{1,2})\b[\s.:)-]*/i;

const ING_HEAD = /^(ingredienser|ingrediens|ingredienslista|du behöver|det här behöver du|detta behöver du|det behöver du|vad du behöver|inköpslista|handla|ingredients?|you(?:'ll| will)? need|what you(?:'ll)? need|shopping list)\b/i;
const STEP_HEAD = /^(gör så här|så här gör du|så gör du|gör så|instruktioner|instruktion|tillagning|tillvägagångssätt|tillvägagångsätt|metod|steg för steg|beskrivning|instructions?|method|directions|steps|preparation|how to(?: make(?: it)?)?)\b/i;
const NOTE_HEAD = /^(tips|tip|obs|notera|notes?|anteckning(?:ar)?|servera|serveringsförslag|förvaring)\b/i;

const QTY = /^(?:ca\.?\s*|cirka\s*|c:a\s*|ungefär\s*)?(?:\d+(?:[.,/]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?|[½¼¾⅓⅔⅛⅜⅝⅞]|en|ett|två|tre|fyra|fem|sex|åtta|tio|ett par|några|lite|en nypa|1\/2)\s*(?:[½¼¾⅓⅔]\s*)?/i;
const UNITS = /\b(g|gr|gram|kg|hg|mg|dl|cl|ml|l|liter|msk|tsk|krm|st|stk|styck|paket|pkt|förp|burk|burkar|påse|klyfta|klyftor|nypa|knippe|kruka|skiva|skivor|cup|cups|tbsp|tsp|tablespoons?|teaspoons?|oz|lb|pinch|cloves?)\b/i;

function stripLead(line) {
  return line.replace(EMOJI_LEAD, '').trim();
}

/** Removes hashtags, stray emoji and spacing; returns '' for lines that are only decoration. */
function cleanLine(line) {
  let s = String(line).replace(/ /g, ' ');
  s = s.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ');
  s = s.replace(/\s{2,}/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return '';
  return s;
}

function headerRest(line, re) {
  const plain = stripLead(line);
  const m = plain.match(re);
  if (!m) return null;
  const after = plain.slice(m[0].length);
  // Treat as a header only when the keyword stands alone or is followed by ':' or a short parenthesis.
  if (after.trim() === '' || /^\s*[:：.!]/.test(after) || /^\s*\([^)]{0,30}\)\s*:?\s*$/.test(after) || /^\s*(för|till)\s+[^:]{0,30}:\s*$/i.test(after) || /^\s*[-–—]\s*$/.test(after)) {
    return after.replace(/^\s*\([^)]*\)\s*/, '').replace(/^\s*(för|till)\s+[^:]{0,30}/i, '').replace(/^\s*[:：.!\-–—]\s*/, '').trim();
  }
  return null;
}

const isQuantityLine = (s) => QTY.test(s) && (/^\d|^[½¼¾⅓⅔⅛]/.test(s) || UNITS.test(s));
const looksLikeIngredient = (s) => (isQuantityLine(s) && s.length <= 90) || (UNITS.test(s.split(' ').slice(0, 3).join(' ')) && s.length <= 70);
const isSubheading = (s) => s.length <= 40 && /:$/.test(s) && !/\d/.test(s);
const isSentence = (s) => s.length > 70 || (/[.!]$/.test(s) && s.split(/\s+/).length >= 6);

function numberedRest(line) {
  const k = line.match(KEYCAP);
  if (k) return line.slice(k[0].length).replace(EMOJI_LEAD, '').trim();
  const st = line.match(STEG);
  if (st) return line.slice(st[0].length).trim();
  const n = stripLead(line).match(NUMBERED);
  if (n) return stripLead(line).slice(n[0].length).trim();
  return null;
}

function sentenceCase(s) {
  if (s.length > 3 && s === s.toLocaleUpperCase('sv') && /\p{Lu}/u.test(s)) {
    const low = s.toLocaleLowerCase('sv');
    return low.charAt(0).toLocaleUpperCase('sv') + low.slice(1);
  }
  return s;
}

function tidyTitle(line) {
  let t = stripLead(line)
    .replace(/[\p{Extended_Pictographic}️‍]/gu, '')
    .replace(/^(recept|recipe|dagens recept|veckans recept)\s*[:\-–—|]\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s:–—\-|!.]+$/, '')
    .trim();
  if (t.length > 80) {
    const cut = t.split(/(?<=[.!?])\s|\s[–—|]\s|\s-\s/)[0];
    t = cut.length >= 8 && cut.length <= 80 ? cut.replace(/[.!?]$/, '') : t.slice(0, 80).replace(/\s+\S*$/, '');
  }
  return sentenceCase(t);
}

// ---------------------------------------------------------------------------
// Facts found anywhere in the text

const SERV_RE = [
  /(\d+(?:\s*[-–]\s*\d+)?)\s*(?:portioner|portion|port\b\.?|personer|pers\b\.?|servings?|people|persons)/i,
  /\b(?:för|serves|serverar|räcker till|ger)\s*:?\s*(\d+(?:\s*[-–]\s*\d+)?)(?!\s*(?:min|grader|°|dl|g\b))/i,
];
const TIME_RE = /(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+)?)\s*(min(?:uter|utes|s)?|tim(?:me|mar)?|h(?:ours?|rs?)?)\b/i;
const TIME_HINT = /(tid\b|tar\b|klar på|färdig på|\bpå\s+(?:bara\s+|under\s+|ca\.?\s+)?\d|total|ready in|takes|time|⏱|⏰|🕒|🕐)/iu;
const IMPERATIVE = /^(blanda|mixa|koka|stek|hacka|skär|vispa|rör|häll|lägg|värm|sätt|grädda|servera|toppa|smält|låt|tillsätt|fräs|krydda|smaka|ställ|ta|dela|riv|skala|pressa|strö|garnera|baka|forma|rulla|kavla|knåda|pensla|mix|add|stir|bake|cook|heat|combine|whisk|pour|place|serve|preheat|chop|slice|blend|fry|roast|season|top|let|remove|bring|boil|simmer|transfer|spread|sprinkle|garnish)\b/i;

function findServings(lines) {
  for (const l of lines) {
    for (const re of SERV_RE) {
      const m = l.match(re);
      if (m) return m[1].replace(/\s+/g, '');
    }
  }
  return '';
}

function formatTime(num, unit) {
  const u = unit.toLowerCase();
  const n = num.replace(/\s+/g, '').replace('.', ',');
  if (u.startsWith('t') || u.startsWith('h')) return `${n} tim`;
  return `${n} min`;
}

function findTime(rawLines) {
  for (const raw of rawLines) {
    const l = stripLead(raw);
    const m = l.match(TIME_RE);
    if (!m) continue;
    if (TIME_HINT.test(raw) || l.length <= 24) return formatTime(m[1], m[2]);
  }
  return '';
}

function findCreator(text) {
  const m = text.match(/(?:recept(?:et)?\s+(?:från|av|by)|inspirerat av|via|by|credits?:?|cred:?|från|📸|🎥|📷)\s*@([\w.]{2,30})/iu);
  return m ? `@${m[1].replace(/\.$/, '')}` : '';
}

// Most patterns match inside Swedish compounds (linssoppa, kanelbullar), so they have no leading word boundary.
const CATEGORY_HINTS = [
  ['Frukost', /(frukost|gröt\b|overnight oats|granola|müsli|breakfast|pannkak|plättar|smoothie ?bowl|äggröra|omelett)/i],
  ['Efterrätt', /(efterrätt|dessert|glass\b|mousse|pannacotta|panna cotta|tiramisu|smulpaj|crumble|(?:äppel|blåbärs|rabarber|hallon|bär|citron)paj|chokladboll|pudding|sorbet)/i],
  ['Bakning', /(bulle|bullar|bröd\b|limpa|scones|muffins?|cookies|kakor\b|kaka\b|kladdkaka|tårta|cheesecake|focaccia|surdeg|\bbake\b|\bbaka\b|bakning|croissant|wienerbröd|semla|semlor|lussekatt)/i],
  ['Soppa', /(soppa|\bsoup\b|buljong|\bramen\b|\bpho\b)/i],
  ['Sallad', /(sallad|salad\b|\bbowl\b|\bpoke\b)/i],
  ['Dryck', /(\bdrink|cocktail|mocktail|lemonad|smoothie|\bdryck|latte\b|\bkaffe\b|\bjuice\b)/i],
  ['Snacks', /(\bsnacks?\b|\bdipp?\b|tilltugg|\bchips\b|popcorn|energibollar|\bbars\b)/i],
  ['Tillbehör', /(\bsås\b|dressing|tillbehör|pickles|picklad|\baioli|\bpesto|hummus|\bsalsa\b)/i],
  ['Förrätt', /(förrätt|\bstarter|\btapas\b|antipasti)/i],
  ['Middag', /(middag|dinner|pasta|gryta|lasagne|tacos?\b|pizza|risotto|curry|\bwok|\blax\b|laxfilé|kyckling|\bbiff\b|köttbullar|ugnsbakad|ugnsrostad|burgare|burger|paj\b|gratäng|chili)/i],
];

export function guessCategory(title, text = '') {
  for (const [cat, re] of CATEGORY_HINTS) if (re.test(title)) return cat;
  const head = text.slice(0, 400);
  for (const [cat, re] of CATEGORY_HINTS) if (re.test(head)) return cat;
  return '';
}

// ---------------------------------------------------------------------------
// Main entry

function splitParagraphSteps(text) {
  if (text.length < 160) return [text];
  const parts = text.split(/(?<=[.!])\s+(?=[\p{Lu}])/u).map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [text];
}

function splitInlineList(rest) {
  if (!rest) return [];
  if ((rest.match(/,/g) || []).length >= 2 && !/[.!]\s/.test(rest)) {
    return rest.split(/\s*,\s*|\s+och\s+(?=[^,]*$)/).map((s) => s.trim()).filter(Boolean);
  }
  return [rest];
}

/**
 * Parses pasted text. Returns { title, ingredients, steps, notes, servings, time, category, creator, sourceUrl, sourceType }.
 * Every field is a best guess for the user to check before saving.
 */
export function parseRecipeText(input) {
  const text = String(input || '').replace(/\r\n?/g, '\n');
  const source = parseSourceUrl(text);
  const withoutUrls = text.replace(new RegExp(URL_RE.source, 'gi'), ' ');
  const rawLines = withoutUrls.split('\n');

  const result = {
    title: '', ingredients: [], steps: [], notes: [], servings: '', time: '', category: '',
    creator: findCreator(text) || (source && source.creator) || '',
    sourceUrl: source ? source.url : '', sourceType: source ? source.type : '',
  };

  const lines = [];
  for (const raw of rawLines) {
    const cleaned = cleanLine(raw);
    if (!cleaned) { lines.push({ raw, text: '', blank: true }); continue; }
    lines.push({ raw, text: cleaned, blank: false });
  }


  const hasIngHead = lines.some((l) => !l.blank && headerRest(l.text, ING_HEAD) !== null);
  const hasStepHead = lines.some((l) => !l.blank && headerRest(l.text, STEP_HEAD) !== null);

  let section = 'intro';
  const intro = [];
  const meta = []; // intro lines and headings, where servings and total time are given

  const pushIngredient = (s) => {
    const t = stripLead(s);
    if (t) result.ingredients.push(t);
  };
  const pushStep = (s) => {
    const t = s.trim();
    if (!t) return;
    for (const p of splitParagraphSteps(t)) result.steps.push(p);
  };

  for (const line of lines) {
    if (line.blank) {
      // A blank line after a run of ingredients in a caption without headings usually means the method starts.
      continue;
    }
    const s = line.text;
    const plain = stripLead(s);

    const ingRest = headerRest(s, ING_HEAD);
    if (ingRest !== null) { meta.push(line.raw); section = 'ing'; splitInlineList(ingRest).forEach(pushIngredient); continue; }
    const stepRest = headerRest(s, STEP_HEAD);
    if (stepRest !== null) { meta.push(line.raw); section = 'steps'; if (stepRest) pushStep(stepRest); continue; }
    const noteRest = headerRest(s, NOTE_HEAD);
    if (noteRest !== null && section !== 'intro') { section = 'notes'; if (noteRest) result.notes.push(noteRest); continue; }

    const numbered = numberedRest(s);

    if (section === 'intro') {
      if (!hasIngHead && looksLikeIngredient(plain)) { section = 'ing'; pushIngredient(plain); continue; }
      if (!hasIngHead && !hasStepHead && numbered !== null && result.title) { section = 'steps'; pushStep(numbered); continue; }
      intro.push(plain);
      meta.push(line.raw);
      continue;
    }

    if (section === 'ing') {
      if (numbered !== null && !isQuantityLine(numbered)) { section = 'steps'; pushStep(numbered); continue; }
      if (isSubheading(plain)) { result.ingredients.push(plain); continue; }
      if (!hasStepHead && !looksLikeIngredient(plain) && (isSentence(plain) || IMPERATIVE.test(plain))) { section = 'steps'; pushStep(plain); continue; }
      pushIngredient(numbered !== null ? numbered : plain);
      continue;
    }

    if (section === 'steps') {
      if (isSubheading(plain)) { result.steps.push(plain); continue; }
      pushStep(numbered !== null ? numbered : plain);
      continue;
    }

    if (section === 'notes') result.notes.push(plain);
  }

  result.servings = findServings(meta.map(cleanLine).filter(Boolean));
  result.time = findTime(meta);

  // Title: the first intro line that reads like a name, not a sentence about servings or time.
  const titleLine = intro.find((l) => !/^@/.test(l) && !SERV_RE[0].test(l) && !(TIME_RE.test(l) && l.length < 30)) || '';
  result.title = tidyTitle(titleLine);
  // Remaining intro text becomes part of the notes only if there is no recipe structure at all.
  if (!result.ingredients.length && !result.steps.length) {
    const rest = intro.filter((l) => l !== titleLine);
    result.steps = rest.flatMap(splitParagraphSteps);
  }

  result.ingredients = result.ingredients.map((s) => s.replace(/\s*[,;]$/, ''));
  result.category = guessCategory(result.title, text);
  return result;
}

// ---------------------------------------------------------------------------
// Helpers shared with the UI

/** A line that should be shown as a small heading inside a list, e.g. "Sås:" */
export function isListHeading(line) {
  const s = String(line).trim();
  return s.length > 0 && s.length <= 40 && /:$/.test(s) && !/\d/.test(s);
}

export function linesToList(text) {
  return String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
}

export function tagsFromText(text) {
  return [...new Set(String(text || '').split(/[,#\n]/).map((s) => s.trim().toLocaleLowerCase('sv')).filter(Boolean))];
}
