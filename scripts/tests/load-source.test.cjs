const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

test('resolve extensionless imports and keep mocks and module instances local to each loader', t => {
  const directory = mkdtempSync(join(tmpdir(), 'lyfttrack-test-source-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = {
    'entry.ts': "export { moduleInstance } from './component';",
    'component.tsx': "import label from 'mock-label'; export const moduleInstance = { label };",
  };
  for (const [file, contents] of Object.entries(files)) {
    writeFileSync(join(directory, file), contents);
  }
  const loadFirst = createSourceLoader({ 'mock-label': { __esModule: true, default: 'first' } });
  const loadSecond = createSourceLoader({ 'mock-label': { __esModule: true, default: 'second' } });
  const entry = join(directory, 'entry.ts');
  const first = loadFirst(entry).moduleInstance;
  assert.equal(first.label, 'first');
  assert.equal(loadFirst(join(directory, 'component.tsx')).moduleInstance, first);
  assert.notEqual(loadSecond(entry).moduleInstance, first);
  assert.equal(loadSecond(entry).moduleInstance.label, 'second');
});
