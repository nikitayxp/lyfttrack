const assert = require('node:assert/strict');
const { test } = require('node:test');

const rows = [
  { id: 'shoulder', name: 'Shoulder Press (Dumbbell)', name_en: 'Shoulder Press (Dumbbell)', name_pt: 'Desenvolvimento (Halter)', equipment: 'dumbbell', aliases: [] },
  { id: 'seated', name: 'Seated Shoulder Press (Dumbbell)', name_en: 'Seated Shoulder Press (Dumbbell)', name_pt: 'Desenvolvimento Sentado (Halter)', equipment: 'dumbbell', aliases: [] },
  { id: 'flat', name: 'Bench Press (Barbell)', name_en: 'Bench Press (Barbell)', name_pt: 'Supino (Barra)', equipment: 'barbell', aliases: [] },
  { id: 'incline', name: 'Incline Bench Press (Barbell)', name_en: 'Incline Bench Press (Barbell)', name_pt: 'Supino Inclinado (Barra)', equipment: 'barbell', aliases: [] },
];

test('catalog tools generate deterministic SQL and reports from supplied rows', async () => {
  const { buildSlimCatalog } = await import('../slim-catalog-112.mjs');
  const { buildCatalogAliasDeduplication } = await import('../dedupe-catalog-aliases-112.mjs');
  const original = structuredClone(rows);
  const uses = [{ title: 'Supino (Barra)', exerciseId: 'flat', setRows: 10 }];
  const first = buildSlimCatalog(rows, uses);
  assert.deepEqual(first, buildSlimCatalog(rows, uses));
  assert.equal(first.report.listedCount, 1);
  assert.match(first.sql, /set listed = true.*where id = 'flat'/);
  const deduped = buildCatalogAliasDeduplication(rows, { rows: [] });
  assert.deepEqual(deduped, buildCatalogAliasDeduplication(rows, { rows: [] }));
  assert.deepEqual(deduped.report.merges.map(merge => [merge.from, merge.to]), [
    ['Shoulder Press (Dumbbell)', 'Seated Shoulder Press (Dumbbell)'],
  ]);
  assert.match(deduped.sql, /delete from public.exercises where id = 'shoulder'/);
  assert.deepEqual(rows, original);
});
