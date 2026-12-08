const { createTestDatabase } = require('./database-fixture.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createClient } = require('@supabase/supabase-js');
const createSourceLoader = require('./load-source.cjs');

async function setup(t, activity = []) {
  const db = await createTestDatabase(t);
  await db.exec('create table candidates(id text,username text,full_name text,avatar_url text)');
  for(const [id,username,name] of [
    ['literal-underscore','test_athlete',null],
    ['wildcard-underscore','testXathlete',null],
    ['literal-percent','percent','100% Athlete'],
    ['wildcard-percent','decoy','100 Fast Athlete'],
    ['literal-backslash','path','Path\\Athlete'],
    ['delimiters','delimiter','Mixed Name'],
  ]) await db.query('insert into candidates values ($1,$2,$3,null)',[id,username,name]);
  const requests=[];
  const client=createClient('https://search.example.test','public-key',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:async input=>{
      const url=new URL(String(input));
      const table=url.pathname.split('/').pop();
      requests.push(url);
      let rows=[];
      if(['profiles','profile_cards'].includes(table)) {
        const filter=url.searchParams.get('or');
        if (filter) {
          const match=filter.match(/^\(username\.ilike\.(.*),full_name\.ilike\.(.*)\)$/);
          assert.ok(match,'search must keep exactly two value-bound filters');
          rows=(await db.query('select * from candidates where username ilike $1 or full_name ilike $2 order by username',[match[1].replace(/\*/g,'%'),match[2].replace(/\*/g,'%')])).rows;
        } else {
          rows=(await db.query('select * from candidates order by username')).rows;
        }
        const limit=url.searchParams.get('limit');
        if (limit) rows=rows.slice(0,Number(limit));
      }
      if (table==='recent_candidate_activity') rows=activity.map(user_id=>({user_id}));
      return new Response(JSON.stringify(rows),{headers:{'Content-Type':'application/json'}});
    }}
  });
  const service=createSourceLoader({
    '@/services/supabase':{supabase:client},
    '@/services/authUserService':{getAuthenticatedUserOrThrow:async()=>({id:'viewer'}),getSessionUserOrThrow:async()=>({id:'viewer'})},
  })('app/src/services/socialService.ts');
  return {service,requests};
}

for(const method of ['searchUsers','getActiveUsers']) {
  test(`${method} preserves underscores percent and backslash as literal search characters`,async t=>{
    const {service}=await setup(t);
    for(const [query,expected] of [
      ['test_athlete',['literal-underscore']],
      ['100%',['literal-percent']],
      ['Path\\Athlete',['literal-backslash']],
      ['  test_athlete  ',['literal-underscore']],
      ['Mixed,(Name)',['delimiters']],
    ]) assert.deepEqual((await service[method](query)).map(row=>row.id),expected,query);
  });
}

test('minimum input length is checked before LIKE escaping expands the query',async t=>{
  const {service,requests}=await setup(t);
  for(const query of ['', ' ', '_', '%', '\\', 'a']) assert.deepEqual(Array.from(await service.searchUsers(query)),[]);
  assert.equal(requests.length,0);
  assert.deepEqual(Array.from(await service.getActiveUsers('  ')),[]);
  assert.deepEqual(Array.from(await service.getActiveUsers(' ( , ) ')),[]);
  assert.equal(requests.length,0);
});

test('the PostgREST asterisk wildcard alias is refused before making a request',async t=>{
  const {service,requests}=await setup(t);
  for(const method of ['searchUsers','getActiveUsers']) {
    for(const query of ['*','**','test*athlete']) assert.deepEqual(Array.from(await service[method](query)),[]);
  }
  assert.equal(requests.length,0);
});

test('social and athlete card reads keep distinct limits and activity ordering', async t => {
  const { service, requests } = await setup(t, ['literal-percent']);
  assert.deepEqual(Array.from(await service.searchUsers('Athlete'), row => row.id), [
    'wildcard-percent', 'literal-backslash', 'literal-percent', 'wildcard-underscore', 'literal-underscore',
  ]);
  assert.equal(requests.some(url => url.pathname.endsWith('/recent_candidate_activity')), false);
  assert.deepEqual(Array.from(await service.getActiveUsers('Athlete'), row => row.id), [
    'literal-percent', 'wildcard-percent', 'literal-backslash', 'literal-underscore', 'wildcard-underscore',
  ]);
  assert.deepEqual(Array.from(await service.getAllAthletes(4), row => row.id), [
    'literal-percent', 'wildcard-percent', 'delimiters', 'literal-backslash',
  ]);
  const cardReads = requests.filter(url => url.pathname.endsWith('/profile_cards'));
  assert.deepEqual(cardReads.map(url => url.searchParams.get('limit')), ['20', null, '4']);
  assert.ok(cardReads.every(url => url.searchParams.get('select') === 'id,username,full_name,avatar_url'));
});
