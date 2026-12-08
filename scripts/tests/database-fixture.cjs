const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const testAuthUidSql = `
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('test.user_id', true), '')::uuid
  $$;
`;

async function createTestDatabase(test) {
  const db = await PGlite.create();
  test.after(() => db.close());
  return db;
}

function readMigration(name) {
  return readFileSync(join(__dirname, '../../supabase/migrations', name), 'utf8');
}

module.exports = { createTestDatabase, testAuthUidSql, readMigration };
