const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

const block = (id, name, notes, weight) => ({
  id, exercise: { id: name, name }, notes, defaultRestSeconds: id === 'first' ? 60 : 90,
  sets: [{ id: id + '-set', set_number: 1, weightInput: weight, completed: true, side: 'both' }],
});
const first = block('first', 'Press', 'Pause', '30.25');
const middle = block('second', 'Row', 'Back', '15');
const last = block('third', 'Press', 'Slow', '20');
const review = blocks => loadSource()('app/src/utils/repeatedExercises.ts').reviewRepeatedExercises(blocks);

test('repeated exercises keep the first position and rest and preserve all sets and notes', () => {
  const result = review([first, middle, last]);
  const [press, row] = result.blocks;
  assert.equal(press.id, first.id);
  assert.equal(press.defaultRestSeconds, 60);
  assert.equal(press.notes, 'Pause\nSlow');
  assert.equal(press.sets.length, 2);
  assert.deepEqual({ ...press.sets[0] }, first.sets[0]);
  assert.deepEqual({ ...press.sets[1] }, { ...last.sets[0], set_number: 2 });
  assert.equal(last.sets[0].set_number, 1);
  assert.equal(row, middle);
  assert.equal(review(result.blocks), null);
});

test('empty or identical notes cannot replace or duplicate the original', () => {
  for (const notes of [null, ' ', first.notes]) {
    const { blocks } = review([first, { ...last, notes }]);
    assert.equal(blocks[0].notes, first.notes);
  }
});

test('a merge beyond the storage limits leaves the draft untouched', () => {
  assert.equal(review([first, { ...last, notes: 'a'.repeat(1000) }]).error, 'notes');
  assert.equal(review([first, { ...last, sets: Array(100).fill(last.sets[0]) }]).error, 'sets');
  assert.equal(first.notes, 'Pause');
  assert.equal(first.sets.length, 1);
});

test('numeric comparisons in consecutive notes survive write normalization', () => {
  const { normalizeWriteText } = loadSource()('app/src/utils/inputValidation.ts');
  const { blocks } = review([{ ...first, notes: 'Rest < 60 s' }, { ...last, notes: 'Load > 20 kg' }]);
  assert.equal(normalizeWriteText(blocks[0].notes, 1000), 'Rest < 60 s\nLoad > 20 kg');
  assert.equal(normalizeWriteText('<b>Rest</b> < 60 s', 1000), 'Rest < 60 s');
});
