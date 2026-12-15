/* Temporary drafts only bridge a deliberate record lookup; they are not saved reflections. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.OffTrackerDraft=factory();})(typeof window==='object'?window:this,function(){
 const key=id=>'offtracker:reflection-lookup:'+id;
 return {
 write(storage,id,value){try{storage.setItem(key(id),JSON.stringify({sessionId:id,value}));return true}catch{return false}},
 read(storage,id){try{const data=JSON.parse(storage.getItem(key(id)));return data?.sessionId===id&&data.value&&typeof data.value==='object'?data.value:null}catch{return null}},
 clear(storage,id){try{storage.removeItem(key(id))}catch{}}
 };
});
