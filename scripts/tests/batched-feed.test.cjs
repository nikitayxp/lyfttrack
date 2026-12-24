const assert=require('node:assert/strict');
const {test}=require('node:test');
const loadSource=require('./load-source.cjs');
function setup(authors=20, failRecords=false, recordGate) {
 const calls=[]; const rpc=[];
 const workouts=Array.from({length:20},(_,i)=>({id:`w${i}`,user_id:`u${i%authors}`,name:'Workout',start_time:'2026-10-19T10:00:00Z',end_time:'2026-10-19T11:00:00Z'}));
 const sets=workouts.map(w=>({id:`s${w.id}`,workout_id:w.id,exercise_id:'e',weight:120,reps:5,set_number:1,exercises:{id:'e',name:'Squat'}}));
 const supabase={rpc:async(name,args)=>{rpc.push({name,args});if(name==='workout_record_summaries'&&recordGate)await recordGate;if(failRecords&&name==='workout_record_summaries')return {data:null,error:{message:'offline'}};return {error:null,data:name==='workout_record_summaries'?workouts.map(w=>({workout_id:w.id,exercise_id:'e',has_history:true,best_weight:100,best_e1rm:116.66666666666667})):[]};},from(table){
  const call={table,cursor:'',range:[0,999],filters:[]};
  const q={select(){return q;},eq(){return q;},not(){return q;},or(){return q;},in(key,ids){call.filters.push(r=>ids.includes(r[key]));return q;},gt(key,value){call.cursor=value;return q;},order(){return q;},range(a,b){call.range=[a,b];return q;},then(resolve,reject){calls.push(call);const rows=(table==='workouts'?workouts:table==='sets'?sets:table==='friends'?Array.from({length:Math.max(0,authors-1)},(_,i)=>({id:`f${i}`,user_low_id:'u0',user_high_id:`u${i+1}`})):[]).filter(r=>r.id>call.cursor&&call.filters.every(f=>f(r))).sort((a,b)=>a.id.localeCompare(b.id));return Promise.resolve({data:rows.slice(...[call.range[0],call.range[1]+1]),error:null}).then(resolve,reject);}};return q;
 }};
 const service=loadSource({'@/services/supabase':{supabase},'@/services/authUserService':{getAuthenticatedUserOrThrow:async()=>({id:'u0'}),getSessionUserOrThrow:async()=>({id:'u0'})}})('app/src/services/workoutService.ts');
 return {service,calls,rpc,workouts,supabase};
}
test('feed records use one batch regardless of author count and preserve result',async()=>{
 for(const count of [1,5,20]) {const {service,calls,rpc}=setup(count);const feed=await service.getFeedWorkouts();assert.equal(feed.length,20);assert.ok(feed.every(w=>w.prCount===1));assert.equal(calls.length+rpc.length,8);assert.equal(rpc.filter(c=>c.name==='workout_record_summaries').length,1);assert.equal(calls.filter(c=>c.table==='workouts').length,1);assert.equal(rpc.filter(c=>c.name==='latest_workout_comments').length,1);}
});

test('record enrichment failure keeps the feed with an unknown count',async()=>{
 const {service}=setup(20,true);const feed=await service.getFeedWorkouts();assert.equal(feed.length,20);assert.ok(feed.every(row=>row.prCount===null));
});

test('the feed returns totals while the original batch of records is still pending', async () => {
 let finishRecords;
 const recordGate = new Promise(resolve => { finishRecords = resolve; });
 const { service, calls, rpc } = setup(20, false, recordGate);
 let page;
 const loading = service.getFeedWorkoutPage(0, 20).then(result => { page = result; });
 try {
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(page, 'the card page waited for record summaries');
  assert.equal(page.workouts.length, 20);
  assert.ok(page.workouts.every(card => card.totalSets === 1 && card.totalVolume === 600 && card.prCount === null));
  assert.equal(rpc.filter(call => call.name === 'workout_record_summaries').length, 1);
 } finally {
  finishRecords();
  await loading;
 }
 const counts = await page.recordCounts;
 assert.ok(page.workouts.every(card => counts.get(card.id) === 1));
 assert.equal(rpc.filter(call => call.name === 'workout_record_summaries').length, 1);
 assert.equal(calls.filter(call => call.table === 'workouts').length, 1);
});

test('a page without comments skips the preview request', async () => {
 const { service, workouts, rpc } = setup();
 for (const row of workouts) row.workout_comments = [{ count: 0 }];
 const page = await service.getFeedWorkoutPage();
 assert.equal(rpc.some(call => call.name === 'latest_workout_comments'), false);
 assert.equal(await page.commentPreviews, null);
});

test('cards do not wait for previews and only positive or unknown counts need a lookup', async () => {
 const { service, workouts, supabase } = setup();
 for (const row of workouts) row.workout_comments = [{ count: 0 }];
 workouts[0].workout_comments = [{ count: 2 }];
 workouts[1].workout_comments = [{ count: null }];
 const rpc = supabase.rpc;
 let requested;
 const { promise, resolve } = Promise.withResolvers();
 supabase.rpc = (name, args) => {
  if (name !== 'latest_workout_comments') return rpc(name, args);
  requested = args.p_workout_ids;
  return promise;
 };
 let page;
 const loading = service.getFeedWorkoutPage().then(result => { page = result; });
 try {
  await new Promise(done => setImmediate(done));
  assert.equal(page?.workouts.length, 20);
  assert.deepEqual(requested, ['w0', 'w1']);
  assert.equal(page.workouts[0].commentsCountUnknown, false);
  assert.equal(page.workouts[1].commentsCountUnknown, true);
 } finally {
  resolve({ data: [{ workout_id: 'w0', author: 'Ana', content: 'Boa!' }], error: null });
  await loading;
 }
 const previews = await page.commentPreviews;
 assert.deepEqual({ ...previews.get('w0') }, { author: 'Ana', content: 'Boa!' });
 const [card] = await service.getFeedWorkouts();
 assert.deepEqual(card.latest_comment, previews.get('w0'));
 assert.equal(card.prCount, 1);
});

test('a failed preview request keeps cards and records available', async () => {
 const { service, supabase } = setup();
 const rpc = supabase.rpc;
 supabase.rpc = async (name, args) => {
  if (name === 'latest_workout_comments') throw new Error('offline');
  return rpc(name, args);
 };
 const page = await service.getFeedWorkoutPage();
 assert.equal(page.workouts.length, 20);
 assert.equal(await page.commentPreviews, null);
 assert.equal((await page.recordCounts).get('w0'), 1);
});
