// Display only: detection and stored seconds are unchanged.
(function(root) {
  function formatDuration(value) {
    const total = Math.max(0, Math.floor(Number(value)));
    if (!Number.isFinite(total)) return '—';
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total % 3600 / 60);
    const seconds = total % 60;
    return [hours ? `${hours}時間` : '', minutes ? `${minutes}分` : '', seconds ? `${seconds}秒` : ''].join('') || '0秒';
  }
  root.OffTrackerDuration = {formatDuration};
  if (typeof module !== 'undefined') module.exports = {formatDuration};
})(globalThis);
