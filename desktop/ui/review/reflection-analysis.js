(function (root) {
  const headings = {
    aligned: '目的に関連しそうな記録があります',
    possibly_unrelated: '本人の回答では、別のことに使った時間が多くありました',
    mixed: '本人の回答と記録から、複数の用途が見えています',
    unknown: '記録だけでは目的との関係は分かりません'
  };

  const browserPattern = /chrome|msedge|firefox|browser|brave|opera|vivaldi/i;
  const canonical = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
  const purposeRules = [
    [/プログラミング|コーディング|コードを書/, /^(vs code|visual studio code|code(?: - insiders)?(?:\.exe)?)$/],
    [/word.*レポート|レポート.*word/, /^(?:microsoft )?word$|^winword(?:\.exe)?$/],
    [/excel.*表|表.*excel/, /^(?:microsoft )?excel(?:\.exe)?$/],
    [/powerpoint.*発表資料|発表資料.*powerpoint/, /^(?:microsoft )?powerpoint$|^powerpnt(?:\.exe)?$/],
    [/ゲームを楽しむ|minecraftで遊ぶ/, /^minecraft(?: launcher)?(?:\.exe)?$/],
    [/youtube.*好きな動画を楽しむ|好きな動画を楽しむ(?:時間)?$/, /^youtube$/]
  ];
  const otherSpecificPurpose = /英語の授業動画を視聴/;
  const timestamp = value => typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    ? Date.parse(value) : NaN;

  function buildTimeline(session, events) {
    const startMs = timestamp(session.start_time);
    const endMs = timestamp(session.end_time);
    const durationMs = endMs - startMs;
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
      return { startMs, durationMs: 0, segments: [], invalidAxis: true, unplaced: 0 };
    }

    let unplaced = 0;
    const boundaries = new Map([[0, { starts: [], ends: [] }], [durationMs, { starts: [], ends: [] }]]);
    function boundary(offset) {
      if (!boundaries.has(offset)) boundaries.set(offset, { starts: [], ends: [] });
      return boundaries.get(offset);
    }

    for (const event of events) {
      const start = timestamp(event.start_time);
      const end = timestamp(event.end_time);
      if ((event.session_id != null && event.session_id !== session.id) ||
          !Number.isFinite(start) || !Number.isFinite(end) || end < start ||
          (end === start && event.duration_seconds !== 0)) {
        unplaced++;
        continue;
      }
      if (start < startMs || end > endMs) {
        unplaced++;
        continue;
      }
      // Timestamp precision may make a sub-millisecond event indistinguishable from zero.
      if (start === end) continue;

      const application = canonical(event.application);
      const service = canonical(event.service);
      const label = String(event.service || event.application_display || event.application || '').trim();
      const reliable = Number.isSafeInteger(event.duration_seconds) && event.duration_seconds >= 0 &&
        Math.floor((end - start) / 1000) <= event.duration_seconds + 1;
      const browser = browserPattern.test(application);
      const rank = !reliable ? 0 : event.source === 'native' && !browser ? 3 : service ? 2 : 1;
      const span = { application, service, label, browser, rank, source: event.source,
        identity: JSON.stringify([application, service]) };
      boundary(start - startMs).starts.push(span);
      boundary(end - startMs).ends.push(span);
    }

    const positions = [...boundaries.keys()].sort((a, b) => a - b);
    const active = new Set();
    const segments = [];
    for (let index = 0; index < positions.length - 1; index++) {
      const startOffsetMs = positions[index];
      const endOffsetMs = positions[index + 1];
      const point = boundaries.get(startOffsetMs);
      point.ends.forEach(span => active.delete(span));
      point.starts.forEach(span => active.add(span));
      let first;
      let conflict = false;
      for (const span of active) {
        if (!first || span.rank > first.rank) {
          first = span;
          conflict = false;
        } else if (span.rank === first.rank && span.identity !== first.identity) {
          conflict = true;
        }
      }
      const resolved = first?.rank && !conflict && first.label && !/^(unknown|不明)$/i.test(first.label);
      const kind = resolved ? 'record' : active.size ? 'unknown' : 'gap';
      const previous = segments.at(-1);
      const identity = resolved ? JSON.stringify([first.identity, first.source]) : kind;
      if (previous?.identity === identity && previous.kind === kind) {
        previous.endOffsetMs = endOffsetMs;
        continue;
      }
      segments.push({
        id: String(startOffsetMs), kind, identity, startOffsetMs, endOffsetMs,
        label: resolved ? first.label : null,
        application: resolved ? first.application : '',
        browser: Boolean(resolved && first.browser)
      });
    }
    return { startMs, durationMs, segments, invalidAxis: false, unplaced };
  }

  function classifyLocally(purpose, segments) {
    const normalized = canonical(purpose);
    const rule = purposeRules.find(([expression]) => expression.test(normalized));
    const purposeClear = Boolean(rule || otherSpecificPurpose.test(normalized));
    const related = new Set();
    if (rule) {
      const [, application] = rule;
      for (const segment of segments) {
        if (segment.kind === 'record' &&
            (application.test(canonical(segment.label)) || application.test(segment.application || ''))) {
          related.add(segment.id);
        }
      }
    }
    return { purposeClear, related };
  }

  function assess(timeline, analysis, corrections = new Map()) {
    let recorded = 0;
    let related = 0;
    let unrelated = 0;
    const relations = new Map();
    for (const segment of timeline.segments) {
      if (segment.kind !== 'record') continue;
      const span = segment.endOffsetMs - segment.startOffsetMs;
      recorded += span;
      const correction = corrections.get(segment.id);
      const local = analysis.related.has(segment.id);
      const relation = correction === 'related' ? 'related' :
        correction === 'unrelated' ? 'unrelated' :
        correction === 'mixed' || correction === 'unknown' ? correction :
        local ? 'possibly_related' : 'unknown';
      if (relation === 'related' || relation === 'possibly_related') related += span;
      if (relation === 'unrelated') unrelated += span;
      relations.set(segment.id, { relation, corrected: Boolean(correction) });
    }
    const { durationMs: total, invalidAxis, unplaced } = timeline;
    const unknown = total - related - unrelated;
    // Integer multiplication avoids rounding at the thresholds.
    const atLeast = (amount, percent) => BigInt(amount) * 100n >= BigInt(total) * BigInt(percent);
    let code = 'unknown';
    let limitation;
    if (invalidAxis || total === 0) limitation = '記録の開始・終了時刻を確認できません。';
    else if (unplaced) limitation = '時間帯を特定できない記録があります。';
    else if (!atLeast(recorded, 60)) limitation = '目的との関係を判断するための記録が足りません。';
    else if (!analysis.purposeClear) limitation = '目的とアプリの関係を判断する手掛かりが足りません。';
    else if (atLeast(related, 70)) code = 'aligned';
    else if (atLeast(unrelated, 70)) code = 'possibly_unrelated';
    else if (atLeast(related, 20) && atLeast(unrelated, 20) && atLeast(related + unrelated, 80)) code = 'mixed';
    else limitation = '用途が分からない行動も含まれます。';
    return { code, heading: headings[code], limitation, total, recorded, related, unrelated, unknown, relations };
  }

  const api = { buildTimeline, classifyLocally, assess };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OffTrackerReflectionAnalysis = api;
})(globalThis);
