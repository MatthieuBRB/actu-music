'use strict';
/* Mes nouveautés : site statique, sans serveur. Connexion Spotify par PKCE (aucun secret).
   Tout reste dans le navigateur ; seules les API de Spotify sont appelées. */
const $ = i => document.getElementById(i);
const API = 'https://api.spotify.com/v1', ACC = 'https://accounts.spotify.com';
const SCOPES = 'user-follow-read user-top-read user-library-read playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public';
const REDIR = location.origin + location.pathname.replace(/index\.html$/, '');
const NOM_LISTE = 'Nouveautés', JOUR = 864e5;
const lit = (k, d) => { try { const v = localStorage.getItem('nv.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const ecrit = (k, v) => { try { v === null ? localStorage.removeItem('nv.' + k) : localStorage.setItem('nv.' + k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } };
const dort = ms => new Promise(r => setTimeout(r, ms));
const h = (t, p = {}, ...c) => { const e = document.createElement(t); for (const [k, v] of Object.entries(p)) if (k === 'on') e.addEventListener('click', v); else if (k in e) e[k] = v; else e.setAttribute(k, v); e.append(...c.filter(x => x !== null && x !== undefined && x !== false)); return e; };
const plat = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s*[([].*?[)\]]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/* Versions live : « (Live at…) », « - Live », « … Live 25 », « Live Session », « en concert », « Unplugged ». Pas « Live Forever » ni « Long Live ». */
const LIVE = [/[([]\s*live\b/i, /\blive\s*[)\]]/i, /\s[-–—:|]\s*live\b(?!\s+(your|my|for|forever|and|it|like|a|the|to|life)\b)/i, /\blive\s+(at|from|à|au|aux|sessions?|version|acoustic|acoustique|album|edition|recording|performance|performed|(19|20)\d{2})\b/i, /\blive\s+on\s+(kexp|bbc|tour|stage|fip|tv)\b/i, /\b(en|in)\s+concert\b|\bunplugged\b/i, /(?<!\b(i|we|you|they|to|long|that|people|never|lets|let|gonna|us|me|who|cannot|can.?t|don.?t|and|or|how|where|why|still|must|will|ll|wanna))\s+live(\s+\d{2,4})?\s*$/i];
const live = t => LIVE.some(x => x.test(String(t || '')));
/* Un même morceau a souvent plusieurs identifiants Spotify (single, album, version explicite) : on compare titre et artiste principal */
const net = x => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || String(x || '').trim();
const MEME = '(?:explicit|clean|radio edit|original mix|original version|album version|single version)';
const BANAL = /^(intro|outro|interlude|prelude|skit|introduction|interlude \d+|untitled)$/;   // des morceaux différents portent ces titres : jamais des doublons
const cleTitre = (nom, art) => { const n = net(String(nom).replace(/\s*[([](?:feat|ft|featuring|with|avec)\b[^)\]]*[)\]]/gi, '').replace(/\s+(?:feat|ft|featuring)\b\.?\s.*$/i, '').replace(new RegExp(`\\s*[([]${MEME}[)\\]]|\\s+-\\s+${MEME}\\s*$`, 'gi'), '')); return BANAL.test(n) ? '' : n + '|' + net(art); };
const isoJour = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const etat = t => { $('etat').textContent = t; };

/* ---------- Connexion ---------- */
let jeton = lit('jeton', null), moi = null, listes = [], suivis = [], decouv = null, vue = 'autres';
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function connecter() {
  const verif = b64(crypto.getRandomValues(new Uint8Array(48))), st = b64(crypto.getRandomValues(new Uint8Array(16)));
  ecrit('pkce', { verif, st });
  const defi = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verif)));
  location.assign(ACC + '/authorize?' + new URLSearchParams({ client_id: lit('cid', ''), response_type: 'code', redirect_uri: REDIR, code_challenge_method: 'S256', code_challenge: defi, state: st, scope: SCOPES }));
}
async function demandeJeton(corps) {
  const r = await fetch(ACC + '/api/token', { method: 'POST', body: new URLSearchParams({ client_id: lit('cid', ''), ...corps }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error_description || d.error || 'connexion refusée'); e.code = r.status; throw e; }
  jeton = { a: d.access_token, r: d.refresh_token || (jeton && jeton.r), fin: Date.now() + (d.expires_in - 60) * 1000, s: d.scope || (jeton && jeton.s) || '' };
  ecrit('jeton', jeton);
}
let renouv = null;
async function valide() {
  if (jeton && Date.now() < jeton.fin) return;
  if (!jeton || !jeton.r) throw Object.assign(new Error('session'), { code: 401 });
  renouv ||= demandeJeton({ grant_type: 'refresh_token', refresh_token: jeton.r }).finally(() => { renouv = null; });
  try { await renouv; } catch (e) { if (e.code >= 400 && e.code < 500) e.code = 401; throw e; }
}
function deconnecter(msg) { jeton = null; ecrit('jeton', null); montrer('connexion'); etat(msg || ''); }
const montrer = n => { for (const i of ['reglage', 'connexion', 'appli', 'automatique']) $(i).hidden = i !== n; $('compte').hidden = n !== 'appli'; };

/* ---------- Appels à Spotify : un à la fois, espacés ----------
   Spotify limite ses adresses par groupes : une pause demandée ne bloque que la famille concernée. */
let pauses = lit('pauses', {});
{ const v = lit('pause', 0); if (v > Date.now()) { pauses.artists = v; ecrit('pauses', pauses); } ecrit('pause', null); }
const famille = c => (c.startsWith('http') ? new URL(c).pathname.replace('/v1', '') : c).split(/[/?]/)[1];
let enCours = 0; const attente = [];
async function api(chemin, opt) {         // ce que tu demandes : trois requêtes à la fois au plus
  if (enCours >= 3) await new Promise(r => attente.push(r));
  enCours++; try { return await appel(chemin, opt); } finally { enCours--; attente.shift()?.(); }
}
let file = Promise.resolve();             // tâches de fond : une par une, seulement quand rien d'autre n'attend
const fond = chemin => { const p = file.then(async () => { while (enCours) await dort(80); return appel(chemin); }); file = p.catch(() => {}).then(() => dort(120)); return p; };
async function appel(chemin, { method = 'GET', corps } = {}) {
  let refait = false; const fam = famille(chemin);
  for (let essai = 0; ; essai++) {
    if (pauses[fam] > Date.now()) throw Object.assign(new Error('quota'), { code: 429, jusqu: pauses[fam] });
    await valide();
    const a = jeton.a, r = await fetch(chemin.startsWith('http') ? chemin : API + chemin, { method, headers: { Authorization: 'Bearer ' + a, ...(corps ? { 'Content-Type': 'application/json' } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : {}; }
    if (r.status === 401 && !refait) { refait = true; if (jeton && jeton.a === a) jeton.fin = 0; continue; }
    if (r.status === 429) {
      const s = Number(r.headers.get('Retry-After')) || 5 * 2 ** essai;
      if (s <= 30 && essai < 4) { await dort(s * 1000 + 300); continue; }
      const jusqu = Date.now() + Math.max(s, 60) * 1000; pauses[fam] = jusqu; ecrit('pauses', pauses);
      throw Object.assign(new Error('quota'), { code: 429, jusqu });
    }
    if (r.status >= 500 && method === 'GET' && essai < 2) { await dort(1500 * (essai + 1)); continue; }
    const d = await r.json().catch(() => ({}));
    throw Object.assign(new Error((d.error && d.error.message) || 'erreur ' + r.status), { code: r.status });
  }
}
async function tout(chemin, lire = x => x) { const l = []; for (let u = chemin; u;) { const p = lire(await api(u)); l.push(...p.items.filter(Boolean)); u = p.next; } return l; }
const quand = t => new Date(t).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
function explique(e) {
  if (e.code === 'absent') return 'Cet album est introuvable sur Spotify.';
  if (e.code === 401) { deconnecter('Ta session Spotify a expiré. Reconnecte-toi.'); return ''; }
  if (e.code === 429) return 'Spotify demande une pause jusqu’à ' + quand(e.jusqu) + '. Ce qui est déjà trouvé reste affiché.';
  if (e.code === 403) return 'Spotify refuse l’accès. Vérifie que ton compte est Premium et que c’est bien celui qui a créé l’application.';
  if (e instanceof TypeError) return 'Spotify est injoignable. Vérifie ta connexion internet.';
  return 'Spotify a répondu : ' + e.message;
}

for (const k of ['cache', 'synchro', 'usage', 'plafond', 'auto', 'menage', 'types', 'jours', 'v8']) ecrit(k, null);   // restes de l'ancien onglet « Mes artistes »
/* La croix veut dire « pas intéressé ». Les cartes masquées avant ce changement sont simplement retirées (remise à zéro du 18/12/2026) */
if (lit('nonmerci', null) === null) { ecrit('retires', lit('masques', [])); ecrit('masques', null); ecrit('nonmerci', []); }
const faits = lit('faits', {}), masques = new Set(lit('nonmerci', [])), retires = new Set(lit('retires', []));
const pasArt = s => s.inc && masques.has('pa:' + plat(s.art)), masque = s => masques.has(s.id) || pasArt(s);   // pour un album incontournable, c'est l'artiste qui n'intéresse pas
const allege = a => ({ id: a.id, nom: a.name, art: a.artists.map(x => x.name).join(', '), date: a.release_date, n: a.total_tracks, type: a.album_type, img: ((a.images || []).find(i => i.width && i.width <= 320) || (a.images || [])[0] || {}).url || '', url: (a.external_urls || {}).spotify || 'https://open.spotify.com/album/' + a.id });
const genre = s => s.type === 'album' || s.n >= 4 ? 'album' : 'single';
/* Émissions de radio et mix publiés comme des albums : signalés, et laissés de côté par « Tout cocher » */
const emission = s => s.n > 3 && /\b(episode|épisode|radio ?show|dj mix|mixed by|yearmix|year mix)\b|\basot \d|\bradio\b.*\d{2,}/i.test(s.nom);
const libelle = s => emission(s) ? 'Émission ou mix' : s.type === 'album' ? 'Album' : s.n >= 4 ? 'EP' : 'Single';
/* ---------- Découvertes : liste préparée chaque semaine, retrouvée sur Spotify ---------- */
const trouve = lit('trouve', {});
const cleAlb = (art, t) => plat(art) + '|' + plat(t), RATTRAPAGE = 8;   // albums montrés par partie
async function idSpotify(s) {              // une découverte n'est cherchée sur Spotify que lorsque tu t'en sers
  if (!s.cle) return s.id; const m = trouve[s.cle]; if (m && m.id) return m.id;
  for (const q of [`album:"${s.nom}" artist:"${s.art}"`, `${s.art} ${s.nom}`]) {
    const l = (((await api('/search?' + new URLSearchParams({ q, type: 'album', limit: 10 }))).albums || {}).items || []).filter(Boolean).sort((x, y) => Math.abs(x.total_tracks - s.n) - Math.abs(y.total_tracks - s.n));
    const a = l.find(x => x.artists.some(y => plat(y.name) === plat(s.art)) && (plat(x.name) === plat(s.nom) || plat(x.name).startsWith(plat(s.nom) + ' ')));
    if (a) { trouve[s.cle] = allege(a); ecrit('trouve', trouve); return a.id; }
  }
  throw Object.assign(new Error('introuvable'), { code: 'absent' });
}
const lienAlb = s => { const i = idConnu(s); return 'https://open.spotify.com/' + (i ? 'album/' + encodeURIComponent(i) : 'search/' + encodeURIComponent(`${s.art} ${s.nom}`)); };
/* Ouvre l'album dans Spotify. Au premier clic il faut d'abord le trouver ; à défaut, on ouvre la recherche de Spotify */
async function ouvrirSpotify(ev, s) {
  const a = ev.currentTarget; a.href = lienAlb(s); if (idConnu(s) || pauses.search > Date.now() || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
  ev.preventDefault();
  const w = matchMedia('(pointer:coarse)').matches ? null : window.open('', '_blank'); if (w) w.opener = null;    // au doigt, même onglet : le téléphone passe la main à l'application
  await Promise.race([idSpotify(s).catch(() => {}), dort(4000)]);
  a.href = lienAlb(s); if (!w) location.assign(a.href); else if (!w.closed) w.location.replace(a.href);
}
const idConnu = s => s.cle ? (trouve[s.cle] || {}).id || null : s.id;
async function chercherDecouvertes() {
  if (!decouv) { try { const r = await fetch('decouvertes.json', { cache: 'no-cache' }); decouv = r.ok ? await r.json() : { items: [] }; } catch { decouv = { items: [] }; } }
  dessiner();
}

/* Ce que tu connais déjà : albums enregistrés, titres likés, titres les plus écoutés et playlists.
   Spotify ne donne pas l'historique d'écoute complet. Lecture par petits lots : 20 requêtes par visite, 60 par jour. */
const bib = lit('biblio', { alb: {}, tit: {}, src: {}, use: [] });
async function lireBiblio() {
  const sem = Math.floor(Date.now() / (7 * JOUR)), S = [];
  for (const r of ['short_term', 'medium_term', 'long_term']) S.push(['top' + r, sem, `/me/top/tracks?limit=50&time_range=${r}`]);
  if ((jeton.s || '').includes('user-library-read')) S.push(['albums', sem, '/me/albums?limit=50'], ['titres', Math.floor(sem / 4), '/me/tracks?limit=50']);
  for (const p of listes) if (p.mienne) S.push(['pl' + p.id, p.snap, `/playlists/${p.id}/items?limit=100&fields=next,items(item(name,album(name,artists(name))))`]);
  bib.use = bib.use.filter(t => t > Date.now() - JOUR); let reste = Math.min(20, 60 - bib.use.length);
  try {
    for (const [id, marque, url] of S) {
      let x = bib.src[id]; if (!x || (x.m !== marque && !x.u && Date.now() - x.t > 7 * JOUR)) x = bib.src[id] = { m: marque, u: url, t: 0 };
      while (x.u) {
        if (reste-- <= 0) return;
        bib.use.push(Date.now()); const p = await fond(x.u);
        for (const i of p.items || []) {
          const t = i && (i.item || i.track || (i.album && i.added_at ? null : i)), al = t ? t.album : i && i.album; if (!al || !al.artists || !al.artists[0]) continue;
          const c = cleAlb(al.artists[0].name, al.name); if (!t) bib.alb[c] = 1; else { const l = bib.tit[c] ||= [], n = plat(t.name).slice(0, 24); if (!l.includes(n)) l.push(n); }
        }
        x.u = p.next || null; if (!x.u) x.t = Date.now();
      }
    }
  } finally { ecrit('biblio', bib); }
}
const possedes = d => { const c = cleAlb(d.artiste, d.titre); let n = 0; for (const k in bib.tit) if (k === c || k.startsWith(c + ' ')) n = Math.max(n, bib.tit[k].length); return n; };
const connu = d => { const c = cleAlb(d.artiste, d.titre); return !!bib.alb[c] || Object.keys(bib.alb).some(k => k.startsWith(c + ' ')) || possedes(d) >= Math.max(3, (d.titres || 12) / 3); };
/* Artiste déjà connu : un album enregistré, ou au moins 5 titres dans les likes, les plus écoutés et les playlists */
const titresDe = art => { const c = plat(art) + '|', T = new Set(); for (const k in bib.tit) if (k.startsWith(c)) bib.tit[k].forEach(t => T.add(t)); return T.size; };
const artisteConnu = d => d.rattrapage || /^Tu l.écoutes/.test(d.famille || '') || titresDe(d.artiste) >= 5 || Object.keys(bib.alb).some(k => k.startsWith(plat(d.artiste) + '|'));
function listeDecouv() {
  const S = new Set(suivis.map(a => plat(a.name))), L = [];
  for (const d of decouv ? decouv.items : []) {
    const ancien = d.rattrapage || d.incontournable;
    if (ancien ? connu(d) : S.has(plat(d.artiste))) continue;     // album déjà dans ta bibliothèque, ou sortie d'un artiste suivi (déjà dans « Nouveautés »)
    const cle = cleAlb(d.artiste, d.titre), t = trouve[cle] || {}, n = ancien ? possedes(d) : 0;
    if (t.id && retires.has(t.id)) continue;   // masqué avec une version plus ancienne du site
    if (retires.has('d:' + cle)) continue;
    L.push({ id: 'd:' + cle, cle, nom: d.titre, art: d.artiste, date: d.date, n: t.n || d.titres || 1, type: d.type === 'album' ? 'album' : 'single', img: d.img || t.img || '', imgWeb: d.img_web || t.img || '',
      rattrapage: !!ancien, inc: !!d.incontournable, connu: artisteConnu(d) || S.has(plat(d.artiste)), famille: ancien ? '' : d.famille, pourquoi: d.raison + (n ? ` Tu en as déjà ${pluriel(n, 'titre')}.` : ''), source: d.source });
  }
  return L;
}

/* ---------- Titres et ajout aux playlists ---------- */
const memoTitres = new Map();
async function titres(s) {
  const id = await idSpotify(s);
  if (!memoTitres.has(id)) memoTitres.set(id, (await tout(`/albums/${id}/tracks?limit=50`)).map(t => ({ u: t.uri, a: id, cle: cleTitre(t.name, t.artists[0].name), nom: t.name, art: t.artists.map(a => a.name).join(', ') })));
  return memoTitres.get(id);
}
/* Contenu de chaque playlist : u = titres, a = nombre de titres par album. Relu seulement si la playlist a changé sur Spotify. */
const contenu = new Map(), lecture = new Map(), verrous = new Map();
for (const k of Object.keys(localStorage)) if (/^nv\.(pl|pc)\./.test(k)) localStorage.removeItem(k);
const garder = p => { const { u, ...c } = contenu.get(p.id); ecrit('pd.' + p.id, { ...c, snap: p.snap, u: [...u] }); };
const noter = (c, x, n) => { n > 0 ? c.u.add(x.u) : c.u.delete(x.u); if (x.a) c.a[x.a] = Math.max(0, (c.a[x.a] || 0) + n); if (c.k && x.cle) n > 0 ? c.k[x.cle] = x.u : delete c.k[x.cle]; };
const listeNouv = () => listes.find(p => p.id === lit('nouveautes', '')) || listes.find(p => p.nom === NOM_LISTE && p.mienne);
function dedans(p) {
  if (contenu.has(p.id)) return Promise.resolve(contenu.get(p.id));
  if (!lecture.has(p.id)) lecture.set(p.id, (async () => {
    const m = lit('pd.' + p.id, null), N = p === listeNouv(); let c = { u: new Set(), a: {} };
    if (m && m.snap === p.snap && (!N || m.k)) { const { snap, ...x } = m; c = { ...x, u: new Set(m.u) }; }
    else if (!N) { for (const x of await tout(`/playlists/${p.id}/items?limit=100&fields=next,items(item(uri,album(id)))`)) if (x.item && x.item.uri && !c.u.has(x.item.uri)) noter(c, { u: x.item.uri, a: x.item.album && x.item.album.id }, 1); }
    else {                                 // « Nouveautés » : lue en détail, pour repérer les doublons et les versions live
      Object.assign(c, { k: {}, trop: [], bis: [], live: [] });
      for (const { item: t } of await tout(`/playlists/${p.id}/items?limit=100&fields=next,items(item(uri,name,artists(name),album(id,name)))`)) {
        if (!t || !t.uri) continue; const al = t.album, x = { u: t.uri, a: al && al.id, cle: cleTitre(t.name, (t.artists && t.artists[0] || {}).name) };
        if (c.u.has(x.u)) { if (!c.bis.some(y => y.u === x.u)) c.bis.push(x); continue; }
        if (live(t.name) || (al && live(al.name))) c.live.push(x); else if (c.k[x.cle]) c.trop.push(x);
        const avant = c.k[x.cle]; noter(c, x, 1); if (avant) c.k[x.cle] = avant;
      }
    }
    contenu.set(p.id, c); garder(p); return c;
  })().finally(() => lecture.delete(p.id)));
  return lecture.get(p.id);
}
const seul = (p, f) => { const r = (verrous.get(p.id) || Promise.resolve()).then(f); verrous.set(p.id, r.catch(() => {})); return r; };   // une écriture à la fois par playlist
async function ajouter(cibles, liste) {   // par lots de 100 titres ; renvoie ce qui a vraiment été ajouté, sans doublon
  const fait = []; let souci = null;
  await Promise.all(cibles.map(p => seul(p, async () => {
    try {
      const c = await dedans(p), vus = new Set(), neufs = liste.filter(x => { if (c.u.has(x.u) || vus.has(x.u) || (c.k && x.cle && (c.k[x.cle] || vus.has(x.cle)))) return false; vus.add(x.u); vus.add(x.cle); return true; });
      for (let i = 0; i < neufs.length; i += 100) {
        const lot = neufs.slice(i, i + 100), r = await api(`/playlists/${p.id}/items`, { method: 'POST', corps: { uris: lot.map(x => x.u) } });
        lot.forEach(x => noter(c, x, 1)); p.snap = r.snapshot_id || p.snap; garder(p); fait.push({ p, lot });
      }
    } catch (e) { souci ||= e; }
  })));
  if (souci) { souci.fait = fait; throw souci; }
  return fait;
}
async function retirer(fait) {
  for (const { p, lot } of fait) await seul(p, async () => {
    const c = await dedans(p), r = await api(`/playlists/${p.id}/items`, { method: 'DELETE', corps: { items: lot.map(x => ({ uri: x.u })) } });
    lot.forEach(x => noter(c, x, -1)); p.snap = r.snapshot_id || p.snap; garder(p);
  });
  statuts();
}
async function tousTitres(L, avance) {    // titres de plusieurs sorties, lus en parallèle
  const ok = []; let souci = null, k = 0;
  await Promise.all(L.map(async (s, i) => { try { if (souci && souci.code === 429) return; ok[i] = { s, t: await titres(s) }; } catch (e) { if (!souci || e.code !== 'absent') souci = e; } avance?.(++k); }));
  return { ok: ok.filter(Boolean), souci };
}
const nomsDe = fait => [...new Set(fait.map(f => `« ${f.p.nom} »`))].join(', '), nbDe = fait => new Set(fait.flatMap(f => f.lot.map(x => x.u))).size;

/* Coches : plusieurs sorties ajoutées d'un coup, avec un seul envoi par playlist */
const coches = new Map();
function majLot() {
  const L = [...coches.values()], n = L.reduce((t, s) => t + s.n, 0); $('lot').hidden = !L.length; document.body.classList.toggle('avec-lot', !!L.length);
  if (!$('lotadd').disabled) { $('lotn').textContent = `${pluriel(L.length, 'sortie')}, environ ${pluriel(n, 'titre')}`; $('lotadd').textContent = 'Ajouter à mes playlists'; }
  document.querySelectorAll('article .coche input').forEach(i => { i.checked = coches.has(i.dataset.id); });
}
async function ajouterLot() {
  const cibles = choisies(), L = [...coches.values()], b = $('lotadd'); if (!cibles.length) return manquePlaylist();
  b.disabled = true; let fait = [], souci = null, ok = [];
  try {
    ({ ok, souci } = await tousTitres(L, k => { b.textContent = `Lecture ${k} sur ${L.length}`; })); b.textContent = 'Ajout…';
    if (ok.length) fait = await ajouter(cibles, ok.flatMap(x => x.t));
    for (const x of ok) coches.delete(x.s.id);
  } catch (e) { fait = e.fait || []; souci = e; }
  b.disabled = false; majLot(); statuts(); const n = nbDe(fait), m = souci ? explique(souci) : '';
  toast([n ? `${pluriel(n, 'titre')} ajouté${n > 1 ? 's' : ''} à ${nomsDe(fait)}.` : souci ? '' : 'Tout y était déjà, rien n’a été ajouté en double.', m, m && coches.size ? 'Le reste est toujours coché.' : ''].filter(Boolean).join(' '), n ? () => retirer(fait) : null);
}
const choisies = () => { const c = new Set(lit('cibles', [])); return listes.filter(p => c.has(p.id)); };
const pluriel = (n, m) => `${n} ${m}${n > 1 ? 's' : ''}`;
function manquePlaylist() { $('choix').open = true; $('choix').scrollIntoView({ block: 'nearest' }); toast('Choisis d’abord une ou plusieurs playlists dans « Ajouter à ».'); }
async function clicAjout(bouton, quoi) {
  const cibles = choisies(); if (!cibles.length) return manquePlaylist();
  const avant = bouton.textContent; bouton.disabled = true; bouton.textContent = 'Ajout…';
  try {
    const fait = await ajouter(cibles, await quoi()), n = nbDe(fait);
    if (!n) toast('Déjà dans ' + (cibles.length > 1 ? 'toutes ces playlists' : `« ${cibles[0].nom} »`) + ', rien n’a été ajouté en double.');
    else toast(`${pluriel(n, 'titre')} ajouté${n > 1 ? 's' : ''} à ${nomsDe(fait)}.`, () => retirer(fait));
  } catch (e) { const f = e.fait || [], m = explique(e); if (m) toast((f.length ? `Ajouté seulement à ${nomsDe(f)}. ` : '') + m, f.length ? () => retirer(f) : null); }
  bouton.disabled = false; bouton.textContent = avant; statuts();
}
let tToast;
function toast(t, annuler) {
  const z = $('toast'), b = z.querySelector('button'); z.querySelector('span').textContent = t; z.hidden = false; b.hidden = !annuler; b.disabled = false;
  b.onclick = async () => { b.disabled = true; clearTimeout(tToast); try { await annuler(); dessiner(); toast('Ajout annulé.'); } catch (e) { toast(explique(e) || 'Annulation impossible.'); } };
  clearTimeout(tToast); tToast = setTimeout(() => { z.hidden = true; }, annuler ? 12000 : 6000);
}
/* Retirer de « Nouveautés » les doublons et versions live qui y sont déjà */
async function nettoyer() {
  const b = $('propre'), p = listeNouv(), c = p && contenu.get(p.id); if (!c) return; b.disabled = true;
  const ote = [...new Map([...c.trop, ...c.live].map(x => [x.u, x])).values()], bis = c.bis.filter(x => !ote.some(y => y.u === x.u)), envoyer = async (m, l) => { for (let i = 0; i < l.length; i += 100) { const r = await api(`/playlists/${p.id}/items`, { method: m, corps: m === 'POST' ? { uris: l.slice(i, i + 100).map(x => x.u) } : { items: l.slice(i, i + 100).map(x => ({ uri: x.u })) } }); p.snap = r.snapshot_id || p.snap; } };
  const relire = async () => { contenu.delete(p.id); ecrit('pd.' + p.id, null); await dedans(p); dessiner(); statuts(); panneau(); };
  try {
    await seul(p, async () => { await envoyer('DELETE', [...ote, ...bis]); await envoyer('POST', bis); await relire(); });   // un titre présent deux fois est retiré puis remis une seule fois
    toast(`${pluriel(ote.length + bis.length, 'doublon ou version live').replace(/doublon ou version lives$/, 'doublons ou versions live')} retiré${ote.length + bis.length > 1 ? 's' : ''}.`, () => seul(p, async () => { await envoyer('POST', [...ote, ...bis]); await relire(); }));
  } catch (e) { const m = explique(e); if (m) toast(m); await relire().catch(() => {}); }
  b.disabled = false;
}

/* ---------- Affichage ---------- */
function affichees() {                    // deux onglets : artistes à découvrir, et artistes que tu connais déjà
  const voir = $('masques').checked, L = listeDecouv().filter(s => s.connu === (vue === 'connus') && (voir || !masque(s)));
  return [...L.filter(s => !s.rattrapage), ...L.filter(s => s.rattrapage).slice(0, voir ? 99 : RATTRAPAGE)];
}
const ouverts = new Map();                // id -> { liste } : ce que l'utilisateur a déplié
function carte(s) {
  const o = ouverts.get(s.id) || {}, n = s.n;
  const bAj = h('button', { className: 'fort', on: () => clicAjout(bAj, () => titres(s)) }, n === 1 ? 'Ajouter' : `Ajouter les ${n} titres`);
  const cache = masque(s), bMasq = h('button', { className: cache ? '' : 'croix', title: cache ? '' : 'Pas intéressé', 'aria-label': `${cache ? 'Réafficher' : 'Pas intéressé par'} ${s.inc ? s.art : s.nom}`,
    on: () => { const k = ['pa:' + plat(s.art)]; if (cache) { masques.delete(s.id); if (s.inc) masques.delete(k[0]); } else { masques.add(s.id); if (s.inc) masques.add(k[0]); } ecrit('nonmerci', [...masques].slice(-3000)); dessiner(); } }, cache ? 'Réafficher' : '×');
  const extra = h('div', { className: 'large' });
  const basc = k => { ouverts.set(s.id, { ...(ouverts.get(s.id) || {}), [k]: !(ouverts.get(s.id) || {})[k] }); remplir(); };
  const remplir = async () => {
    const x = ouverts.get(s.id) || {}; bTi.textContent = x.liste ? 'Replier' : 'Titres';
    if (!x.liste) extra.querySelector('.titres')?.remove();
    else if (!extra.querySelector('.titres')) {
      const ul = h('ul', { className: 'titres' }, h('li', {}, 'Chargement…')); extra.append(ul);
      try { ul.replaceChildren(...(await titres(s)).map(t => { const b = h('button', { 'aria-label': `Ajouter ${t.nom}`, on: () => clicAjout(b, async () => [t]) }, 'Ajouter'); return h('li', {}, h('span', {}, t.nom, t.art !== s.art ? h('span', { className: 'meta' }, ' · ' + t.art) : ''), b); })); }
      catch (e) { ul.replaceChildren(h('li', {}, explique(e))); }
    }
  };
  const lien = { href: lienAlb(s), target: '_blank', rel: 'noopener', on: e => ouvrirSpotify(e, s) }, bEc = h('a', { ...lien, className: 'bouton', 'aria-label': `Écouter ${s.nom} dans Spotify` }, 'Écouter'), bTi = h('button', { on: () => basc('liste') });
  const coche = h('input', { type: 'checkbox', 'aria-label': `Cocher ${s.nom}`, 'data-id': s.id, on: () => { coches.has(s.id) ? coches.delete(s.id) : coches.set(s.id, s); majLot(); } });
  const el = h('article', { className: cache ? 'masque' : '' },
    h('a', { ...lien, className: 'pochette', 'aria-label': `Ouvrir ${s.nom} dans Spotify` }, s.img ? h('img', { src: s.img, alt: '', loading: 'lazy', onerror: function () { if (s.imgWeb && this.src !== s.imgWeb) this.src = s.imgWeb; } }) : h('div', { className: 'sans' })),
    h('h3', { title: s.nom }, s.nom), h('p', { className: 'artiste' }, s.art),
    h('div', { className: 'infos' }, h('p', {}, h('span', { className: 'type ' + genre(s) }, libelle(s)), h('span', { className: 'meta' }, jourCourt(s.date))),
      s.famille && h('p', {}, s.famille), s.pourquoi && h('p', {}, s.pourquoi, s.source && /^https:\/\//.test(s.source.url) ? h('span', {}, ' ', h('a', { href: s.source.url, target: '_blank', rel: 'noopener' }, s.source.nom)) : ''),
      h('p', { className: 'fait', id: 'f-' + s.id })),
    h('div', { className: 'boutons' }, bAj, bEc, n === 1 ? null : bTi, cache && bMasq), extra, !cache && bMasq,
    !cache && h('label', { className: 'coche', title: 'Cocher pour ajouter plusieurs sorties d’un coup' }, coche));
  if (o.liste) remplir(); else bTi.textContent = 'Titres';
  return el;
}
const jourCourt = d => { if (!d) return ''; const [y, m, j] = d.split('-').map(Number); return new Date(y, (m || 1) - 1, j || 1).toLocaleDateString('fr-FR', y === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { year: 'numeric' }); };
/* « Déjà dans » : lu dans le contenu réel des playlists chargées, sinon d'après les anciens ajouts du site */
function statut(s) {
  const id = idConnu(s), ok = [], part = [];
  for (const p of listes) {
    const c = contenu.get(p.id);
    if (c) { const k = id && c.a[id] || 0; if (k) k >= s.n ? ok.push(p.nom) : part.push(`${k} sur ${s.n} dans ${p.nom}`); } else if ((faits[s.id] || faits[id] || []).includes(p.nom)) ok.push(p.nom);
  }
  return [ok.length && 'Déjà dans ' + ok.join(', '), ...part].filter(Boolean).join(' ; ');
}
const statuts = (L = affichees()) => { for (const s of L) { const e = $('f-' + s.id); if (e) e.textContent = statut(s); } };
const suivies = () => [...new Set([...choisies(), listeNouv()])].filter(Boolean);
const precharger = () => Promise.all(suivies().map(p => dedans(p).catch(() => {}))).then(() => { dessiner(); statuts(); panneau(); });   // le premier ajout n'a plus à attendre
const cartes = new Map();                 // évite de recréer une carte (et son lecteur) à chaque affichage
let signature = '';
function dessiner() {
  if ($('appli').hidden) return;
  const L = affichees(), g = $('grille'), C = vue === 'connus';
  $('acces').hidden = !jeton || (jeton.s || '').includes('user-library-read');
  $('intro').textContent = C ? 'Des artistes que tu suis ou que tu as déjà dans ta bibliothèque.' : decouv && decouv.intro && L.length ? decouv.intro : '';
  panneau();
  const sig = vue + L.map(s => s.id + masque(s) + (s.pourquoi || '')).join(); if (sig === signature && L.length) { statuts(L); return; } signature = sig;
  const N = []; let part = null;
  for (const s of L) {
    if (s.rattrapage !== part) {
      part = s.rattrapage;
      const [t, p] = !part ? ['Sorties récentes', C ? 'Tu écoutes ces artistes sans les suivre : leurs sorties ne vont donc pas dans « Nouveautés ».' : 'Sorties de ces dernières semaines, d’artistes proches de tes goûts.']
        : C ? ['Albums à rattraper', 'Des albums de tes artistes que tu ne sembles pas avoir écoutés.'] : ['Albums incontournables', 'Le meilleur point d’entrée d’artistes proches de tes goûts, quelle que soit l’année.'];
      N.push(h('div', { className: 'partie' }, h('h2', {}, t), h('p', {}, p + ' La croix veut dire « pas intéressé » : la carte ne reviendra plus, et une autre prendra sa place.')));
    }
    const c = s.id + masque(s) + (s.pourquoi || ''); if (!cartes.has(c)) cartes.set(c, carte(s)); N.push(cartes.get(c));
  }
  if (!N.length) N.push(h('div', { className: 'vide' }, h('h3', {}, 'Rien à afficher ici pour le moment'), h('p', {}, 'La prochaine sélection arrive vendredi.')));
  for (let i = 0; i < N.length; i++) if (g.children[i] !== N[i]) g.insertBefore(N[i], g.children[i] || null);
  while (g.children.length > N.length) g.lastChild.remove();
  statuts(L); majLot();
}
function panneau() {                      // encart « Playlist Nouveautés »
  const N = listeNouv(), c = N && contenu.get(N.id), z = c && c.k ? new Set([...c.trop, ...c.live, ...c.bis].map(x => x.u)).size : 0;
  $('propre').hidden = !z; $('propre').textContent = z > 1 ? `Retirer ${z} doublons ou live` : 'Retirer 1 doublon ou live';
  $('voirnouv').hidden = !N; if (N) $('voirnouv').href = 'https://open.spotify.com/playlist/' + encodeURIComponent(N.id);
}
const resumer = () => { const x = choisies(); $('resume').textContent = x.length ? x.map(p => p.nom).join(', ') : 'Aucune playlist choisie'; $('choix').classList.toggle('vierge', !x.length); };
function dessinerListes() {
  const q = plat($('cherche').value), c = new Set(lit('cibles', [])); resumer();
  $('listes').replaceChildren(...listes.filter(p => !q || plat(p.nom).includes(q)).sort((a, b) => c.has(b.id) - c.has(a.id)).map(p => h('button', { 'aria-pressed': String(c.has(p.id)), on: ev => { const s = new Set(lit('cibles', [])); s.has(p.id) ? s.delete(p.id) : s.add(p.id); ecrit('cibles', [...s]); ev.currentTarget.setAttribute('aria-pressed', String(s.has(p.id))); resumer(); if (s.has(p.id)) dedans(p).then(() => statuts(), () => {}); } }, p.nom)));
}
async function copier(t, b) { const a = b.textContent; try { await navigator.clipboard.writeText(t); b.textContent = 'Copié'; } catch { const z = h('textarea', { value: t }); document.body.append(z); z.select(); b.textContent = document.execCommand('copy') ? 'Copié' : 'Échec de la copie'; z.remove(); } setTimeout(() => { b.textContent = a; }, 2500); }
async function copierProfil(b) {
  b.disabled = true; const av = b.textContent; b.textContent = 'Lecture…';
  try {
    const T = {}; for (const [k, r] of [['4 dernières semaines', 'short_term'], ['6 derniers mois', 'medium_term'], ['1 an', 'long_term']]) T[k] = (await api(`/me/top/artists?limit=50&time_range=${r}`)).items;
    const tt = (await api('/me/top/tracks?limit=50&time_range=medium_term')).items;
    const g = {}; Object.values(T).flat().forEach(a => (a.genres || []).forEach(x => { g[x] = (g[x] || 0) + 1; }));
    const txt = ['Mon profil musical Spotify', ...Object.entries(T).map(([k, l]) => `Artistes les plus écoutés, ${k} : ${l.map(a => a.name).join(', ')}`), `Titres les plus écoutés, 6 derniers mois : ${tt.map(t => `${t.name} (${t.artists[0].name})`).join(', ')}`,
      Object.keys(g).length ? `Genres : ${Object.entries(g).sort((a, c) => c[1] - a[1]).slice(0, 25).map(x => x[0]).join(', ')}` : '', `Artistes suivis (${suivis.length}) : ${suivis.slice(0, 400).map(a => a.name).join(', ')}`].filter(Boolean).join('\n\n');
    b.textContent = av; b.disabled = false; await copier(txt, b); toast('Profil copié. Colle-le dans ta conversation avec Claude.');
  } catch (e) { b.textContent = av; b.disabled = false; const m = explique(e); if (m) toast(m); }
}

/* ---------- Clé pour la version automatique ----------
   Le Client secret ne sert qu'ici : il reste dans cet onglet, le temps de l'aller-retour chez Spotify, puis il est effacé. */
const PORTEE_AUTO = 'user-follow-read playlist-read-private playlist-modify-private playlist-modify-public';
function montrerAuto() { montrer('automatique'); $('aid').value ||= lit('cid', ''); etat(''); scrollTo(0, 0); }
$('aok').onclick = () => {
  const id = $('aid').value.trim(), sec = $('asec').value.trim(), hexa = /^[0-9a-f]{32}$/i;
  if (!hexa.test(id) || !hexa.test(sec)) { $('aerr').textContent = 'Le Client ID et le Client secret comptent chacun 32 caractères, des chiffres et des lettres de a à f.'; return; }
  const st = b64(crypto.getRandomValues(new Uint8Array(16)));
  try { sessionStorage.setItem('nv.auto', JSON.stringify({ id, sec, st })); } catch { $('aerr').textContent = 'Ton navigateur bloque le stockage temporaire. Essaie hors navigation privée.'; return; }
  location.assign(ACC + '/authorize?' + new URLSearchParams({ client_id: id, response_type: 'code', redirect_uri: REDIR, state: st, scope: PORTEE_AUTO, show_dialog: 'true' }));
};
async function finirAuto(q, m) {
  montrerAuto(); $('aid').value = m.id;
  if (q.has('error')) { $('aerr').textContent = 'L’autorisation n’a pas été donnée. Tu peux réessayer.'; return; }
  try {
    const x = await fetch(ACC + '/api/token', { method: 'POST', headers: { Authorization: 'Basic ' + btoa(m.id + ':' + m.sec) }, body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIR }) }), d = await x.json();
    if (!x.ok || !d.refresh_token) throw new Error(d.error_description || d.error || 'réponse inattendue');
    $('acle').value = d.refresh_token; $('afin').hidden = false; $('afin').scrollIntoView({ block: 'center' });
  } catch (e) { $('aerr').textContent = 'Spotify a refusé : ' + e.message + '. Vérifie le Client secret.'; }
}
$('acop').onclick = e => copier($('acle').value, e.currentTarget);
addEventListener('hashchange', () => { if (location.hash === '#automatique') montrerAuto(); });

/* ---------- Démarrage ---------- */
async function chargerListes() {
  const avant = new Map(listes.map(p => [p.id, p.snap]));
  listes = (await tout('/me/playlists?limit=50')).filter(p => p.owner.id === moi.id || p.collaborative).map(p => ({ id: p.id, nom: p.name, snap: p.snapshot_id, mienne: p.owner.id === moi.id }));
  for (const p of listes) if (avant.get(p.id) !== p.snap) contenu.delete(p.id);       // modifiée ailleurs : à relire
  vuListes = Date.now(); ecrit('listes', listes); dessinerListes(); precharger();
}
let vuListes = 0;
document.addEventListener('visibilitychange', () => { if (!document.hidden && moi && jeton && Date.now() - vuListes > 5 * 6e4 && !enCours) chargerListes().catch(() => {}); });
async function ouvrir() {
  suivis = lit('suivis', null) || []; listes = lit('listes', []); montrer('appli'); dessinerListes(); dessiner(); etat('Chargement de ton compte…'); chercherDecouvertes();
  try {
    moi = await api('/me'); $('nom').textContent = moi.display_name || '';
    await chargerListes();
    if (Date.now() - lit('tsuivis', 0) > JOUR || !lit('suivis', null)) {
      suivis = (await tout('/me/following?type=artist&limit=50', x => x.artists)).map(a => ({ id: a.id, name: a.name })); ecrit('suivis', suivis); ecrit('tsuivis', Date.now());
    }
  } catch (e) { const m = explique(e); if (m) etat(m); dessiner(); return; }
  etat(''); dessiner();
  lireBiblio().catch(() => {}).then(() => dessiner());
}
$('redir').textContent = REDIR; $('choix').open = matchMedia('(min-width:900px)').matches;
$('copredir').onclick = e => copier(REDIR, e.currentTarget);
$('okcid').onclick = () => { const v = $('cid').value.trim(); if (!/^[0-9a-f]{32}$/i.test(v)) { $('errcid').textContent = 'Un Client ID compte 32 caractères, des chiffres et des lettres de a à f. Vérifie la copie.'; return; } $('errcid').textContent = ''; ecrit('cid', v); montrer('connexion'); };
$('entrer').onclick = $('autoriser').onclick = () => connecter(); $('autrecid').onclick = () => { $('cid').value = lit('cid', ''); montrer('reglage'); };
$('sortir').onclick = () => deconnecter('Tu es déconnecté sur cet appareil.');
$('cherche').oninput = dessinerListes; $('masques').onchange = dessiner;
$('propre').onclick = nettoyer;
document.querySelectorAll('[data-vue]').forEach(b => { b.onclick = () => { vue = b.dataset.vue; document.querySelectorAll('[data-vue]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); dessiner(); }; });
$('lotadd').onclick = ajouterLot; $('lotnon').onclick = () => { coches.clear(); majLot(); };
$('lottous').onclick = () => { for (const s of affichees()) if (!emission(s) && !masque(s)) coches.set(s.id, s); majLot(); };
$('profil').onclick = e => copierProfil(e.currentTarget);

(async () => {
  const q = new URLSearchParams(location.search);
  let m = null; try { m = JSON.parse(sessionStorage.getItem('nv.auto')); sessionStorage.removeItem('nv.auto'); } catch { /* rien */ }
  if (m && (q.has('code') || q.has('error')) && q.get('state') === m.st) { history.replaceState(null, '', REDIR + '#automatique'); await finirAuto(q, m); return; }
  if (location.hash === '#automatique') { montrerAuto(); return; }
  if (q.has('code') || q.has('error')) {
    const p = lit('pkce', null); history.replaceState(null, '', REDIR); ecrit('pkce', null);
    if (q.has('error') || !p || p.st !== q.get('state')) { montrer(lit('cid', '') ? 'connexion' : 'reglage'); etat(q.get('error') === 'access_denied' ? 'Tu as refusé l’accès. Tu peux réessayer.' : 'La connexion n’a pas abouti. Réessaie.'); return; }
    try { await demandeJeton({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIR, code_verifier: p.verif }); }
    catch (e) { montrer('connexion'); etat('Spotify a refusé la connexion : ' + e.message); return; }
  }
  if (!lit('cid', '')) montrer('reglage'); else if (!jeton) montrer('connexion'); else ouvrir();
})();
