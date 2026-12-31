// Μικρό ZIP χωρίς συμπίεση: οι φωτογραφίες είναι ήδη συμπιεσμένες, άρα γλιτώνουμε CPU.
const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = b => { let c = -1; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };

// Μοναδική διαδρομή για κάθε αρχείο μέσα στο ZIP.
export function zipPaths(files) {
  const used = new Set();
  return files.map(({ folder, file }) => {
    const safe = t => t.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+/, '-') || '-';
    const m = safe(file.name).match(/^(.*?)(\.[^.]*)?$/); let path, k = 1;
    do path = `${folder.map(safe).join('/')}/${m[1]}${k > 1 ? ` (${k})` : ''}${m[2] || ''}`; while (used.has(path.toLowerCase()) && k++);
    used.add(path.toLowerCase()); return path;
  });
}
export async function makeZip(files, onStep = () => {}) {
  const parts = [], dir = [], paths = zipPaths(files), enc = new TextEncoder(); let off = 0, n = 0;
  for (const { file } of files) {
    const name = enc.encode(paths[n]), sum = crc(new Uint8Array(await file.arrayBuffer()));
    const d = new Date(file.lastModified), y = Math.max(1980, d.getFullYear());
    const core = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0x800], [4, 0], [6, d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1],
     [8, (y - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate()], [22, name.length], [24, 0]].forEach(([o, v]) => core.setUint16(o, v, true));
    core.setUint32(10, sum, true); core.setUint32(14, file.size, true); core.setUint32(18, file.size, true);
    parts.push(new Uint8Array([80, 75, 3, 4]), core.buffer, name, file);
    const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, off, true);
    dir.push(new Uint8Array([80, 75, 1, 2, 20, 0]), core.buffer, tail.buffer, name);
    off += 30 + name.length + file.size; onStep(++n);
  }
  const size = dir.reduce((a, p) => a + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, n, true); end.setUint16(10, n, true);
  end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
}
