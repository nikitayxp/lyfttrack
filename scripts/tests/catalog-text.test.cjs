const assert = require('node:assert/strict');
const { test } = require('node:test');

test('catalog tools normalize Portuguese and English labels before applying their own rules', async () => {
  const { normalizeCatalogText, splitCatalogTokens, catalogMovementTokens } = await import('../catalogText.mjs');
  const label = normalizeCatalogText('  Elevação LATERAL  (Máquina) / Lateral Raise  ');
  assert.equal(label, 'elevacao lateral maquina lateral raise');
  assert.deepEqual(splitCatalogTokens(label), ['elevacao', 'lateral', 'maquina', 'lateral', 'raise']);
  assert.deepEqual(catalogMovementTokens(label), ['elevacao', 'lateral', 'lateral', 'raise']);
  assert.deepEqual(catalogMovementTokens(normalizeCatalogText('A \r\n BrAce 2')), ['brace']);
  assert.deepEqual(catalogMovementTokens(normalizeCatalogText(null)), []);
});
