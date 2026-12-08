const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp');
const config = require('../app/vercel.json');
const { thumbnails } = require('../app/src/utils/exerciseThumbnails.json');

const immutable = 'public, max-age=31536000, immutable';
const matches = (source, path) => pathToRegexp(source, [], { strict: true, sensitive: true, delimiter: '/' }).test(path);
const matchingRewrites = path => config.rewrites.filter(rule => matches(rule.source, path));
const cacheHeaders = path => config.headers
  .filter(rule => matches(rule.source, path))
  .flatMap(rule => rule.headers)
  .filter(header => header.key.toLowerCase() === 'cache-control')
  .map(header => header.value);

function fileNames(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name);
}

function verifyWebCache(exportDir) {
  const scriptDir = '_expo/static/js/web';
  const thumbnailDir = 'exercise-thumbnails';
  const scripts = fileNames(join(exportDir, scriptDir)).filter(file => file.endsWith('.js'));
  const manifestFiles = new Set(Object.values(thumbnails));
  const exportedThumbnails = new Set(fileNames(join(exportDir, thumbnailDir)));

  assert.ok(scripts.length, 'Expo export contains no web JavaScript');
  assert.ok(manifestFiles.size, 'Exercise thumbnail manifest is empty');
  assert.ok(fileNames(exportDir).includes('index.html'), 'Expo export is missing index.html');

  for (const file of manifestFiles) {
    assert.ok(exportedThumbnails.has(file), `Missing exported thumbnail: ${file}`);
  }
  for (const path of [
    ...scripts.map(file => `/${scriptDir}/${file}`),
    ...[...manifestFiles].map(file => `/${thumbnailDir}/${file}`),
  ]) {
    assert.deepEqual(cacheHeaders(path), [immutable], `Expected immutable cache headers for ${path}`);
    assert.equal(matchingRewrites(path).length, 0, `Asset can be rewritten to the SPA document: ${path}`);
  }
  for (const path of ['/', '/index.html', '/profile', '/callback', '/sign-in', '/workout/123']) {
    assert.deepEqual(cacheHeaders(path), [], `Document matched an asset cache rule: ${path}`);
    assert.equal(matchingRewrites(path)[0]?.destination, '/', `Expected SPA rewrite to / for ${path}`);
  }

  return { scripts: scripts.length, thumbnails: manifestFiles.size };
}

if (require.main === module) {
  const counts = verifyWebCache(process.argv[2] ?? join(__dirname, '../app/dist'));
  console.log(`Verified cache rules for ${counts.scripts} exported scripts and ${counts.thumbnails} thumbnails, plus document routes.`);
}

module.exports = { matches, cacheHeaders, matchingRewrites };
