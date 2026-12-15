(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.OffTrackerPurpose=api;
})(globalThis,function(){
  const rules=[
    ['programming','プログラミング',/プログラミング|コーディング|^コード$|(?:ソース|プログラム)コード|コード(?:を書|を書く|修正|レビュー|実装)|実装|開発|\bvscode\b|\bpython\b|c言語/i],
    ['report','レポート',/レポート|論文|実験報告/],
    ['learning','学習',/勉強|学習|復習|予習|試験|授業|暗記|練習/],
    ['design','デザイン',/デザイン|\bui\b|\bux\b|イラスト/i],
    ['documents','資料作成',/資料作成|資料を作|プレゼン|スライド|書類/],
    ['research','調べ物',/調べ|調査|リサーチ|情報収集/],
    ['communication','連絡・事務',/連絡|メール|会議|返信|申請|手続き/],
    ['video','動画視聴',/動画を見|動画視聴|映画を見|アニメを見/],
    ['game','ゲーム',/ゲーム/],
    ['reading','読書',/読書|本を読/]
  ];
  function mode(category){
    return category==='leisure'?'leisure':['learning','task','admin'].includes(category)?'work':'unknown';
  }
  function tags(purpose){
    const text=String(purpose||'').normalize('NFKC');
    return rules.filter(([, ,pattern])=>pattern.test(text)).map(([id,label])=>({id,label}));
  }
  function categoryForMode(value){return value==='leisure'?'leisure':value==='work'?'task':'unknown';}
  function label(value){return {work:'作業・活動',leisure:'娯楽・休息',unknown:'未分類'}[value]||'未分類';}
  return {mode,tags,categoryForMode,label};
});

