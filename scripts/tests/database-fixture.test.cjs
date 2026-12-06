const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTestDatabase, testAuthUidSql, readMigration } = require('./database-fixture.cjs');

test('database fixtures isolate accounts and keep permissions explicit', async t => {
  const first = await createTestDatabase(t);
  const second = await createTestDatabase(t);
  const setup = `
    create role authenticated;
    create schema auth;
    ${testAuthUidSql}
    grant usage on schema auth to authenticated;
    create table public.fixture(id uuid primary key);
    grant select on public.fixture to authenticated;
    alter table public.fixture enable row level security;
    create policy own_fixture on public.fixture using (id = auth.uid());
  `;
  const owner = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  for (const [db, viewer] of [[first, owner], [second, other]]) {
    await db.exec(setup);
    await db.query('insert into public.fixture values ($1), ($2)', [owner, other]);
    await db.query("select set_config('test.user_id', $1, false)", [viewer]);
    await db.exec('set role authenticated');
    assert.deepEqual((await db.query('select id from public.fixture')).rows, [{ id: viewer }]);
  }
  await first.exec('reset role; revoke select on public.fixture from authenticated; set role authenticated;');
  await assert.rejects(first.query('select id from public.fixture'), { code: '42501' });
  assert.deepEqual((await second.query('select id from public.fixture')).rows, [{ id: other }]);
  assert.match(readMigration('20260407000000_fix_body_measurements_rls.sql'), /body_measurements_select_own/);
});
