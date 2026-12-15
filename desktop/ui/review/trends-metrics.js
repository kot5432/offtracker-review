/* Uses the same non-overlapping, evidence-based intervals as Reflection. */
(function(root) {
  const normalizer = typeof module !== 'undefined' ? require('./reflection-candidates') : root.ReflectionCandidates;
  function sessionMetrics(item) {
    const normalized = normalizer.fromSession(item.session, item.events || []);
    const runs = [];
    for (const record of normalized.records) {
      const previous = runs.at(-1);
      if (record.key && previous?.key === record.key && record.start >= previous.end && record.start-previous.end <= 5) {
        previous.end = record.end;
        previous.seconds += record.seconds;
      } else runs.push({...record});
    }
    const apps = new Map(), transitions = new Map();
    for (const run of runs) if (run.key && run.seconds > 0) apps.set(run.key, (apps.get(run.key)||0)+run.seconds);
    for (let index=1; index<runs.length; index++) {
      const a=runs[index-1], b=runs[index];
      if (!a.key || !b.key || a.key===b.key || a.seconds<30 || b.seconds<30 || b.start<a.end || b.start-a.end>5) continue;
      const key=JSON.stringify([a.key,b.key]);
      const entry=transitions.get(key)||{names:[a.key,b.key],count:0};
      entry.count++;
      transitions.set(key,entry);
    }
    return {apps, transitions, transitionEligible:runs.some(r=>r.key && r.seconds>=30), excluded:normalized.excluded};
  }
  function aggregate(items) {
    const apps=new Map(), transitions=new Map();
    let appDenominator=0, transitionDenominator=0;
    for (const item of items) {
      const metrics=sessionMetrics(item);
      if (metrics.apps.size) appDenominator++;
      if (metrics.transitionEligible) transitionDenominator++;
      for (const [name,seconds] of metrics.apps) {
        const row=apps.get(name)||{names:[name],seconds:0,sessions:[]};
        row.seconds+=seconds;row.sessions.push(item);apps.set(name,row);
      }
      for (const [key,value] of metrics.transitions) {
        const row=transitions.get(key)||{names:value.names,count:0,sessions:[]};
        row.count+=value.count;row.sessions.push(item);transitions.set(key,row);
      }
    }
    const select=(map,denominator)=>Array.from(map.values()).map(row=>({...row,denominator,ratio:row.sessions.length/denominator}))
      .filter(row=>denominator>=5 && row.sessions.length>=3 && row.ratio>=0.5)
      .sort((a,b)=>b.sessions.length-a.sessions.length || (b.seconds||b.count)-(a.seconds||a.count) || a.names.join('→').localeCompare(b.names.join('→'),'ja'));
    return {target:items.length,appDenominator,transitionDenominator,apps:select(apps,appDenominator),transitions:select(transitions,transitionDenominator)};
  }
  // Compare recorded patterns against self-reported outcomes, never infer causes.
  function reflectionContrast(items, kind="app") {
    const groups=[[],[]];
    for(const item of items){
      const level=item.result?.result_level;
      const index=['completed','mostly_completed'].includes(level)?0:['partially_completed','minimal','not_completed'].includes(level)?1:-1;
      if(index<0) continue;
      const m=sessionMetrics(item);
      const patterns=kind==="transition"?m.transitions:m.apps; if(kind==="transition"?m.transitionEligible:m.apps.size) groups[index].push({patterns,item});
    }
    if(groups.some(g=>g.length<3)) return null;
    const names=new Set(groups.flatMap(g=>g.flatMap(m=>Array.from(m.patterns.keys()))));
    const rows=[];
    for(const name of names){
      const counts=groups.map(g=>g.filter(m=>m.patterns.has(name)).length);
      const rates=counts.map((n,i)=>n/groups[i].length);
      const difference=Math.abs(rates[0]-rates[1]);
      const sufficientDifference=10*Math.abs(counts[0]*groups[1].length-counts[1]*groups[0].length)>=3*groups[0].length*groups[1].length;
      if(Math.max(...counts)>=3 && sufficientDifference) rows.push({name:kind==="transition"?JSON.parse(name).join(" → "):name,counts,totals:groups.map(g=>g.length),difference,examples:groups.map(g=>(g.some(m=>m.patterns.has(name))&&g.some(m=>!m.patterns.has(name))?[g.find(m=>m.patterns.has(name)),g.find(m=>!m.patterns.has(name))]:g.slice(0,2)).map(m=>({item:m.item,observed:m.patterns.has(name)})))});
    }
    return rows.sort((a,b)=>b.difference-a.difference||a.name.localeCompare(b.name,'ja'))[0]||null;
  }
  const api={sessionMetrics,aggregate,reflectionContrast};
  if(typeof module!=='undefined')module.exports=api;
  root.TrendsMetrics=api;
})(globalThis);
