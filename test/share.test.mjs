import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recipeToText, encodeRecipe, decodeRecipe, shareLinkFor, payloadFromLink } from '../app/js/share.js';

const recipe = {
  title: 'Krämig citronpasta',
  category: 'Middag',
  servings: '4',
  time: '20 min',
  ingredients: ['400 g spaghetti', '2 dl grädde', 'Topping:', '50 g parmesan'],
  steps: ['Koka pastan.', 'Blanda med såsen.'],
  tags: ['vardag'],
  sourceUrl: 'https://www.instagram.com/reel/C9xYz12AbC/',
  sourceType: 'reel',
  creator: '@matmedmaja',
  notes: 'Privat anteckning',
};

test('formats a recipe as clean text', () => {
  assert.equal(recipeToText(recipe), [
    'Krämig citronpasta',
    'Middag · 4 portioner · 20 min',
    '',
    'INGREDIENSER',
    '• 400 g spaghetti',
    '• 2 dl grädde',
    '',
    'Topping:',
    '• 50 g parmesan',
    '',
    'GÖR SÅ HÄR',
    '1. Koka pastan.',
    '2. Blanda med såsen.',
    '',
    'Recept från @matmedmaja på Instagram',
    'https://www.instagram.com/reel/C9xYz12AbC/',
  ].join('\n'));
});

test('a share link carries the recipe and survives a round trip', async () => {
  const payload = await encodeRecipe(recipe);
  assert.match(payload, /^1[A-Za-z0-9_-]+$/);
  const link = shareLinkFor(payload, 'https://example.github.io/Project-1/recept/#/');
  assert.equal(payloadFromLink(`Titta här: ${link}`), payload);
  const back = await decodeRecipe(payload);
  for (const k of ['title', 'category', 'servings', 'time', 'ingredients', 'steps', 'tags', 'sourceUrl', 'sourceType', 'creator']) {
    assert.deepEqual(back[k], recipe[k], k);
  }
  assert.equal(back.notes, undefined, 'personal notes are not shared');
  assert.ok(link.length < 600, `link should stay short, was ${link.length}`);
});

test('a tampered link cannot inject a script URL', async () => {
  const bad = `0${Buffer.from(JSON.stringify({ t: 'x', u: 'javascript:alert(1)', y: 'evil' })).toString('base64url')}`;
  const r = await decodeRecipe(bad);
  assert.equal(r.sourceUrl, '');
  assert.equal(r.sourceType, '');
});
