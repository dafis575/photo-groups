// Γέφυρα προς την εφαρμογή Android. Φορτώνεται μόνο μέσα σε αυτήν.
const wait = new Map(); let n = 0;
window.droidDone = (id, ok, v) => { const w = wait.get(id); wait.delete(id); if (w) ok ? w[0](v) : w[1](Error(v)); };
export default (what, arg = {}) => new Promise((ok, no) => { wait.set(++n, [ok, no]); window.Droid.call(n, what, JSON.stringify(arg)); });
