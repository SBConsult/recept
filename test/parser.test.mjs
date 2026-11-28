import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRecipeText, parseSourceUrl, guessCategory } from '../app/js/parser.js';

test('reads reel, post and story links and drops tracking', () => {
  assert.deepEqual(parseSourceUrl('https://www.instagram.com/reel/C9xYz12AbC/?igsh=MWQ1ZGUxMzBkMA=='),
    { url: 'https://www.instagram.com/reel/C9xYz12AbC/', type: 'reel', creator: '' });
  assert.equal(parseSourceUrl('Kolla! https://instagram.com/p/AbC123/?utm_source=ig_web_copy_link').type, 'post');
  assert.deepEqual(parseSourceUrl('https://www.instagram.com/stories/matmedmaja/3412345678901234567?igsh=x'),
    { url: 'https://www.instagram.com/stories/matmedmaja/3412345678901234567/', type: 'story', creator: '@matmedmaja' });
  assert.equal(parseSourceUrl('https://www.instagram.com/matmedmaja/reel/C9x/').creator, '@matmedmaja');
  assert.equal(parseSourceUrl('https://www.ica.se/recept/pasta-123/').type, 'other');
  assert.equal(parseSourceUrl('ingen länk här'), null);
});

test('Swedish caption with headings, emoji and hashtags', () => {
  const caption = `KRÄMIG CITRONPASTA 🍋🍝
Snabb vardagsmiddag på 20 min! Recept från @matmedmaja

4 portioner

Ingredienser:
🍋 400 g spaghetti
🍋 2 dl grädde
• 1 citron, skal och saft
- 50 g parmesan, riven
Salt och peppar
Färsk basilika

Gör så här:
1. Koka pastan enligt anvisningen på paketet.
2. Värm grädden med citronskal i en kastrull.
3. Blanda pastan med såsen och parmesan. Smaka av med salt, peppar och citronsaft.

Tips: Toppa med rostade pinjenötter!

#recept #pasta #vardagsmiddag #citron`;
  const r = parseRecipeText(caption);
  assert.equal(r.title, 'Krämig citronpasta');
  assert.equal(r.servings, '4');
  assert.equal(r.time, '20 min');
  assert.equal(r.creator, '@matmedmaja');
  assert.deepEqual(r.ingredients, [
    '400 g spaghetti', '2 dl grädde', '1 citron, skal och saft', '50 g parmesan, riven', 'Salt och peppar', 'Färsk basilika',
  ]);
  assert.equal(r.steps.length, 3);
  assert.equal(r.steps[0], 'Koka pastan enligt anvisningen på paketet.');
  assert.deepEqual(r.notes, ['Toppa med rostade pinjenötter!']);
  assert.equal(r.category, 'Middag');
});

test('caption without headings: quantities, then sentences', () => {
  const caption = `Världens enklaste kladdkaka
100 g smör
2 ägg
3 dl socker
1,5 dl vetemjöl
4 msk kakao
1 krm salt

Sätt ugnen på 175 grader. Smält smöret och rör ner resten av ingredienserna. Häll i en smord form och grädda i 15-20 minuter mitt i ugnen. Låt svalna innan servering.`;
  const r = parseRecipeText(caption);
  assert.equal(r.title, 'Världens enklaste kladdkaka');
  assert.equal(r.ingredients.length, 6);
  assert.equal(r.ingredients[3], '1,5 dl vetemjöl');
  assert.ok(r.steps.length >= 3, `expected several steps, got ${JSON.stringify(r.steps)}`);
  assert.equal(r.category, 'Bakning');
  assert.equal(r.time, '');
});

test('English caption with keycap numbers and subheadings', () => {
  const caption = `Crispy chickpea bowl 🥙
Serves 2 · Ready in 25 minutes

INGREDIENTS
For the chickpeas:
1 can chickpeas
1 tbsp olive oil
For the dressing:
3 tbsp tahini
1 lemon

METHOD
1️⃣ Roast the chickpeas at 220°C for 20 minutes.
2️⃣ Whisk the dressing.
3️⃣ Assemble the bowl.`;
  const r = parseRecipeText(caption);
  assert.equal(r.title, 'Crispy chickpea bowl');
  assert.equal(r.servings, '2');
  assert.equal(r.time, '25 min');
  assert.deepEqual(r.ingredients, ['For the chickpeas:', '1 can chickpeas', '1 tbsp olive oil', 'For the dressing:', '3 tbsp tahini', '1 lemon']);
  assert.deepEqual(r.steps, ['Roast the chickpeas at 220°C for 20 minutes.', 'Whisk the dressing.', 'Assemble the bowl.']);
});

test('inline ingredient list after the heading', () => {
  const r = parseRecipeText('Grön smoothie\nDu behöver: spenat, banan, mango och havremjölk\nMixa allt slätt.');
  assert.deepEqual(r.ingredients, ['spenat', 'banan', 'mango', 'havremjölk']);
  assert.deepEqual(r.steps, ['Mixa allt slätt.']);
  assert.equal(r.category, 'Dryck');
});

test('link and text pasted together', () => {
  const r = parseRecipeText('https://www.instagram.com/reel/XYZ/?igsh=abc\nOvervight oats\nIngredienser\n1 dl havregryn\n1 dl mjölk\nGör så här\nBlanda och låt stå över natten.');
  assert.equal(r.sourceType, 'reel');
  assert.equal(r.sourceUrl, 'https://www.instagram.com/reel/XYZ/');
  assert.equal(r.title, 'Overvight oats');
  assert.equal(r.ingredients.length, 2);
  assert.equal(r.steps.length, 1);
});

test('steps with "Steg 1" and servings in the ingredient heading', () => {
  const r = parseRecipeText('Linssoppa\nIngredienser (6 portioner):\n2 gula lökar\n3 dl röda linser\nSteg 1: Hacka löken.\nSteg 2: Fräs och tillsätt linser och vatten.');
  assert.equal(r.servings, '6');
  assert.deepEqual(r.ingredients, ['2 gula lökar', '3 dl röda linser']);
  assert.deepEqual(r.steps, ['Hacka löken.', 'Fräs och tillsätt linser och vatten.']);
  assert.equal(r.category, 'Soppa');
});

test('empty and plain text never throw', () => {
  assert.equal(parseRecipeText('').title, '');
  const r = parseRecipeText('Bara en mening om mat utan struktur.');
  assert.equal(r.title, 'Bara en mening om mat utan struktur');
  assert.equal(guessCategory('Okänd rätt'), '');
});
