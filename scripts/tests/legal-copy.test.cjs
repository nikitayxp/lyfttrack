const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

for (const name of ['privacy-policy.ts', 'terms-of-service.ts']) {
  test(`${name} matches the canonical copy in the app and site`, () => {
    const canonical = read(`legal/${name}`);
    for (const directory of ['app/src/content/legal', 'site/src/lib/legal']) {
      assert.ok(read(`${directory}/${name}`) === canonical, `${directory}/${name} differs from legal/${name}`);
    }
  });
}
