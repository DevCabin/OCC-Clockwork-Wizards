const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function compile(path, globals = {}) {
  const exports = {};
  const js = ts.transpileModule(fs.readFileSync(new URL('file://' + __dirname + '/../' + path), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }, reportDiagnostics: true,
  });
  assert.deepEqual(js.diagnostics, []);
  vm.runInNewContext(js.outputText, {exports, ...globals});
  return exports;
}
const week = compile('lib/candidateWeek.ts');
const sat = '2026-12-05T13:00:00Z', mon = '2026-12-07T13:00:00Z';
test('scheduled Saturday and Monday use the same candidates, including year rollover', () => {
  assert.equal(week.scheduledCandidateWeek(new Date(sat)), '2026-11-29');
  assert.equal(week.scheduledCandidateWeek(new Date(mon)), '2026-11-29');
  assert.equal(week.scheduledCandidateWeek(new Date('2027-01-02T13:00:00Z')), '2026-12-27');
  assert.equal(week.scheduledCandidateWeek(new Date('2027-01-04T13:00:00Z')), '2026-12-27');
});
test('manual and admin jobs keep the current Sunday by default; valid overrides are checked', () => {
  assert.equal(week.resolveCandidateWeek(undefined, new Date(mon)), '2026-12-06');
  assert.equal(week.resolveCandidateWeek('2026-11-29'), '2026-11-29');
  for (const value of [null, 42, '2026-02-30', '2026-12-05', '2026-11-29 ']) assert.equal(week.resolveCandidateWeek(value), null);
});
function route(when, { wrongWeek = false, discoveryErrors = [] } = {}) {
  const calls = [];
  const api = compile('app/api/cron/orchestrator/route.ts', {
    process: {env: {CRON_SECRET: 'test', SELF_BASE_URL: 'https://fixture.invalid'}},
    Date: class extends Date { constructor(...args){ super(...(args.length ? args : [when])); }},
    console: {info(){}, error(){}},
    require(id) {
      if(id==='next/server') return {NextResponse:{json:(body,init)=>({body,status:init?.status??200})}};
      if(id.endsWith('candidateWeek')) return week;
      return {isAuthorizedCronRequest:(header, secret)=> header==='Bearer '+secret};
    },
    fetch(url,options){
      const body=JSON.parse(options.body); calls.push({url,body});
      return Promise.resolve(new Response(JSON.stringify({success:true, weekStartDate:wrongWeek?'2026-12-06':body.weekStartDate, errors:discoveryErrors})));
    }
  });
  return {calls, run: () => api.GET({headers:{get:()=> 'Bearer test'}})};
}
test('cron sends the exact shared key, while prep stays unchanged', async()=>{
 const saturday=route(sat), monday=route(mon);
 for(const r of [saturday,monday]){
   assert.equal((await r.run()).status,200);
   assert.deepEqual(r.calls[0].body,{});
   assert.equal(r.calls[1].body.weekStartDate,'2026-11-29');
 }
 assert.match(saturday.calls[1].url,/weekly-discovery$/);
 assert.match(monday.calls[1].url,/generate-weekly-posts$/);
 assert.equal(monday.calls[1].body.stagger,true);
});
test('mismatched week and discovery failure cannot look green', async()=>{
 assert.equal((await route(mon,{wrongWeek:true}).run()).status,502);
 assert.equal((await route(sat,{discoveryErrors:['write failed']}).run()).status,502);
});
