const assert=require('node:assert/strict');
const {sessionMetrics,aggregate}=require('./review/trends-metrics');
function fixture(id,parts){let t=0;const origin=Date.parse('2026-10-30T00:00:00Z');const iso=n=>new Date(origin+n*1000).toISOString();const events=[];
 for(const [name,seconds,gap=0] of parts){t+=gap;events.push({application:name||'Unknown',service:null,source:'native',start_time:iso(t),end_time:iso(t+seconds),duration_seconds:seconds});t+=seconds;}
 return {session:{id,start_time:iso(0),end_time:iso(t),purpose:'test',purpose_category:'task',status:'completed'},events};}
const item=(parts)=>fixture('one',parts);
let m=sessionMetrics(item([['A',30],['B',30],['A',30],['B',30]]));
assert.equal(m.transitions.get('["A","B"]').count,2);assert.equal(m.transitions.get('["B","A"]').count,1);
for(const parts of [[['A',29],['B',30]],[['A',30],['B',29]],[['A',30],['B',30,5.001]],[['A',30],['C',1],['B',30]],[['A',30],[null,1],['B',30]]])assert.equal(sessionMetrics(item(parts)).transitions.size,0,JSON.stringify(parts));
assert.equal(sessionMetrics(item([['A',30],['B',30,5]])).transitions.size,1);
m=sessionMetrics(item([['A',15],['A',15,5],['B',30]]));assert.equal(m.apps.get('A'),30);assert.equal(m.transitions.size,1); // no gap time counted
const overlap=item([['A',60]]);overlap.events.push({...overlap.events[0]});assert.equal(sessionMetrics(overlap).apps.get('A'),60);
const uncertain=item([['A',60]]);uncertain.events[0].duration_seconds=20;assert.equal(sessionMetrics(uncertain).apps.size,0);
const repeat=i=>fixture(String(i),[['A',30],['B',30],['A',30],['B',30]]);
let rows=[repeat(1),repeat(2),repeat(3),fixture('4',[['A',120]]),fixture('5',[['A',120]]),fixture('6',[['A',120]])];
let a=aggregate(rows);assert.equal(a.transitionDenominator,6);assert.equal(a.transitions[0].ratio,.5);assert.equal(a.transitions.find(r=>r.names.join('')==='AB').count,6);assert.equal(a.transitions[0].sessions.length,3);
assert.equal(aggregate([...rows,fixture('7',[['A',120]])]).transitions.length,0); // 3/7 fails 50%
assert.equal(aggregate(rows.slice(0,4)).apps.length,0); // target <5
assert.equal(aggregate([repeat(1),repeat(2),...rows.slice(3)]).transitions.length,0); // <3 appearances
a=aggregate([...rows,fixture('short',[['C',1]]),fixture('empty',[])]);assert.equal(a.appDenominator,7);assert.equal(a.transitionDenominator,6);
const service=item([['chrome.exe',30],['A',30]]);service.events[0].service='YouTube';assert.ok(sessionMetrics(service).apps.has('YouTube'));assert.ok(!sessionMetrics(service).apps.has('chrome.exe'));
console.log('Trends metrics passed: repeated counts, separate zero-inclusive denominators, 5/3/50% boundaries, 30s/5s barriers, service identity, overlap and uncertain time.');

const {reflectionContrast}=require('./review/trends-metrics');
const contrastCases=Array.from({length:6},(_,i)=>({...fixture('contrast-'+i,[[i<3?'A':'B',60]]),result:{result_level:i<3?'completed':'partially_completed'}}));
const comparison=reflectionContrast(contrastCases);
assert.deepEqual(comparison.counts,[3,0]);assert.deepEqual(comparison.totals,[3,3]);
assert.equal(reflectionContrast(contrastCases.slice(0,5)),null);
assert.equal(reflectionContrast(contrastCases.map(x=>({...x,result:null}))),null);
assert.equal(reflectionContrast(contrastCases.map(x=>({...x,events:contrastCases[0].events}))),null);
assert.equal(comparison.examples[0].length,2);assert.equal(comparison.examples[1].length,2);assert.equal(comparison.examples[0][0].item.session.id,"contrast-0");

const switchCases=Array.from({length:6},(_,i)=>({...fixture('switch-'+i,i<3?[['A',60],['B',60]]:[['B',60],['A',60]]),result:{result_level:i<3?'completed':'partially_completed'}}));
assert.equal(reflectionContrast(switchCases),null);
const switchContrast=reflectionContrast(switchCases,'transition');
assert.deepEqual(switchContrast.totals,[3,3]);assert.equal(switchContrast.difference,1);
assert.equal(reflectionContrast(switchCases.map(x=>({...x,events:[]})),'transition'),null);

const boundaryCases=Array.from({length:20},(_,i)=>({...fixture('boundary-'+i,[[i<9||(i>=10&&i<16)?'A':'B',60]]),result:{result_level:i<10?'completed':'partially_completed'}}));
const boundary=reflectionContrast(boundaryCases);
assert.ok(boundary);assert.deepEqual(boundary.totals,[10,10]);
assert.ok(boundary.examples.every(group=>new Set(group.map(e=>e.observed)).size===2));

// A large number of empty sessions must not make a small valid sample look reliable.
const sparse=[repeat(1),repeat(2),repeat(3),...Array.from({length:12},(_,i)=>fixture('empty-'+i,[]))];
assert.equal(aggregate(sparse).apps.length,0);
assert.equal(aggregate(sparse).transitions.length,0);
assert.equal(aggregate(sparse).appDenominator,3);
