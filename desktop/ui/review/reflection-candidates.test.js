const durationFormatter=require('./duration-format');
const assert=require('node:assert/strict');
const {detect}=require('./reflection-candidates');
function fixture(parts){let t=0;const rows=parts.map(([key,n])=>{const r={key,start:t,end:t+n};t+=n;return r;});return {rows,duration:t};}
function run(parts){const f=fixture(parts);return detect(f.rows,f.duration);}
const research=run(Array.from({length:16},(_,i)=>[i%2?'Browser':'Code',120]));
assert.equal(research.find(c=>c.type==='切り替え').score,14);
assert.equal(research.find(c=>c.type==='繰り返し利用').score,8);
assert.equal(research.length,2);
assert.equal(run([['Code',300],['Chrome',10],['Code',300],['Chrome',60],['Code',300]]).some(c=>c.type==='繰り返し利用'),false);
assert.equal(run([['Code',600],['Chrome',600],['Code',600],['Chrome',600],['Code',600]]).length,2);
assert.equal(run([['Code',1199]]).length,0);
assert.equal(run([['Code',1200]])[0].score,1200);
assert.equal(run([['Code',300]]).length,0);
const all=run([['YouTube',600],...Array.from({length:16},(_,i)=>[i%2?'Browser':'Code',120]),['YouTube',1200]]);
assert.equal(all.length,3);
assert.equal(all[0].summary,'YouTube：合計30分・2回');
console.log('Candidate checks passed: half-open boundary, brief interruption, cross-type coexistence, time threshold, short session, three candidates.');
const fs=require('node:fs'),vm=require('node:vm');
const elements=new Map();
function element(){return {hidden:false,value:'',textContent:'',children:[],append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},focus(){}};}
const document={getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},createElement:element};
document.getElementById('scenario').value='all';
const storage=new Map();
const context=vm.createContext({document,OffTrackerDuration:durationFormatter,ReflectionCandidates:{detect},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},confirm:()=>true});
const html=fs.readFileSync(__dirname+'/reflection-usability.html','utf8');
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],context);
const get=id=>document.getElementById(id);
assert.equal(get('candidates').children.length,3);
assert.equal(get('detail').hidden,true);
get('memo').value='授業とそれ以外に使った';get('next').value='授業の後はノートを開く';
get('candidates').children[0].children[1].onclick();
assert.equal(get('detail').hidden,false);
get('generic').onclick();
assert.equal(get('question').textContent,'記録を見て意外だったことはありますか？');
get('candidates').children[1].children[1].onclick();
assert.equal(get('memo').value,'授業とそれ以外に使った');
assert.equal(storage.size,0);
get('save').onclick();assert.equal(get('editor').hidden,true);
get('edit').onclick();get('memo').value='キャンセルする内容';get('cancel').onclick();
assert.equal(get('memo').value,'授業とそれ以外に使った');
vm.runInContext('load()',context);assert.equal(get('memo').value,'授業とそれ以外に使った');
get('edit').onclick();get('memo').value='保持する入力';
context.localStorage.setItem=()=>{throw Error('storage unavailable')};get('save').onclick();
assert.equal(get('editor').hidden,false);assert.equal(get('memo').value,'保持する入力');
assert.match(get('status').textContent,/保存できません/);
console.log('Interaction checks passed: collapsed details, prompt return, memo retention, explicit save, edit/cancel, reload, storage failure.');

const switches=all.find(c=>c.type==='切り替え');
assert.equal(switches.transitions.length,switches.score);
assert.deepEqual(switches.transitions[0],{at:600,from:'YouTube',to:'Code'});
assert.equal(switches.transitions.at(-1).at,2280);
assert.ok(switches.transitions.every(t=>t.at>=switches.start && t.at<switches.start+1800));
assert.equal(research.find(c=>c.type==='切り替え').transitions.length,14);
vm.runInContext('load()',context);
get('candidates').children[1].children[1].onclick();
assert.equal(get('detailRows').children.length,15);
assert.equal(get('detailRows').children[0].textContent,'1. 14:10:00 YouTube → VS Code');
assert.equal(get('detailRows').children[14].textContent,'15. 14:38:00 ブラウザ → VS Code');
console.log('Evidence checks passed: count equals rendered transitions, start boundary includes source, end boundary excluded.');


for(const [seconds,label] of [[0,'0秒'],[30,'30秒'],[90,'1分30秒'],[970,'16分10秒'],[1800,'30分'],[3665,'1時間1分5秒']]) assert.equal(durationFormatter.formatDuration(seconds),label);
vm.runInContext("el('scenario').value='brief';load()",context);
assert.equal(get('summary').textContent,'記録時間 16分10秒・5区間');
console.log('Duration checks passed: requested examples and fractional-minute regression.');

const {fromSession}=require('./reflection-candidates');
const start='2026-10-29T00:00:00Z';
const session={start_time:start,end_time:'2026-10-29T00:30:00Z'};
const native={start_time:start,end_time:session.end_time,duration_seconds:1800,source:'native',application:'msedge.exe',application_display:'Microsoft Edge'};
const browser={...native,source:'browser',service:'YouTube'};
let normalized=fromSession(session,[native,browser,browser]);
assert.equal(normalized.records.reduce((n,r)=>n+r.end-r.start,0),1800);
assert.equal(normalized.records[0].key,'YouTube');
assert.equal(detect(normalized.records,normalized.duration)[0].score,1800);
assert.deepEqual(fromSession(session,[]).records,[]);
normalized=fromSession(session,[{...native,application:'Unknown',application_display:null}]);
assert.equal(detect(normalized.records,normalized.duration).length,0);
normalized=fromSession(session,[{...native,duration_seconds:300}]);
assert.equal(normalized.excluded,1);
assert.equal(normalized.records.length,1);
assert.equal(normalized.records[0].key,null);
assert.equal(detect(normalized.records,normalized.duration).length,0);
console.log('Persisted-event adapter checks passed: overlap, unknown, empty, legacy gaps.');

// Ambiguous time is a barrier, not evidence that the user returned to an app.
assert.equal(run([['Code',60],['Browser',60],[null,10],['Code',60],['Browser',60],['Code',60]]).some(c=>c.type==='繰り返し利用'),false);
const at=n=>new Date(Date.parse(start)+n*1000).toISOString();
const event=(key,a,b,seconds=b-a)=>({application:key,application_display:key,source:'native',start_time:at(a),end_time:at(b),duration_seconds:seconds});
normalized=fromSession({...session,end_time:at(360)},[event('Code',0,60),event('Browser',60,120),event('Unknown',120,130,1),event('Code',130,190),event('Browser',190,250),event('Code',250,310)]);
assert.equal(detect(normalized.records,normalized.duration).some(c=>c.type==='繰り返し利用'),false);
normalized=fromSession({...session,end_time:at(1800)},[event('Code',0,1800),event('Code',50,300),event('Code',350,500)]);
const nested=detect(normalized.records,normalized.duration);
assert.equal(nested.length,1);assert.equal(nested[0].score,1800);assert.equal(nested[0].rows.length,1);
const rawResearch=Array.from({length:16},(_,i)=>event(i%2?'Browser':'Code',i*120,(i+1)*120));
normalized=fromSession({...session,end_time:at(1920)},rawResearch);
assert.equal(detect(normalized.records,normalized.duration).find(c=>c.type==='切り替え').score,14);
console.log('Production sequence checks passed: ambiguous barrier, nested visits counted once, persisted 30-minute boundary.');

normalized=fromSession({...session,end_time:at(1202)},[event('Code',0,600),event('Unknown',600,602),event('Code',602,1202)]);
const shortUnknown=detect(normalized.records,normalized.duration);
assert.equal(shortUnknown.length,1);
assert.equal(shortUnknown[0].score,1200);
assert.equal(shortUnknown[0].rows.length,2);
assert.equal(normalized.records[1].key,null);
console.log('Short unknown barrier check passed: two visits, 1200 recorded seconds, no invented transitions.');

// A known app's subsecond record must not become an unknown interruption.
normalized=fromSession({...session,end_time:at(1202)},[event('Code',0,0.5,0),event('Code',0.5,600.8,600),event('Code',602,1202,600)]);
let precise=detect(normalized.records,normalized.duration);
assert.equal(precise[0].score,1200);assert.equal(precise[0].rows.length,1);
assert.equal(normalized.records[0].seconds,600);
// Truncate each normalized interval, not the floating-point sum or the intervening gap.
normalized=fromSession({...session,end_time:at(1201)},[event('Code',0,600.6,600),event('Code',601,1200.8,599)]);
assert.equal(detect(normalized.records,normalized.duration).length,0);
console.log('Integer duration checks passed: known subsecond continuity, per-interval truncation, gap excluded.');
normalized=fromSession({...session,end_time:at(4)},[event('Code',0,2.9,2),event('Code',1,3.9,2)]);
assert.equal(normalized.records.length,1);assert.equal(normalized.records[0].seconds,3);
console.log('Fractional overlap check passed: union before truncation, no double count.');

{
  const {endingBrowserSwitch} = require('./reflection-candidates');
  const rows = [
    {key:'Word',start:0,end:60,seconds:60,browser:false},
    {key:'Edge',start:61,end:120,seconds:59,browser:true},
  ];
  const candidate = endingBrowserSwitch(rows,122);
  assert.deepEqual(candidate.rows,rows);
  assert.equal(candidate.summary,'Word → Edge');
  assert.equal(candidate.question,undefined);
  assert.equal(endingBrowserSwitch(rows,140),null);
  assert.equal(endingBrowserSwitch([...rows,{key:'Word',start:120,end:180,seconds:60,browser:false}],180),null);
  assert.equal(endingBrowserSwitch([rows[0],{...rows[1],start:80}],120),null);
  assert.equal(endingBrowserSwitch([rows[0],{...rows[1],key:null}],120),null);
}
