const assert = require('node:assert/strict');
const test = require('node:test');
const { buildTimeline, classifyLocally, assess } = require('./review/reflection-analysis');

const origin = Date.parse('2026-11-29T00:00:00Z');
const iso = offset => new Date(origin + offset).toISOString();
const session = (end = 10000) => ({
  id: 'test-session', start_time: iso(0), end_time: iso(end), purpose: 'Wordでレポートを書く'
});
const event = (start, end, application = 'WINWORD.EXE', extra = {}) => ({
  session_id: 'test-session', start_time: iso(start), end_time: iso(end),
  application, source: 'native', duration_seconds: Math.floor((end - start) / 1000), ...extra
});

function run(events, corrections = new Map(), current = session()) {
  const timeline = buildTimeline(current, events);
  return { timeline, decision: assess(timeline, classifyLocally(current.purpose, timeline.segments), corrections) };
}

test('millisecond time boundaries, gaps and repeated app visits are preserved', () => {
  const { timeline } = run([event(0, 400), event(500, 700, 'Notepad'), event(700, 1000)]);
  assert.deepEqual(timeline.segments.map(row => [row.kind, row.startOffsetMs, row.endOffsetMs]), [
    ['record', 0, 400], ['gap', 400, 500], ['record', 500, 700], ['record', 700, 1000], ['gap', 1000, 10000]
  ]);
});

test('duplicate events are counted once and equal-priority conflicting apps are unknown', () => {
  const { timeline, decision } = run([event(0, 7000), event(0, 7000), event(6000, 8000, 'Notepad')]);
  assert.equal(decision.recorded, 7000);
  assert.deepEqual(timeline.segments.map(row => [row.kind, row.startOffsetMs, row.endOffsetMs]), [
    ['record', 0, 6000], ['unknown', 6000, 7000], ['record', 7000, 8000], ['gap', 8000, 10000]
  ]);
});

test('known browser service refines compatible browser observation without double counting', () => {
  const { timeline } = run([event(0, 10000, 'chrome.exe'), event(2000, 6000, 'chrome.exe', { service: 'YouTube' })]);
  assert.deepEqual(timeline.segments.map(row => row.label), ['chrome.exe', 'YouTube', 'chrome.exe']);
});

test('unplaceable events hold the overall decision regardless of other records', () => {
  const { timeline, decision } = run([event(0, 10000), event(500, 700, 'Other', { end_time: null })]);
  assert.equal(timeline.unplaced, 1);
  assert.equal(decision.code, 'unknown');
});

test('zero-duration session renders no timeline, while empty valid session renders a gap', () => {
  assert.equal(run([], new Map(), session(0)).timeline.segments.length, 0);
  assert.equal(run([]).timeline.segments[0].kind, 'gap');
});

test('thresholds use all elapsed time and exact percentages', () => {
  assert.equal(run([event(0, 6999)]).decision.code, 'unknown');
  assert.equal(run([event(0, 7000)]).decision.code, 'aligned');
  assert.equal(run([event(0, 7001)]).decision.code, 'aligned');
  assert.match(run([event(0, 5999)]).decision.limitation, /記録が足りません/);
  assert.doesNotMatch(run([event(0, 6000)]).decision.limitation, /記録が足りません/);
});

test('mixed assessment requires both sides at 20% and total evidence at 80%', () => {
  function decision(relatedLength, unrelatedLength) {
    const end = relatedLength + unrelatedLength;
    return run([
      event(0, relatedLength),
      event(relatedLength, end, 'Notepad')
    ], new Map([[String(relatedLength), 'unrelated']])).decision.code;
  }

  assert.equal(decision(6000, 1999), 'unknown');
  assert.equal(decision(6000, 2000), 'mixed');
  assert.equal(decision(6000, 2001), 'mixed');
  assert.equal(decision(1999, 6001), 'unknown');
  assert.equal(decision(2000, 6000), 'mixed');
  assert.equal(decision(2001, 5999), 'mixed');
  assert.equal(decision(4000, 3999), 'unknown');
  assert.equal(decision(4000, 4000), 'mixed');
  assert.equal(decision(4000, 4001), 'mixed');
  assert.equal(decision(7000, 2000), 'aligned');
  assert.equal(decision(2000, 7000), 'possibly_unrelated');
});

test('clearing a temporary answer restores the original local inference', () => {
  const { timeline } = run([event(0, 10000)]);
  const local = classifyLocally(session().purpose, timeline.segments);
  const baseline = assess(timeline, local);
  const corrections = new Map();

  for (const answer of ['related', 'unrelated', 'mixed', 'unknown']) {
    corrections.set('0', answer);
    assert.deepEqual(assess(timeline, local, corrections).relations.get('0'), {
      relation: answer, corrected: true
    });
  }

  corrections.delete('0');
  assert.deepEqual(assess(timeline, local, corrections), baseline);
  assert.deepEqual(baseline.relations.get('0'), { relation: 'possibly_related', corrected: false });
});

test('unrelated and mixed use explicit correction; independently entered feeling is outside the calculation', () => {
  const data = [event(0, 6000), event(6000, 8000, 'Chrome'), event(8000, 10000, 'PowerPoint')];
  assert.equal(run(data).decision.code, 'unknown');
  assert.equal(run(data, new Map([['6000', 'unrelated']])).decision.code, 'mixed');
  assert.equal(run(data, new Map([['0', 'mixed'], ['6000', 'unrelated']])).decision.code, 'unknown');
  assert.equal(run([event(0, 7000, 'Chrome')], new Map([['0', 'unrelated']])).decision.code, 'possibly_unrelated');
  assert.equal(run([event(0, 6999, 'Chrome')], new Map([['0', 'unrelated']])).decision.code, 'unknown');
});

test('ambiguous goals and diverse uses do not imply relevance from the app alone', () => {
  assert.equal(run([event(0, 10000)], new Map(), { ...session(), purpose: '作業する' }).decision.code, 'unknown');
  const youtube = event(0, 10000, 'chrome.exe', { service: 'YouTube' });
  assert.equal(run([youtube], new Map(), { ...session(), purpose: 'YouTubeで英語の授業動画を視聴する' }).decision.code, 'unknown');
  assert.equal(run([youtube], new Map(), { ...session(), purpose: 'YouTubeで好きな動画を楽しむ' }).decision.code, 'aligned');
});

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const analysis = require('./review/reflection-analysis');
const duration = require('./review/duration-format');

function createElement() {
  return {
    children: [], style: {}, hidden: true, textContent: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute() {}, addEventListener(name, fn) { this[name] = fn; }, focus() {}
  };
}

function render(session, timeline) {
  const nodes = new Map();
  const panel = {
    ownerDocument: { createElement },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, createElement());
      return nodes.get(selector);
    }
  };
  const context = vm.createContext({
    OffTrackerReflectionAnalysis: analysis,
    OffTrackerDuration: duration
  });
  const source = fs.readFileSync(path.join(__dirname, 'review/reflection-analysis-panel.js'), 'utf8');
  vm.runInContext(source, context);
  context.OffTrackerReflectionPanel.mount(panel, session, [], { editable: false, timeline });
  return nodes;
}

test('directly labelled totals aggregate repeated records and preserve chronological intervals', () => {
  const session = { id: 'session', purpose: 'プログラミング' };
  const visits = [
    ['record', 'VS Code', 60], ['gap', null, 10], ['record', 'Chrome', 30],
    ['record', 'Word', 20], ['record', 'Excel', 20], ['record', 'Teams', 20],
    ['record', 'YouTube', 20], ['unknown', null, 10], ['record', 'VS Code', 30]
  ];
  let elapsed = 0;
  const segments = visits.map(([kind, label, seconds]) => {
    const startOffsetMs = elapsed;
    elapsed += seconds * 1000;
    return { id: String(startOffsetMs), kind, label, startOffsetMs, endOffsetMs: elapsed };
  });
  const nodes = render(session, { segments, startMs: 0, durationMs: elapsed, unplaced: 0, invalidAxis: false });
  const band = nodes.get('[data-analysis-band]');
  const legend = nodes.get('[data-analysis-band-key]');
  assert.equal(band.hidden, false); assert.equal(band.children.length, 8);
  assert.equal(legend.hidden, false);
  assert.equal(legend.children.length, 8);
  const first = legend.children[0];
  assert.equal(first.children[0].children[0].textContent, 'VS Code');
  assert.equal(first.children[0].children[1].textContent, '1分30秒');
  assert.equal(first.children[1].children[0].style.width, (90000 / elapsed * 100) + '%');
  assert.equal(nodes.has('[data-analysis-note]'), false);
  assert.match(nodes.get('[data-analysis-time]').textContent, /経過/);
  assert.ok(legend.children.some(item => item.children[1].children[0].className.includes('analysis-gap')));
  assert.ok(legend.children.some(item => item.children[1].children[0].className.includes('analysis-unknown')));
  const intervalList = nodes.get('[data-analysis-list]').children[0];
  assert.match(intervalList.children[0].children[0].children[0].children[1].textContent, /VS Code/);
  assert.equal(nodes.get('[data-analysis-list]').children.length, 2);
  assert.equal(intervalList.children.length, segments.length);
  assert.match(intervalList.children[1].children[0].children[0].children[1].textContent, /記録のない区間/);
  assert.match(intervalList.children[1].children[0].children[1].textContent, /:\d\d〜/);
});

test('invalid timeline leaves both the band and its legend hidden', () => {
  const nodes = render({ purpose: 'プログラミング' }, { segments: [], durationMs: 0, invalidAxis: true, unplaced: 0 });
  assert.equal(nodes.get('[data-analysis-band]').hidden, true);
  assert.equal(nodes.get('[data-analysis-band-key]').hidden, true);
  assert.equal(nodes.get('[data-analysis-time]').textContent, '経過時間を確定できません。自分の実感をもとに振り返れます。');
  assert.equal(nodes.has('[data-analysis-note]'), false);
});

test('long records have bounded lanes and ten chronological intervals per page', () => {
  const segments = Array.from({length: 123}, (_,i)=>({id:String(i), kind:'record', label:'App '+(i%12), startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
  const nodes=render({purpose:'作業'}, {segments,startMs:0,durationMs:123*60000,unplaced:0,invalidAxis:false});
  assert.equal(nodes.get('[data-analysis-band]').children.length,7);
  const [list,nav]=nodes.get('[data-analysis-list]').children;
  assert.equal(list.children.length,10);
  assert.equal(nav.children[0].disabled,true);
  nav.children[2].click();
  assert.equal(list.children.length,10);
  assert.match(list.children[0].children[0].children[0].children[1].textContent,/App 10/);
  for(let i=0;i<11;i++) nav.children[2].click();
  assert.equal(list.children.length,3);
  assert.equal(nav.children[2].disabled,true);
  assert.equal(nodes.get('[data-analysis-highlights]').children.length,4);
});

test('app colors are stable across sessions and usage rankings', () => {
  function colors(names) {
    const rows=names.map(([label,minutes],i)=>({id:String(i),kind:'record',label,startOffsetMs:names.slice(0,i).reduce((n,x)=>n+x[1]*60000,0),endOffsetMs:names.slice(0,i+1).reduce((n,x)=>n+x[1]*60000,0)}));
    const nodes=render({purpose:'test'},{segments:rows,startMs:0,durationMs:rows.at(-1).endOffsetMs,unplaced:0,invalidAxis:false});
    return Object.fromEntries(nodes.get('[data-analysis-band-key]').children.map(x=>[x.children[0].children[0].textContent,x.children[1].children[0].style.backgroundColor]));
  }
  const a=colors([['VS Code',9],['Chrome',8],['Figma',7],['Word',6],['Excel',5]]);
  const b=colors([['Excel',9],['Word',8],['Figma',7],['Chrome',6],['VS Code',5]]);
  assert.deepEqual(a,b);
  assert.equal(new Set(Object.values(a)).size,5);
  assert.equal(a['VS Code'],'#1683c5');
});

test('rapid switch clusters preserve original records and expand on demand', () => {
  const labels=['VS Code','Chrome','Figma','Word','VS Code','Chrome'];
  const segments=labels.map((label,i)=>({id:String(i),kind:'record',label,startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
  segments.push({id:'long',kind:'record',label:'Excel',startOffsetMs:360000,endOffsetMs:7200000});
  const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:7200000,unplaced:0,invalidAxis:false});
  const [controls,clusters]=nodes.get('[data-analysis-controls]').children;
  const band=nodes.get('[data-analysis-band]');
  assert.equal(clusters.children.length,2);
  assert.equal(band.children[1].children[1].children[0].textContent,'1');
  assert.match(band.children[3].children[1].children[0].style.backgroundImage,/repeating-linear-gradient/);
  clusters.children[1].children.at(-1).click();
  assert.equal(clusters.children.length,1);
  assert.equal(band.children.length,6);
  controls.children.at(-1).click();
  assert.equal(clusters.children.length,2);
  assert.equal(segments.length,7);
  const card=clusters.children[1];
  assert.match(card.children[1].textContent,/5回切替/);
  assert.equal(card.children[3].children.length,4);
  assert.equal(card.children[4].children[0].children[1].textContent,'VS Code 2分・33.3%');
  assert.equal(card.children[4].children[3].children[1].textContent,'その他 1分・16.7%');
});
test('one-way visits and slower switches stay unaggregated',()=>{
  for(const [names,step] of [[['A','B','C','D','E','F'],60000],[['A','B','A','B','A','B'],120000]]){
    const segments=names.map((label,i)=>({id:String(i),kind:'record',label,startOffsetMs:i*step,endOffsetMs:(i+1)*step}));
    const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:7200000,unplaced:0,invalidAxis:false});
    assert.equal(nodes.get('[data-analysis-controls]').children[1].children.length,0);
  }
});
test('continuous dense activity remains one behavior interval for three hours',()=>{
  const segments=Array.from({length:180},(_,i)=>({id:String(i),kind:'record',label:['A','B','C'][i%3],startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
  const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:10800000,unplaced:0,invalidAxis:false});
  const clusters=nodes.get('[data-analysis-controls]').children[1];
  assert.equal(clusters.children.length,2);
  assert.match(clusters.children[1].children[1].textContent,/179回切替/);
  assert.equal(nodes.get('[data-analysis-band]').children[1].children[1].children.length,1);
  clusters.children[1].children.at(-1).click();
  assert.equal(clusters.children.length,1);
  assert.ok(nodes.get('[data-analysis-band]').children.slice(1).every(l=>l.children[1].children.length===60));
});
test('sustained changes in app composition or frequency create separate behavior intervals',()=>{
  for(const change of ['apps','rate','share','brief']){
    let elapsed=0;
    const segments=Array.from({length:96},(_,i)=>{
      const label=i%2===0?'A':change==='apps'&&i>=48?'C':change==='brief'&&i===49?'C':'B';
      const seconds=change==='rate'&&i>=48?20:change==='share'&&i>=48?(i%2?10:90):60;
      const startOffsetMs=elapsed;elapsed+=seconds*1000;
      return {id:String(i),kind:'record',label,startOffsetMs,endOffsetMs:elapsed};
    });
    const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:elapsed+3600000,unplaced:0,invalidAxis:false});
    const markers=nodes.get('[data-analysis-band]').children[1].children[1].children;
    assert.equal(markers.length,change==='brief'?1:2,change);
  }
});

test('reflection prompts refer to observed behavior rather than judging intent',()=>{
 const segments=Array.from({length:12},(_,i)=>({id:String(i),kind:'record',label:['VS Code','Chrome','Figma'][i%3],startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:720000,unplaced:0,invalidAxis:false});
 const hints=nodes.get('[data-analysis-highlights]').children;
 assert.ok(hints.some(x=>x.textContent.includes('VS Code')&&x.textContent.includes('Chrome')&&x.textContent.includes('Figma')));
 assert.equal(hints.at(-1).className,'analysis-reflection-question');
});

test('reflection distinguishes a continuous run from a switching interval',()=>{
 const segments=Array.from({length:12},(_,i)=>({id:String(i),kind:'record',label:['A','B','C'][i%3],startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
 segments.push({id:'long',kind:'record',label:'A',startOffsetMs:720000,endOffsetMs:2520000});
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:2520000,unplaced:0,invalidAxis:false});
 const question=nodes.get('[data-analysis-highlights]').children.at(-1);
 assert.match(question.textContent,/違いましたか/);
});

test('very brief observed activity has facts but no forced question',()=>{
 const segments=[{id:'a',kind:'record',label:'VS Code',startOffsetMs:0,endOffsetMs:8000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:8000,unplaced:0,invalidAxis:false});
 const hints=nodes.get('[data-analysis-highlights]').children;
 assert.equal(hints.length,1);
 assert.match(hints[0].textContent,/VS Code/);
});
test('continuous activity question names the app without assuming progress',()=>{
 const segments=[{id:'a',kind:'record',label:'Chrome',startOffsetMs:0,endOffsetMs:60000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:60000,unplaced:0,invalidAxis:false});
 const question=nodes.get('[data-analysis-highlights]').children.at(-1).textContent;
 assert.match(question,/Chrome/);
 assert.doesNotMatch(question,/進められ|役立った/);
});

test('short timeline labels include seconds instead of three identical minutes',()=>{
 const segments=[{id:'a',kind:'record',label:'VS Code',startOffsetMs:0,endOffsetMs:8000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:8000,unplaced:0,invalidAxis:false});
 const labels=nodes.get('[data-analysis-band]').children[0].children.map(x=>x.textContent);
 assert.equal(new Set(labels).size,3);
 assert.ok(labels.every(x=>/\d{2}:\d{2}:\d{2}/.test(x)));
});
test('multi-day timeline includes dates in axes',()=>{
 const segments=[{id:'a',kind:'record',label:'VS Code',startOffsetMs:0,endOffsetMs:86400000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:86400000,unplaced:0,invalidAxis:false});
 const labels=nodes.get('[data-analysis-band]').children[0].children.map(x=>x.textContent);
 assert.ok(labels.every(x=>/\d+\/\d+/.test(x)));
 assert.notEqual(labels[0],labels[2]);
});

test('recognizable apps have brand-inspired stable and distinct colors',()=>{
 const labels=['Code.exe','Visual Studio Code','chrome.exe','Microsoft Edge','Firefox','WINWORD.EXE','Excel','PowerPoint','YouTube','Spotify','Figma'];
 const segments=labels.map((label,i)=>({id:String(i),kind:'record',label,startOffsetMs:i*60000,endOffsetMs:(i+1)*60000}));
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:segments.length*60000,unplaced:0,invalidAxis:false});
 const colors=Object.fromEntries(nodes.get('[data-analysis-band-key]').children.map(x=>[x.children[0].children[0].textContent,x.children[1].children[0].style.backgroundColor]));
 assert.equal(colors['Code.exe'],colors['Visual Studio Code']);
 assert.equal(new Set(Object.values(colors)).size,labels.length-1);
 assert.equal(colors['WINWORD.EXE'],'#315a9c');
});
test('one-way meaningful transition prompts recall of both apps and time',()=>{
 const segments=[{id:'a',kind:'record',label:'Code',startOffsetMs:0,endOffsetMs:120000},{id:'b',kind:'record',label:'Chrome',startOffsetMs:120000,endOffsetMs:300000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:300000,unplaced:0,invalidAxis:false});
 const question=nodes.get('[data-analysis-highlights]').children.at(-1);
 assert.equal(question.className,'analysis-reflection-question');
 assert.match(question.textContent,/Code.*Chrome/);
});
test('gaps and unknown activity do not produce a fictitious switch or revisit',()=>{
 const segments=[{id:'a',kind:'record',label:'Code',startOffsetMs:0,endOffsetMs:60000},{id:'gap',kind:'gap',label:null,startOffsetMs:60000,endOffsetMs:120000},{id:'b',kind:'record',label:'Chrome',startOffsetMs:120000,endOffsetMs:180000},{id:'unknown',kind:'unknown',label:null,startOffsetMs:180000,endOffsetMs:240000},{id:'c',kind:'record',label:'Code',startOffsetMs:240000,endOffsetMs:300000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:300000,unplaced:0,invalidAxis:false});
 const hints=nodes.get('[data-analysis-highlights]').children;
 assert.equal(hints.length,2);
 assert.doesNotMatch(hints.at(-1).textContent,/Chrome/);
});
test('all unknown activity yields no suggested question',()=>{
 const segments=[{id:'gap',kind:'gap',label:null,startOffsetMs:0,endOffsetMs:60000}];
 const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:60000,unplaced:0,invalidAxis:false});
 assert.equal(nodes.get('[data-analysis-highlights]').children.length,0);
 assert.equal(nodes.get('[data-analysis-highlights]').hidden,true);
});

test('multiple dense intervals select independent breakdowns without losing overview',()=>{
  let elapsed=0;
  const visits=[...Array.from({length:6},(_,i)=>[i%2?'Chrome':'Word',i%2?40:60]),['gap',600],...Array.from({length:8},(_,i)=>[i%2?'Excel':'Chrome',30]),['Word',3600]];
  const segments=visits.map(([label,seconds],i)=>{const startOffsetMs=elapsed;elapsed+=seconds*1000;return {id:String(i),kind:label==='gap'?'gap':'record',label,startOffsetMs,endOffsetMs:elapsed};});
  const nodes=render({purpose:'test'},{segments,startMs:0,durationMs:elapsed,unplaced:0,invalidAxis:false});
  const band=nodes.get('[data-analysis-band]');
  const list=nodes.get('[data-analysis-controls]').children[1];
  assert.equal(band.children[1].children[1].children.length,2);
  list.children[1].children[0].click();
  assert.match(list.children[2].children[0].textContent,/区間 1/);
  assert.match(list.children[2].children[4].children[0].children[1].textContent,/Word 3分・60%/);
  list.children[1].children[1].click();
  assert.match(list.children[2].children[0].textContent,/区間 2/);
  assert.match(list.children[2].children[1].textContent,/7回切替/);
  assert.equal(band.children[1].children[1].children.length,2);
});
