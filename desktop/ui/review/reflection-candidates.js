/* Shared candidate detection. Input: non-overlapping, chronological seconds. */
(function(root) {
  function detect(records, duration) {
    const intervals=[];
    const identity = row => row.identityKey || row.key;
    for(const r of records) {
      const prev=intervals.at(-1);
      if(prev && identity(prev)===identity(r) && prev.key && r.key && r.start-prev.end<=5 && r.start>=prev.end) {
        prev.end=r.end; prev.seconds+=r.seconds ?? r.end-r.start;
        prev.ids = [...(prev.ids || []), ...(r.ids || [])];
      } else intervals.push({...r,seconds:r.seconds ?? r.end-r.start});
    }
    const groups=new Map();
    for(const r of intervals) if(r.key && r.seconds>0) {
      const id=identity(r);
      if(!groups.has(id)) groups.set(id,[]);
      groups.get(id).push(r);
    }
    const order=(a,b)=>b.score-a.score || a.start-b.start || a.key.localeCompare(b.key);
    const totals=[],repeats=[],windows=[];
    for(const rows of groups.values()) {
      const key=rows[0].key;
      const sum=rows.reduce((n,r)=>n+r.seconds,0);
      if(sum>=1200) totals.push({type:'合計利用時間',key,score:sum,start:rows[0].start,rows,summary:`${key}：合計${root.OffTrackerDuration.formatDuration(sum)}・${rows.length}回`,question:'この時間は、どのように使っていましたか？'});
      // Consecutive qualifying visits must have a qualifying different app between them.
      let run=[],best=[];
      for(const r of rows.filter(r=>r.seconds>=30)) {
        const last=run.at(-1);
        if(last) {
          const between=intervals.filter(x=>x.start>=last.end && x.end<=r.start);
          if(between.some(x=>!x.key) || !between.some(x=>identity(x)!==identity(r) && x.seconds>=30)) run=[];
        }
        run.push(r); if(run.length>best.length) best=[...run];
      }
      if(best.length>=3) repeats.push({type:'繰り返し利用',key,score:best.length,start:best[0].start,rows:intervals.filter(r=>r.start>=best[0].start && r.end<=best.at(-1).end),summary:`${key}：${best.length}回`,question:'このアプリへ戻るとき、何をしていましたか？'});
    }
    const sequence=intervals.filter(row=>!row.gap);
    const allTransitions=[];
    for(let i=1;i<sequence.length;i++) {
      const a=sequence[i-1],b=sequence[i];
      if(a.key && b.key && identity(a)!==identity(b) && a.seconds>=30 && b.seconds>=30 && b.start-a.end<=5 && b.start>=a.end) {
        const transition={at:b.start,from:a.key,to:b.key};
        if(a.ids && b.ids) transition.ids=[a.ids.at(-1),b.ids[0]];
        allTransitions.push(transition);
      }
    }
    if(allTransitions.length>=10) for(let start=0;start+1800<=duration && start<=allTransitions.at(-1).at;start+=300) {
      const transitions=allTransitions.filter(t=>t.at>=start && t.at<start+1800);
      const count=transitions.length;
      if(count>=10) windows.push({type:'切り替え',key:'',score:count,start,transitions,rows:intervals.filter(r=>r.end>start && r.start<start+1800),summary:`開始${start/60}〜${start/60+30}分：${count}回`,question:'この時間の行き来は、どのような作業のためでしたか？'});
    }
    return [totals.sort(order)[0],windows.sort(order)[0],repeats.sort(order)[0]].filter(Boolean);
  }
  function endingBrowserSwitch(records, duration) {
    const last = records.at(-1);
    const previous = records.at(-2);
    if (!last?.browser || !last.key || !previous?.key || previous.browser
        || last.key === previous.key || last.seconds < 30 || previous.seconds < 30
        || last.start < previous.end || last.start - previous.end > 5
        || last.end > duration || duration - last.end > 5) return null;
    return {
      summary: `${previous.key} → ${last.key}`,
      rows: [previous, last],
    };
  }
  // Convert persisted events to a non-overlapping sequence without inferring missing time.
  function fromSession(session, events) {
    const origin=Date.parse(session.start_time)/1000;
    const finish=Date.parse(session.end_time)/1000;
    if(!Number.isFinite(origin)||!Number.isFinite(finish)||finish<origin) return {records:[],duration:0,excluded:events.length};
    let excluded=0;
    const spans=events.flatMap(e=>{
      const start=Date.parse(e.start_time)/1000;
      const end=Date.parse(e.end_time)/1000;
      const seconds=Number(e.duration_seconds);
      // Legacy merged records can contain unlocatable gaps. Do not invent a sequence.
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start) {excluded++;return [];}
      const reliable=Number.isFinite(seconds)&&seconds>=0&&Math.floor(end-start)<=seconds+1;
      if(!reliable) excluded++;
      const name=String(e.service||e.application_display||e.application||'').trim();
      const key=/^(unknown|不明)$/i.test(name)?null:(name||null);
      const identity=JSON.stringify([String(e.application||'').toLowerCase(),e.service?.toLowerCase()||null]);
      return [{start:Math.max(0,start-origin),end:Math.min(finish-origin,end-origin),key,identity,source:e.source,reliable,service:!!e.service,browser:/chrome|msedge|firefox|browser/i.test(e.application||'')}].filter(r=>r.end>r.start);
    });
    const points=[...new Set(spans.flatMap(r=>[r.start,r.end]))].sort((a,b)=>a-b);
    const records=[];
    for(let i=1;i<points.length;i++) {
      const start=points[i-1],end=points[i];
      const covering=spans.filter(r=>r.start<=start&&r.end>=end);
      if(!covering.length) continue;
      const reliable=covering.filter(r=>r.reliable);
      const native=reliable.filter(r=>r.source==='native');
      const nonBrowser=native.filter(r=>!r.browser);
      const preferred=nonBrowser.length?nonBrowser:reliable.filter(r=>r.service);
      const choices=preferred.length?preferred:reliable;
      const identities=[...new Set(choices.map(r=>r.identity))];
      const chosen=choices[0];
      const key=identities.length===1?chosen.key:null;
      if(identities.length>1) excluded++;
      const previous=records.at(-1);
      // Match production normalization: merge contiguous records before truncating seconds.
      if(key && previous?.key===key && previous.identity===chosen.identity && previous.source===chosen.source && previous.end===start) {
        previous.end=end;previous.seconds=Math.floor(end-previous.start);
      } else records.push({key,start,end,seconds:key?Math.floor(end-start):0,identity:chosen?.identity,source:chosen?.source,browser:chosen?.browser});
    }
    return {records,duration:finish-origin,excluded};
  }
  if(typeof module!=='undefined') module.exports={detect,fromSession,endingBrowserSwitch};
  root.ReflectionCandidates={detect,fromSession,endingBrowserSwitch};
})(globalThis);
