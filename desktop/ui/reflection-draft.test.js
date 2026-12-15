const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const draft=require('./review/reflection-draft');
const duration=require('./review/duration-format'),candidates=require('./review/reflection-candidates');
const flow=require('./review/reflection-flow');
function element(){return {value:'',textContent:'',hidden:false,disabled:false,style:{},dataset:{},children:[],listeners:{},classList:{add(){},remove(){}},setAttribute(k,v){this[k]=v},append(...a){this.children.push(...a)},appendChild(a){this.children.push(a)},replaceChildren(){this.children=[]},addEventListener(k,f){this.listeners[k]=f},querySelectorAll(){return []},focus(){}}}
(async()=>{
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id)};
 const store=new Map();let unavailable=false;
 const storage={setItem(k,v){if(unavailable)throw Error('unavailable');store.set(k,v)},getItem:k=>store.get(k)||null,removeItem:k=>store.delete(k)};
 const saved={session:{id:'A',purpose:'fixture',purpose_category:'task',status:'completed',start_time:'2026-10-31T00:00:00Z',end_time:'2026-10-31T00:05:00Z'},events:[],reflection:null,activity_feedback:[]};
 const context=vm.createContext({console:{log(){},error(){}},document:{getElementById:get,createElement:element,querySelectorAll:()=>[]},Map,Set,Date,URLSearchParams,OffTrackerDuration:duration,ReflectionCandidates:candidates,localStorage:{getItem:()=>null},window:{OffTrackerDraft:draft,sessionStorage:storage,location:{search:'?session_id=A&mode=edit',href:''},__TAURI__:{core:{invoke:async command=>command==='get_session'?saved:command==='analyze_session_story'?{activities:[],summary:'none'}:{}}}}});
 context.ReflectionFlow=flow;
 vm.runInContext(fs.readFileSync(__dirname+'/reflection.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1],context);
 await new Promise(r=>setImmediate(r));
 get('reflectionDetails').value='unsaved A';get('nextExperimentInput').value='next A';
 await get('backBtn').listeners.click();assert.match(context.window.location.href,/origin=reflection/);
 get('reflectionDetails').value='';get('nextExperimentInput').value='';await vm.runInContext('loadSessionData()',context);
 assert.equal(get('reflectionDetails').value,'unsaved A');assert.equal(get('nextExperimentInput').value,'next A');
 saved.session.id='B';context.window.location.search='?session_id=B&mode=edit';get('reflectionDetails').value='';get('nextExperimentInput').value='';await vm.runInContext('loadSessionData()',context);assert.equal(get('reflectionDetails').value,'');
 unavailable=true;context.window.location.href='unchanged';get('reflectionDetails').value='keep B';await get('backBtn').listeners.click();assert.equal(context.window.location.href,'unchanged');assert.equal(get('reflectionDetails').value,'keep B');assert.match(get('deviationReasonError').textContent,/保持できなかった/);
 unavailable=false;draft.write(storage,'A',{memo:'original'});draft.clear(storage,'A');assert.equal(draft.read(storage,'A'),null);
 const nativeDrafts=new Map();
 const bridge=context.window.__TAURI__.core;
 const invokeLegacy=bridge.invoke;
 let failNative=false;
 bridge.invoke=async(command,args)=>{
  if(command==='read_reflection_draft')return nativeDrafts.get(args.sessionId)??null;
  if(command==='write_reflection_draft'){
   if(failNative)throw Error('native draft unavailable');
   if(args.draft===null)nativeDrafts.delete(args.sessionId);
   else nativeDrafts.set(args.sessionId,structuredClone(args.draft));
   return;
  }
  return invokeLegacy(command,args);
 };
 saved.protected_storage=true;
 draft.write(storage,'B',{memo:'旧版の下書き'});
 await vm.runInContext('loadSessionData()',context);
 assert.equal(get('reflectionDetails').value,'旧版の下書き');
 assert.equal(draft.read(storage,'B'),null);
 get('reflectionDetails').value='新しい下書き';
 await get('backBtn').listeners.click();
 assert.equal(nativeDrafts.get('B').memo,'新しい下書き');
 assert.equal(draft.read(storage,'B'),null);
 failNative=true;
 get('reflectionDetails').value='入力を保持';
 context.window.location.href='unchanged';
 await get('backBtn').listeners.click();
 assert.equal(context.window.location.href,'unchanged');
 assert.equal(get('reflectionDetails').value,'入力を保持');
 failNative=false;
 await get('cancelReflectionBtn').listeners.click();
 assert.equal(nativeDrafts.has('B'),false);
 console.log('Draft integration passed: lookup restores memo/next, session isolation, unavailable storage prevents navigation, explicit clearing.');
})().catch(e=>{console.error(e);process.exitCode=1});
