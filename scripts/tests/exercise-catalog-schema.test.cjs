const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

const productionColumns = new Set([
  'id', 'name', 'name_en', 'name_pt', 'aliases', 'listed', 'muscle_group',
  'muscle_en', 'muscle_pt', 'equipment', 'is_custom', 'image_url', 'description', 'created_by',
]);
const exercise = {
  id: 'exercise-1',
  name: 'Bench press',
  name_pt: 'Supino',
  aliases: ['Press'],
  description: 'Press the bar.',
  is_custom: false,
  listed: true,
};

function setup() {
  const supabase = {
    from(table) {
      assert.equal(table, 'exercises_read');
      let columns;
      let missingColumn;
      let ids;
      let cursor;
      const query = {
        select(projection) {
          columns = projection.split(',');
          missingColumn = columns.find(column => !productionColumns.has(column));
          return query;
        },
        in(column, values) {
          assert.equal(column, 'id');
          ids = values;
          return query;
        },
        or() { return query; },
        order() { return query; },
        range() { return query; },
        gt(_column, value) { cursor = value; return query; },
        then(resolve) {
          if (missingColumn) {
            return resolve({ data: null, error: { message: `column exercises.${missingColumn} does not exist` } });
          }
          const matches = (!ids || ids.includes(exercise.id)) && (!cursor || cursor < exercise.id);
          const projected = Object.fromEntries(
            columns.filter(column => Object.hasOwn(exercise, column)).map(column => [column, exercise[column]]),
          );
          return resolve({ data: matches ? [projected] : [], error: null });
        },
      };
      return query;
    },
  };
  return loadSource({
    '@/services/supabase': { supabase },
    '@/services/authUserService': { getSessionUserOrThrow: async () => ({ id: 'account' }) },
  })('app/src/services/exerciseCatalogService.ts');
}

test('loads the exercise catalog with the deployed exercise columns', async () => {
  const [result] = await setup().getExercisesCatalog();
  assert.deepEqual(result, exercise);
});

test('loads exercise details by id with the deployed exercise columns', async () => {
  const [result] = await setup().getExercisesByIds([exercise.id]);
  assert.deepEqual(result, exercise);
});

test('single and batch custom exercise writes share normalization but keep their write contracts', async () => {
  const writes = [];
  const invalidations = [];
  let rejectWrite = false;
  const supabase = {
    from(table) {
      assert.equal(table, 'exercises');
      return { insert(row) {
        writes.push(row);
        const error = rejectWrite ? { message: 'offline' } : null;
        return {
          select() { return this; },
          single: async () => ({ data: { id: 'database-id', ...row }, error }),
          then(resolve) { return resolve({ error }); },
        };
      } };
    },
  };
  const service = loadSource({
    '@/services/supabase': { supabase },
    '@/services/authUserService': { getAuthenticatedUserOrThrow: async () => ({ id: 'signed-in' }) },
    '@/services/dataCache': { invalidateExerciseCatalogCache: account => invalidations.push(account) },
    '@/utils/uuid': { generateId: () => 'client-id' },
  })('app/src/services/exerciseCatalogService.ts');
  const input = { name: '  Supino livre  ', muscleGroup: 'Peito', equipment: '' };
  for (const [write, author] of [[value => service.createExercise(value), 'signed-in'], [value => service.createCustomExercisesForImport('import-owner', [value]), 'import-owner']]) {
    await assert.rejects(() => write({ name: ' ' }), /Exercise name must have at least 2 characters/);
    assert.equal(writes.length, invalidations.length);
    const result = await write(input);
    const row = writes.at(-1);
    const { id, ...fields } = Array.isArray(row) ? row[0] : row;
    assert.deepEqual(fields, { name: 'Supino livre', name_en: 'Supino livre', name_pt: 'Supino livre',
      muscle_group: 'chest', muscle_en: 'Chest', muscle_pt: 'Peito', equipment: null, is_custom: true, created_by: author });
    assert.equal(id, Array.isArray(row) ? 'client-id' : undefined);
    assert.equal(Array.isArray(row) ? result[0] : result.id, Array.isArray(row) ? 'client-id' : 'database-id');
    assert.equal(invalidations.at(-1), author);
  }
  rejectWrite = true;
  await assert.rejects(() => service.createExercise(input), /Unable to create exercise: offline/);
  await assert.rejects(() => service.createCustomExercisesForImport('import-owner', [input]), /Unable to create exercises: offline/);
  assert.deepEqual(invalidations,['signed-in','import-owner']);
});
