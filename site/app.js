import { GROUPS, decide, setConcepts } from './categories.js';
import { makeZip, zipPaths } from './zip.js';

const droid = window.Droid ? (await import('./droid.js')).default : null;   // μόνο στην εφαρμογή Android

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const count = n => n === 1 ? '1 φωτογραφία' : `${n} φωτογραφίες`;
const plain = t => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const EXACT = '~exact', DUP = '~dup', CHECK = '~check';   // ίδια αρχεία, παρόμοιες λήψεις, αβέβαιες

let photos = new Map();           // id -> { id, name, date, thumb, group, tags, hash }
let names = {};                   // ονόματα που άλλαξε ή πρόσθεσε ο χρήστης
let part = null;                  // επιλεγμένη λεπτομέρεια μέσα στο άλμπουμ
let view = null, selecting = false, busy = false, stopped = false;
let sets = { [EXACT]: [], [DUP]: [] };
const VER = 2;                    // αλλάζει όταν αλλάζει η μέθοδος αναγνώρισης
const originals = new Map();      // τα πλήρη αρχεία, μόνο όσο είναι ανοιχτή η σελίδα
const urls = new Map(), picked = new Set();
const title = g => g === EXACT ? 'Διπλές' : g === DUP ? 'Παρόμοιες λήψεις' : g === CHECK ? 'Για έλεγχο' : names[g] || GROUPS[g] || g;

/* ---------- Αποθήκευση: μικρογραφίες και αποτελέσματα, ώστε να μην ξαναγίνεται ανάλυση ---------- */
const db = await new Promise(ok => {
  try {
    const r = indexedDB.open('photo-groups', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null);
  } catch { ok(null); }
});
const store = (name, fn) => new Promise(ok => {
  if (!db) return ok();
  try {
    const t = db.transaction(name, 'readwrite'), r = fn(t.objectStore(name));
    t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => ok();
  } catch { ok(); }
});
const save = list => store('photos', s => { list.forEach(p => s.put(p)); });
const saveNames = () => store('meta', s => { s.put(names, 'names'); });

/* ---------- Μοντέλα: φορτώνουν μόνο όταν χρειαστούν ---------- */
let models;
async function download(url, onBytes) {
  const r = await fetch(url); if (!r.ok) throw Error(`${url}: ${r.status}`);
  const rd = r.body.getReader(), parts = [];
  for (let x; !(x = await rd.read()).done;) { parts.push(x.value); onBytes(x.value.length); }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
function loadModels() {
  return models ??= (async () => {
    if (droid) { setConcepts(await (await fetch('concepts.json')).json()); return {}; }
    let got = 0; const tick = n => { got += n; progress(`Φόρτωση αναγνώρισης: ${Math.min(43, got / 1e6).toFixed(0)} από 43 MB (μόνο την πρώτη φορά)`, got / 43e6); };
    const at = p => new URL(p, document.baseURI).href;
    const [V, ort, words, clip, engine, d] = await Promise.all([
      import('./vendor/vision_bundle.js'), import('./vendor/ort.js'), fetch('concepts.json').then(r => r.json()),
      download('vendor/clip.onnx', tick), download('vendor/ort-wasm.wasm', tick), download('vendor/detector.tflite', tick)
    ]);
    setConcepts(words);
    Object.assign(ort.env.wasm, { numThreads: 1, wasmBinary: engine, wasmPaths: { mjs: at('vendor/ort-wasm.js') } });
    const scene = await ort.InferenceSession.create(clip, { executionProviders: ['wasm'] });
    const fs = { wasmLoaderPath: at('vendor/vision_wasm_internal.js'), wasmBinaryPath: at('vendor/vision_wasm_internal.wasm') };
    const det = await V.ObjectDetector.createFromOptions(fs, { baseOptions: { modelAssetBuffer: d, delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: .4, maxResults: 12 });
    return { ort, scene, det };
  })().catch(e => { models = null; throw e; });
}

/* ---------- Ανάλυση μίας φωτογραφίας ---------- */
async function decode(file) {
  try { return await createImageBitmap(file); } catch {
    const u = URL.createObjectURL(file);
    try { const i = new Image(); i.src = u; await i.decode(); return i; } finally { URL.revokeObjectURL(u); }
  }
}
const fit = (src, w, h, max) => {
  const k = Math.min(1, max / Math.max(w, h)), c = el('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
  const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return c;
};
function pixels(c) {
  // Αποτύπωμα 64 bit (dHash) και μέσο χρώμα, για τις παρόμοιες λήψεις.
  const s = el('canvas', { width: 9, height: 8 }), x = s.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 9, 8);
  const a = x.getImageData(0, 0, 9, 8).data, L = i => a[i * 4] * .3 + a[i * 4 + 1] * .59 + a[i * 4 + 2] * .11, h = [0, 0], m = [0, 0, 0];
  for (let i = 0; i < 64; i++) { const o = i + (i >> 3); if (L(o) > L(o + 1)) h[i >> 5] |= 1 << (i & 31); }
  for (let i = 0; i < 72; i++) for (let k = 0; k < 3; k++) m[k] += a[i * 4 + k] / 72;
  return [...h, ...m.map(Math.round)];
}
async function analyse(file, id) {
  if (droid) {
    const r = await droid('analyse', { id: file.mid });
    return { id, mid: file.mid, v: VER, name: file.name, date: file.taken, hash: r.hash, ...decide({ name: file.name, feature: r.feature, objects: r.objects }) };
  }
  const src = await decode(file), w = src.width, h = src.height, c = fit(src, w, h, 512); src.close?.();
  const M = await loadModels(), A = c.width * c.height;
  // Η σκηνή κρίνεται από ολόκληρο το κάδρο, σε 224x224.
  const q = el('canvas', { width: 224, height: 224 }), x = q.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 224, 224);
  const d = x.getImageData(0, 0, 224, 224).data, n = 224 * 224, t = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) t[k * n + i] = d[i * 4 + k];
  const feature = (await M.scene.run({ x: new M.ort.Tensor('float32', t, [1, 3, 224, 224]) })).f.data;
  const objects = M.det.detect(c).detections.map(o => ({ name: o.categories[0].categoryName, score: o.categories[0].score, area: Math.min(1, o.boundingBox.width * o.boundingBox.height / A) }));
  const hash = pixels(c);
  const thumb = await new Promise(ok => fit(c, c.width, c.height, 320).toBlob(ok, 'image/jpeg', .8));
  return { id, v: VER, name: file.name, date: file.lastModified, thumb, hash, ...decide({ name: file.name, feature, objects }) };
}

/* ---------- Ουρά ---------- */
function progress(text, part) { $('stat').textContent = text; $('bar').firstChild.style.width = `${Math.min(100, part * 100)}%`; }
async function addFiles(list) {
  if (busy) return note('Περίμενε να τελειώσει η τρέχουσα ανάλυση.');
  // Κρυφά αρχεία και φάκελοι (.thumbnails, .trashed-…) δεν είναι φωτογραφίες του χρήστη.
  const files = droid ? list : [...list].filter(f => !/(^|\/)\./.test(f.webkitRelativePath || f.name) && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i.test(f.name)));
  if (!files.length) { $('msg').textContent = 'Δεν βρέθηκαν φωτογραφίες σε αυτή την επιλογή.'; return; }
  busy = true; stopped = false; droid?.('awake', { on: true }); $('msg').textContent = ''; $('work').hidden = false;
  for (const b of ['pick', 'pickdir', 'demo', 'clear']) $(b).disabled = true;
  let done = 0, last = 0; const bad = [];
  try {
    const todo = [], seen = {};
    for (const f of files) {
      // Ίδιο όνομα, μέγεθος και ώρα σε άλλον φάκελο = αντίγραφο, όχι η ίδια εγγραφή.
      const key = `${f.mid ? 'm' + f.mid : f.name}|${f.size}|${f.lastModified}`, n = seen[key] = (seen[key] || 0) + 1, id = n > 1 ? `${key}|copy${n}` : key;
      originals.set(id, f); if (photos.get(id)?.v !== VER) todo.push([f, id]);
    }
    if (todo.length) { progress('Φόρτωση αναγνώρισης…', 0); await loadModels(); }
    const t0 = performance.now();
    for (const [f, id] of todo) {
      if (stopped) break;
      const left = done > 3 ? (performance.now() - t0) / done * (todo.length - done) / 1000 : 0;
      progress(`Ανάλυση ${done + 1} από ${todo.length}${left > 5 ? `, απομένουν περίπου ${left > 90 ? Math.round(left / 60) + ' λεπτά' : Math.round(left) + ' δευτ.'}` : ''}`, done / todo.length);
      await new Promise(r => setTimeout(r));   // αφήνει τη σελίδα να ανταποκρίνεται
      try { const p = await analyse(f, id), old = photos.get(id); if (old && (old.manual || !GROUPS[old.group])) Object.assign(p, { group: old.group, manual: true });
        photos.set(id, p); await save([p]); } catch (e) { console.warn(f.name, e); bad.push(f.name); }
      done++;
      if (performance.now() - last > 1500 && !selecting) { render(); last = performance.now(); }
    }
    if (stopped) note(`Σταμάτησε. Αναλύθηκαν ${done} από ${todo.length}.`);
    else if (!todo.length) note('Αυτές οι φωτογραφίες έχουν ήδη αναλυθεί.');
    if (bad.length) $('msg').textContent = `Αρχεία που δεν άνοιξαν: ${bad.length} (${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}). Αν είναι HEIC, μετάτρεψέ τα πρώτα σε JPEG.`;
  } catch (e) {
    console.error(e); $('msg').textContent = 'Η αναγνώριση δεν φορτώθηκε. Έλεγξε τη σύνδεση και δοκίμασε ξανά, ή άνοιξε τη σελίδα σε πιο πρόσφατο browser.';
  }
  await fingerprint();
  droid?.('awake', { on: false });
  busy = false; $('work').hidden = true;
  for (const b of ['pick', 'pickdir', 'demo', 'clear']) $(b).disabled = false;
  findSimilar(); render();
}

const sizeOf = id => +(id.match(/\|(\d+)\|\d+(\|copy\d+)?$/)?.[1] || 0);
async function fingerprint() {
  // Διαβάζει ολόκληρα μόνο αρχεία με ακριβώς ίδιο μέγεθος: τα υπόλοιπα δεν μπορεί να είναι ίδια.
  const by = new Map(); for (const p of photos.values()) { const k = sizeOf(p.id); by.set(k, [...(by.get(k) || []), p]); }
  const l = [...by.values()].filter(g => g.length > 1).flat().filter(p => !p.sha && originals.has(p.id)); let n = 0;
  for (const p of l) {
    progress(`Έλεγχος για διπλές: ${++n} από ${l.length}`, n / l.length);
    try {
      p.sha = droid ? await droid('sha', { id: p.mid }) : [...new Uint8Array(await crypto.subtle.digest('SHA-256', await originals.get(p.id).arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
      await save([p]);
    } catch (e) { console.warn(p.name, e); }
  }
}
function findSimilar() {
  const same = new Map(); for (const p of photos.values()) if (p.sha) same.set(p.sha, [...(same.get(p.sha) || []), p.id]);
  sets[EXACT] = [...same.values()].filter(s => s.length > 1);
  const a = [...photos.values()], up = a.map((_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const bits = v => { v -= v >>> 1 & 0x55555555; v = (v & 0x33333333) + (v >>> 2 & 0x33333333); return Math.imul(v + (v >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24; };
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
    const p = a[i].hash, q = a[j].hash;
    if (bits(p[0] ^ q[0]) + bits(p[1] ^ q[1]) <= 9 && Math.abs(p[2] - q[2]) + Math.abs(p[3] - q[3]) + Math.abs(p[4] - q[4]) < 45) up[root(i)] = root(j);
  }
  const m = new Map(); a.forEach((p, i) => { const r = root(i); m.set(r, [...(m.get(r) || []), p.id]); });
  const allSame = s => { const h = photos.get(s[0]).sha; return h && s.every(i => photos.get(i).sha === h); };
  sets[DUP] = [...m.values()].filter(s => s.length > 1 && !allSame(s));
}

/* ---------- Εμφάνιση ---------- */
const src = p => { if (droid) return `/thumb/${p.mid}`; if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.thumb)); return urls.get(p.id); };
const pic = p => el('img', { src: src(p), alt: p.name, loading: 'lazy', decoding: 'async' });
const detail = p => p.best?.[p.group];
const folders = (g, p) => { const d = g[0] !== '~' && detail(p); return d && d !== title(g) ? [title(g), d] : [title(g)]; };
const unsure = p => p.gap < .1 && !p.manual;
const tally = l => { const n = {}; for (const p of l) { const d = detail(p); if (d) n[d] = (n[d] || 0) + 1; } return Object.entries(n).sort((a, b) => b[1] - a[1]); };
const matches = p => { const q = plain($('q').value.trim()); return !q || plain([p.name, title(p.group), detail(p) || '', ...p.tags].join(' ')).includes(q); };
function members(g) {
  const all = sets[g] ? sets[g].flat().map(i => photos.get(i)).filter(Boolean) : [...photos.values()].filter(p => g === CHECK ? unsure(p) : p.group === g).sort((a, b) => b.date - a.date);
  return all.filter(p => matches(p) && (!part || g !== view || detail(p) === part));
}
function albums() {
  const n = {}; for (const p of photos.values()) if (matches(p)) n[p.group] = (n[p.group] || 0) + 1;
  const l = Object.keys(n).sort((a, b) => (a === 'other') - (b === 'other') || n[b] - n[a]);
  return [...[EXACT, DUP, CHECK].filter(g => members(g).length), ...l];
}
function render() {
  $('empty').hidden = photos.size > 0;
  const stale = [...photos.values()].filter(p => p.v !== VER).length;
  $('old').hidden = !stale || busy; $('old').textContent = `Η αναγνώριση βελτιώθηκε. Για ${count(stale)} που αναλύθηκαν παλιότερα, διάλεξε ξανά τον ίδιο φάκελο. Όσα άλμπουμ έφτιαξες εσύ μένουν όπως είναι.`; $('home').hidden = !photos.size || !!view; $('view').hidden = !view;
  if (!view) {
    const l = albums(), extra = sets[EXACT].reduce((a, s) => a + s.length - 1, 0);
    $('finddup').textContent = `Διπλές: ${extra}`;
    $('albums').replaceChildren(...l.map(g => {
      const m = members(g), k = Math.min(3, m.length);
      return el('button', { className: 'album', onclick: () => open(g) }, el('div', { className: `mos n${k}` }, ...m.slice(0, k).map(pic)), el('b', { textContent: title(g) }), el('span', { textContent: count(m.length) }), ...g[0] === '~' ? [] : [el('small', { textContent: tally(m).slice(0, 3).map(x => x[0]).filter(d => d !== title(g)).join(', ') })]);
    }));
    if (!l.length) $('albums').textContent = 'Καμία φωτογραφία δεν ταιριάζει στην αναζήτηση.';
    return;
  }
  const m = members(view); if (!m.length) return open(part ? view : null);
  const keep = part; part = null; const l = view[0] === '~' ? [] : tally(members(view)), total = members(view).length; part = keep;
  $('parts').hidden = l.length < 2;
  $('parts').replaceChildren(...[[null, total], ...l].map(([d, n]) => {
    const b = el('button', { textContent: `${d || 'Όλες'} ${n}`, onclick: () => { part = d; picked.clear(); render(); } }); b.setAttribute('aria-pressed', part === d); return b;
  }));
  $('vt').textContent = title(view); $('ren').hidden = $('delalb').hidden = view[0] === '~'; $('seldup').hidden = !sets[view];
  $('selbtn').textContent = selecting ? 'Τέλος επιλογής' : 'Επιλογή πολλών';
  const cell = p => {
    const b = el('button', { className: 'ph', onclick: () => { if (!selecting) return show(p.id); picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id); b.setAttribute('aria-pressed', picked.has(p.id)); bar(); } }, pic(p));
    if (selecting) b.setAttribute('aria-pressed', picked.has(p.id)); return b;
  };
  $('grid').replaceChildren(...sets[view]
    ? sets[view].flatMap((s, i) => { const l = s.map(k => photos.get(k)).filter(p => p && matches(p)); return l.length ? [el('div', { className: 'sep', textContent: `Σετ ${i + 1}: ${count(l.length)}` }), ...l.map(cell)] : []; })
    : m.map(cell));
  bar();
}
function bar() {
  $('sel').hidden = !selecting; $('seln').textContent = `Επιλεγμένες: ${picked.size}`; $('rm').disabled = $('mv').disabled = !picked.size;
  if (selecting) options($('mv'), null);
}
function options(s, current) {
  const own = Object.keys(names).filter(k => !GROUPS[k]);
  s.replaceChildren(...current ? [] : [el('option', { value: '', textContent: 'Μετακίνηση σε…' })],
    ...[...Object.keys(GROUPS), ...own].map(g => el('option', { value: g, textContent: title(g) })), el('option', { value: '+', textContent: 'Νέο άλμπουμ' }));
  s.value = current || '';
}
function open(g) { view = g; part = null; selecting = false; picked.clear(); $('renf').hidden = true; render(); if (g) scrollTo(0, $('view').offsetTop - 12); }

/* ---------- Αλλαγές και αναίρεση ---------- */
let undo, timer;
function note(text, back) {
  $('toast').firstChild.textContent = text; undo = back; $('toast').lastChild.hidden = !back; $('toast').hidden = false;
  clearTimeout(timer); timer = setTimeout(() => { $('toast').hidden = true; }, back ? 8000 : 4000);
}
$('toast').lastChild.onclick = () => { $('toast').hidden = true; undo?.(); };
function move(ids, g) {
  const isNew = g === '+';
  if (isNew) { let n = 1; const taken = new Set([...Object.values(GROUPS), ...Object.values(names)]); while (taken.has(`Νέο άλμπουμ ${n}`)) n++; g = `u${Date.now()}`; names[g] = `Νέο άλμπουμ ${n}`; saveNames(); }
  const l = ids.map(i => photos.get(i)), was = l.map(p => [p.group, p.manual]);
  l.forEach(p => { p.group = g; p.manual = true; }); save(l); selecting = false; picked.clear();
  if (isNew) { open(g); rename(); } else render();
  note(`Στο «${title(g)}»: ${count(l.length)}.`, () => { l.forEach((p, i) => { [p.group, p.manual] = was[i]; }); save(l.filter(p => photos.has(p.id))); render(); });
}
function remove(ids, text) {
  const l = ids.map(i => photos.get(i)); ids.forEach(i => photos.delete(i));
  store('photos', s => { ids.forEach(i => s.delete(i)); }); selecting = false; picked.clear(); findSimilar(); render();
  note(text, () => { l.forEach(p => photos.set(p.id, p)); save(l); findSimilar(); render(); });
}
function rename() { $('renf').hidden = false; $('renv').value = title(view); $('renv').focus(); $('renv').select(); }

/* ---------- Προβολή μίας φωτογραφίας ---------- */
let cur, full;
function show(id) {
  const p = photos.get(id), f = originals.get(id); cur = id; if (full) URL.revokeObjectURL(full); full = f && !droid && URL.createObjectURL(f);
  $('big').onerror = () => { $('big').onerror = null; $('big').src = src(p); };
  $('big').src = droid ? `/full/${p.mid}` : full || src(p); $('big').alt = p.name; $('nm').textContent = p.name;
  $('tg').textContent = [new Date(p.date).toLocaleDateString('el-GR'), p.tags.length && `Αναγνωρίστηκαν: ${p.tags.join(', ')}`].filter(Boolean).join('. ');
  const ask = view && unsure(p); $('ask').hidden = !ask;
  if (ask) $('ask').replaceChildren(el('span', { textContent: 'Τι δείχνει;' }), ...[p.group, p.alt].filter(Boolean).map(g => el('button', { textContent: title(g), onclick: () => confirm(p, g) })));
  options($('one'), p.group); const l = members(view); $('prev').disabled = l[0]?.id === id; $('next').disabled = l.at(-1)?.id === id;
  if (!$('dlg').open) $('dlg').showModal();
}
function confirm(p, g) {   // κλειδώνει την απάντηση και πάει στην επόμενη
  const l = members(view), next = l[l.indexOf(p) + 1]; p.group = g; p.manual = true; save([p]); render();
  if (view && next && members(view).includes(next)) show(next.id); else $('dlg').close();
}
const step = d => { const l = members(view), p = l[l.findIndex(x => x.id === cur) + d]; if (p) show(p.id); };
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1); $('close').onclick = () => $('dlg').close();
$('dlg').onkeydown = e => { if (e.target !== $('one')) { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); } };
$('dlg').onclick = e => { if (e.target === $('dlg')) $('dlg').close(); };
$('dlg').onclose = () => { if (full) URL.revokeObjectURL(full); full = null; $('big').onerror = null; $('big').removeAttribute('src'); };
$('one').onchange = e => { $('dlg').close(); move([cur], e.target.value); };

/* ---------- Λήψη ZIP ---------- */
const inClaude = !!window.claude?.use;
const saver = inClaude ? window.claude.use('downloads').catch(() => null) : null;
saver?.then(s => { if (!s) $('zipall').hidden = $('zipone').hidden = true; });
async function zip(groups, filename) {
  // Οι «παρόμοιες λήψεις» είναι όψη των ίδιων αρχείων: δεν μπαίνουν δεύτερη φορά στο συνολικό ZIP.
  if (droid) {
    const l = groups.flatMap(g => members(g).map(p => ({ p, folder: folders(g, p), file: p }))), paths = zipPaths(l);
    try { const miss = await droid('zip', { name: filename, items: l.map(({ p }, i) => ({ id: p.mid, path: paths[i], date: p.date })) }); if (miss !== false) note(miss ? `Το ZIP αποθηκεύτηκε. Φωτογραφίες που δεν υπάρχουν πια: ${miss}.` : 'Το ZIP αποθηκεύτηκε.'); }
    catch (e) { console.warn(e); note('Το ZIP δεν ολοκληρώθηκε. Έλεγξε τον ελεύθερο χώρο.'); }
    return;
  }
  const l = groups.flatMap(g => members(g).map(p => ({ folder: folders(g, p), file: originals.get(p.id) }))), ready = l.filter(x => x.file);
  if (!ready.length) return note('Για λήψη, διάλεξε ξανά τις ίδιες φωτογραφίες. Δεν θα ξαναγίνει ανάλυση.');
  if (ready.reduce((a, x) => a + x.file.size, 0) > 3.9e9 || ready.length > 65000) return note('Είναι πάνω από 4 GB. Κατέβασε τα άλμπουμ ένα ένα.');
  const b = [$('zipall'), $('zipone')]; b.forEach(x => { x.disabled = true; });
  try {
    const data = await makeZip(ready, n => note(`Ετοιμάζεται το ZIP: ${n} από ${ready.length}`));
    if (inClaude) await (await saver).save({ filename, data });
    else { const u = URL.createObjectURL(data); el('a', { href: u, download: filename }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
    const miss = l.length - ready.length;
    note(miss ? `Έτοιμο, αλλά λείπουν ${miss}: διάλεξέ τες ξανά για να μπουν στο ZIP.` : 'Το ZIP είναι έτοιμο.');
  } catch (e) {
    console.warn(e); note(e?.code === 'declined' ? 'Η λήψη ακυρώθηκε.' : e?.code === 'too_large' ? 'Το ZIP είναι πολύ μεγάλο. Κατέβασε τα άλμπουμ ένα ένα.' : e?.code === 'host_unavailable' ? 'Η λήψη δεν γίνεται εδώ. Άνοιξε τη σελίδα σε browser.' : 'Η λήψη δεν ολοκληρώθηκε. Δοκίμασε ξανά.');
  }
  b.forEach(x => { x.disabled = false; });
}

/* ---------- Κουμπιά ---------- */
$('pick').onclick = () => $('files').click(); $('pickdir').onclick = () => droid ? scan() : $('dir').click();
$('pickdir').hidden = $('hint').hidden = !droid && !('webkitdirectory' in HTMLInputElement.prototype);
for (const i of ['files', 'dir']) $(i).onchange = e => { const l = [...e.target.files]; e.target.value = ''; addFiles(l); };
$('demo').onclick = async () => {
  try {
    addFiles(await Promise.all(['chelsea', 'coffee', 'astronaut', 'rocket', 'flower', 'china'].map(async n => {
      const r = await fetch(`samples/${n}.jpg`); if (!r.ok) throw Error(r.status);
      return new File([await r.blob()], `δείγμα-${n}.jpg`, { type: 'image/jpeg', lastModified: 1735689600000 });
    })));
  } catch { $('msg').textContent = 'Τα δείγματα δεν φορτώθηκαν. Δοκίμασε ξανά.'; }
};
$('stop').onclick = () => { stopped = true; };
$('q').oninput = render; $('back').onclick = () => open(null);
$('clear').onclick = () => remove([...photos.keys()], 'Τα άλμπουμ καθάρισαν. Τα αρχεία σου δεν πειράχτηκαν.');
$('selbtn').onclick = () => { selecting = !selecting; picked.clear(); render(); };
$('all').onclick = () => { members(view).forEach(p => picked.add(p.id)); render(); };
$('mv').onchange = e => { if (e.target.value) move([...picked], e.target.value); };
const drop = ids => droid ? erase(ids) : remove(ids, `Διαγράφηκε από την εφαρμογή: ${count(ids.length)}. Στη συσκευή δεν άλλαξε τίποτα.`);
$('rm').onclick = () => drop([...picked]);
$('del1').onclick = () => { $('dlg').close(); drop([cur]); };
$('delalb').onclick = () => drop(members(view).map(p => p.id));
// Από κάθε σετ κρατά το μεγαλύτερο αρχείο (στα ίσα, το παλαιότερο) και επιλέγει τα υπόλοιπα, για έλεγχο πριν τη διαγραφή.
$('seldup').onclick = () => {
  const shown = new Set(members(view).map(p => p.id)); selecting = true; picked.clear();
  for (const s of sets[view]) [...s].sort((a, b) => sizeOf(b) - sizeOf(a) || photos.get(a).date - photos.get(b).date).slice(1).forEach(id => shown.has(id) && picked.add(id));
  render();
};
$('ren').onclick = () => $('renf').hidden ? rename() : ($('renf').hidden = true);
$('renf').onsubmit = e => { e.preventDefault(); const v = $('renv').value.trim(); if (v) { names[view] = v; saveNames(); } $('renf').hidden = true; render(); };
$('zipall').onclick = () => zip(albums().filter(g => g[0] !== '~'), 'φωτογραφίες.zip');
$('finddup').onclick = () => {
  $('q').value = ''; const g = [EXACT, DUP].find(k => sets[k].length);
  if (g) open(g);
  if (g !== EXACT) note(g ? 'Δεν βρέθηκαν ίδια αρχεία. Αυτές είναι παρόμοιες λήψεις.' : 'Δεν βρέθηκαν διπλές ή παρόμοιες.');
};
$('zipone').onclick = () => zip([view], `${title(view)}.zip`);
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); addFiles(e.dataTransfer.files); });

/* ---------- Μόνο στην εφαρμογή Android ---------- */
let gallery = [], canTrash = true;
async function sync(ask) {   // διαβάζει μόνο τη λίστα της συλλογής, όχι τις εικόνες
  const r = await droid('list', { ask }); canTrash = r.canTrash;
  gallery = r.items.map(([mid, name, size, lastModified, taken, bucket]) => ({ mid, name, size, lastModified, taken, bucket }));
  if (r.access === 'full') {   // ό,τι σβήστηκε από αλλού φεύγει και από εδώ
    const there = new Set(gallery.map(f => `m${f.mid}|${f.size}|${f.lastModified}`)), ids = new Set(gallery.map(f => f.mid)), gone = [...photos.values()].filter(p => !ids.has(p.mid) || (p.id.startsWith('m') && !there.has(p.id))).map(p => p.id);
    if (gone.length) { gone.forEach(i => photos.delete(i)); await store('photos', s => { gone.forEach(i => s.delete(i)); }); }
    droid('prune', { ids: [...ids] });
  }
  const n = {}, was = $('bucket').value; gallery.forEach(f => { n[f.bucket] = (n[f.bucket] || 0) + 1; });
  $('bucket').replaceChildren(el('option', { value: '', textContent: `Όλοι οι φάκελοι (${gallery.length})` }), ...Object.entries(n).sort((a, b) => b[1] - a[1]).map(([b, k]) => el('option', { value: 'b' + b, textContent: `${b || 'Χωρίς όνομα'} (${k})` })));
  $('bucket').value = was in { '': 1 } || n[was.slice(1)] ? was : ''; $('bucket').hidden = !gallery.length; fresh();
  return r.access;
}
const chosen = () => gallery.filter(f => !$('bucket').value || 'b' + f.bucket === $('bucket').value);
function fresh() {
  const k = chosen().filter(f => photos.get(`m${f.mid}|${f.size}|${f.lastModified}`)?.v !== VER).length;
  $('hint').textContent = !gallery.length ? 'Στην πρώτη σάρωση θα σου ζητηθεί άδεια για τις φωτογραφίες.' : k ? `Χωρίς ανάλυση: ${count(k)}. Μπορείς να διακόψεις και να συνεχίσεις αργότερα.` : 'Όλες οι φωτογραφίες έχουν αναλυθεί.';
}
async function scan() {
  if (busy) return;
  try {
    const access = await sync(true); $('msg').textContent = '';
    if (access === 'none') { $('msg').replaceChildren('Χωρίς άδεια για τις φωτογραφίες η εφαρμογή δεν μπορεί να συνεχίσει. ', el('button', { textContent: 'Άνοιγμα ρυθμίσεων', onclick: () => droid('settings') })); return; }
    if (!gallery.length) { $('msg').textContent = 'Δεν βρέθηκαν φωτογραφίες στη συσκευή.'; return; }
    await addFiles(chosen()); fresh();
    if (access === 'partial') note('Έχεις δώσει άδεια μόνο για μερικές φωτογραφίες.');
  } catch (e) { console.warn(e); $('msg').textContent = 'Η συλλογή δεν διαβάστηκε. Δοκίμασε ξανά.'; }
}
let doomed = [];
function erase(ids) {
  doomed = ids; $('delt').textContent = `Διαγραφή από το κινητό: ${count(ids.length)}`; $('totrash').hidden = !canTrash;
  $('deld').textContent = canTrash ? 'Στον κάδο μένουν περίπου 30 ημέρες και μετά ελευθερώνεται ο χώρος. Η οριστική διαγραφή δεν αναιρείται.' : 'Η διαγραφή είναι οριστική και δεν αναιρείται.';
  $('del').showModal();
}
async function eraseNow(trash) {
  $('del').close(); const by = new Map(doomed.map(i => [photos.get(i)?.mid, i]));
  try {
    const gone = (await droid('delete', { ids: [...by.keys()].filter(Boolean), trash })).map(m => by.get(m));
    if (!gone.length) return note('Δεν διαγράφηκε καμία φωτογραφία.');
    remove(gone, ''); const g = new Set(gone.map(i => +i.slice(1).split('|')[0])); gallery = gallery.filter(f => !g.has(f.mid)); fresh();
    note(trash ? `Στον κάδο: ${count(gone.length)}.` : `Διαγράφηκε οριστικά από το κινητό: ${count(gone.length)}.`);
  } catch (e) { console.warn(e); note('Η διαγραφή δεν έγινε. Δοκίμασε ξανά.'); }
}
$('totrash').onclick = () => eraseNow(true); $('forever').onclick = () => eraseNow(false); $('keep').onclick = () => $('del').close();
if (droid) {
  $('pickdir').textContent = 'Σάρωση φωτογραφιών'; $('pick').hidden = $('demo').hidden = $('cred').hidden = true; $('bucket').onchange = fresh; fresh();
  $('empty').textContent = 'Τα άλμπουμ θα εμφανιστούν εδώ. Για μεγάλη συλλογή, βάλε το κινητό στον φορτιστή ή ξεκίνα από έναν φάκελο.';
  $('about').textContent = 'Η αυτόματη ομαδοποίηση κάνει και λάθη. Όσες δεν είναι σίγουρες μπαίνουν και στο «Για έλεγχο». Η «Διαγραφή» σβήνει τις φωτογραφίες από το κινητό, αφού το επιβεβαιώσεις. Ο «Καθαρισμός» σβήνει μόνο τα άλμπουμ της εφαρμογής.';
  window.droidStep = (n, all) => note(`Ετοιμάζεται το ZIP: ${n} από ${all}`);
  window.droidBack = () => { const d = document.querySelector('dialog[open]'); if (d) d.close(); else if (view) open(null); else return false; return true; };
}

names = await store('meta', s => s.get('names')) || {};
for (const p of await store('photos', s => s.getAll()) || []) photos.set(p.id, p);
findSimilar(); render();
if (droid) sync(false).then(() => { findSimilar(); render(); }, console.warn);
