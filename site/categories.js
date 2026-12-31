// Οι ομάδες, και πώς βγαίνει η απόφαση από τα δύο μοντέλα.
// Οι λεπτομέρειες (Παραλία, Πίτσα…) ορίζονται στο tools/concepts.txt.
export const GROUPS = {
  people: 'Άνθρωποι', dogs: 'Σκύλοι', cats: 'Γάτες', birds: 'Πουλιά', animals: 'Άλλα ζώα',
  food: 'Φαγητό και ποτό', nature: 'Φύση και θάλασσα', plants: 'Φυτά και λουλούδια',
  city: 'Κτίρια και πόλη', vehicles: 'Οχήματα και ταξίδι', home: 'Σπίτι', tech: 'Τεχνολογία',
  sport: 'Αθλητισμός', clothes: 'Ρούχα και αξεσουάρ', music: 'Μουσική',
  docs: 'Έγγραφα', screens: 'Στιγμιότυπα οθόνης', other: 'Διάφορα'
};

const el = (g, s) => s.split(',').map(p => { const [en, gr] = p.split(':'); return [en, [g, gr]]; });
export const COCO = Object.fromEntries([
  ...el('people', 'person:άνθρωπος'), ...el('dogs', 'dog:σκύλος'), ...el('cats', 'cat:γάτα'), ...el('birds', 'bird:πουλί'),
  ...el('animals', 'horse:άλογο,sheep:πρόβατο,cow:αγελάδα,elephant:ελέφαντας,bear:αρκούδα,zebra:ζέβρα,giraffe:καμηλοπάρδαλη'),
  ...el('vehicles', 'bicycle:ποδήλατο,car:αυτοκίνητο,motorcycle:μοτοσικλέτα,airplane:αεροπλάνο,bus:λεωφορείο,train:τρένο,truck:φορτηγό,boat:σκάφος'),
  ...el('city', 'traffic light:φανάρι,stop sign:πινακίδα,fire hydrant:κρουνός,bench:παγκάκι,parking meter:παρκόμετρο'),
  ...el('food', 'bottle:μπουκάλι,wine glass:ποτήρι,cup:κούπα,fork:πιρούνι,knife:μαχαίρι,spoon:κουτάλι,bowl:μπολ,banana:μπανάνα,apple:μήλο,sandwich:σάντουιτς,orange:πορτοκάλι,broccoli:μπρόκολο,carrot:καρότο,hot dog:χοτ ντογκ,pizza:πίτσα,donut:ντόνατ,cake:κέικ'),
  ...el('home', 'chair:καρέκλα,couch:καναπές,bed:κρεβάτι,dining table:τραπέζι,toilet:τουαλέτα,microwave:μικροκύματα,oven:φούρνος,toaster:τοστιέρα,sink:νεροχύτης,refrigerator:ψυγείο,clock:ρολόι,vase:βάζο,teddy bear:αρκουδάκι'),
  ...el('plants', 'potted plant:γλάστρα'),
  ...el('tech', 'tv:οθόνη,laptop:λάπτοπ,mouse:ποντίκι,remote:τηλεχειριστήριο,keyboard:πληκτρολόγιο,cell phone:κινητό'),
  ...el('sport', 'frisbee:φρίσμπι,skis:σκι,snowboard:snowboard,sports ball:μπάλα,kite:χαρταετός,baseball bat:ρόπαλο,skateboard:skateboard,surfboard:σανίδα σερφ,tennis racket:ρακέτα'),
  ...el('clothes', 'backpack:σακίδιο,umbrella:ομπρέλα,handbag:τσάντα,tie:γραβάτα,suitcase:βαλίτσα'),
  ...el('docs', 'book:βιβλίο')
]);


// Τα έπιπλα είναι συνήθως φόντο. Τα κατοικίδια ο ανιχνευτής σπάνια τα μπερδεύει.
const WEIGHT = { home: .35, dogs: 2, cats: 2, birds: 2 };
let K;   // { concepts: [[ομάδα, λεπτομέρεια]], own: περιγραφή -> λεπτομέρεια, vec }
export function setConcepts(j) { K = { ...j, vec: Int8Array.from(atob(j.vec), c => c.charCodeAt(0)) }; }
const softmax = (v, t) => { const m = Math.max(...v), e = v.map(x => Math.exp(t * (x - m))), s = e.reduce((a, b) => a + b); return e.map(x => x / s); };

// feature: διάνυσμα 512 θέσεων της εικόνας. objects: [{ name, score, area }].
export function decide({ name, feature, objects }) {
  const sim = new Array(K.concepts.length).fill(-1);
  K.own.forEach((c, i) => { let d = 0; for (let k = 0, o = i * 512; k < 512; k++) d += feature[k] * K.vec[o + k]; sim[c] = Math.max(sim[c], d * K.scale); });
  const s = {}, best = {}, count = {}, det = {};
  softmax(sim, 40).forEach((p, c) => { const [g, d] = K.concepts[c]; s[g] = (s[g] || 0) + p; if (!best[g] || p > best[g][1]) best[g] = [d, p]; });
  for (const o of objects) {
    const m = COCO[o.name]; if (!m || (o.area > .95 && o.score < .6)) continue;   // αβέβαιο «όλο το κάδρο» = θόρυβος
    count[m[1]] = (count[m[1]] || 0) + 1;
    det[m[0]] = Math.max(det[m[0]] || 0, o.score * Math.sqrt(o.area) * (WEIGHT[m[0]] || 1));
  }
  for (const g in det) s[g] = (s[g] || 0) + .6 * det[g];
  const [[g1, v1], [g2, v2]] = Object.entries(s).sort((a, b) => b[1] - a[1]);
  const shot = /screen[\s_-]?shot|screen[\s_-]?cap|στιγμι[οό]τυπο/i.test(name.normalize('NFC')), group = shot ? 'screens' : g1;
  const scenes = softmax(sim, 80).map((p, c) => [p, K.concepts[c][1]]).filter(x => x[0] > .15).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  return {
    group, alt: shot ? null : g2, gap: shot ? 1 : v1 - v2,
    best: Object.fromEntries(Object.entries(best).map(([g, b]) => [g, b[0]])),
    tags: [...scenes, ...Object.entries(count).map(([n, k]) => k > 1 ? `${n} (${k})` : n)]
  };
}
