const assert = require('node:assert/strict');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

const { matchExerciseTitles, planExerciseResolution } = createSourceLoader()('app/src/services/import/importExercises.ts');

test('export titles match Portuguese and English aliases without conflating equipment', () => {
  const catalogue = [
    { id: 't-bar', name: 'T-Bar Row', name_pt: 'Remada na Barra T', aliases: ['Remada T-Bar'] },
    { id: 'pulldown', name: 'Lat Pulldown (Machine)', name_pt: 'Puxada Alta na Polia (Máquina)', aliases: ['Puxada Alta (Máquina)'] },
    { id: 'bench', name: 'Bench Press (Barbell)', name_pt: 'Supino Barra' },
  ];
  const matches = matchExerciseTitles([
    'Remada na Barra T', 'T-Bar Row', 'Remada T-Bar', 'Puxada alta na polia (maquina)',
    'Puxada alta (maquina)', 'Supino Maquina',
  ], catalogue);
  assert.deepEqual(Array.from(matches, match => match.exerciseId), ['t-bar', 't-bar', 't-bar', 'pulldown', null, null]);
  const { toCreate } = planExerciseResolution(matches);
  assert.deepEqual(Array.from(toCreate, entry => [entry.title, entry.row.equipment]), [
    ['Puxada alta (maquina)', 'machine'], ['Supino Maquina', 'machine'],
  ]);
});
