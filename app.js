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
let jeton = lit('jeton', null), moi = null, listes = [], suivis = [], decouv = null, vue = 'suivis', balayage = 0;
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
function deconnecter(msg) { balayage++; jeton = null; ecrit('jeton', null); montrer('connexion'); etat(msg || ''); $('barre').hidden = true; }
const montrer = n => { for (const i of ['reglage', 'connexion', 'appli', 'automatique']) $(i).hidden = i !== n; $('compte').hidden = n !== 'appli'; };

/* ---------- Appels à Spotify : un à la fois, espacés ----------
   Spotify limite ses adresses par groupes et ne publie pas ses plafonds. Une pause demandée ne bloque
   donc que la famille concernée, et la recherche des sorties s'arrête avant le plafond constaté. */
let pauses = lit('pauses', {});
{ const v = lit('pause', 0); if (v > Date.now()) { pauses.artists = v; ecrit('pauses', pauses); } ecrit('pause', null); }
const famille = c => (c.startsWith('http') ? new URL(c).pathname.replace('/v1', '') : c).split(/[/?]/)[1];
let usage = lit('usage', []);             // dates des requêtes « artists » des dernières 24 h
const recents = () => (usage = usage.filter(t => t > Date.now() - JOUR)).length;
function plafond() {
  let p = lit('plafond', 0);
  if (!p) { const n = Object.values(lit('cache', {})).filter(c => c.t > Date.now() - 2 * JOUR).length; p = pauses.artists > Date.now() && n ? Math.max(30, Math.floor(n * 1.4)) : 150; ecrit('plafond', p); }
  return p;
}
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
    if (fam === 'artists') { usage.push(Date.now()); ecrit('usage', usage); }
    const a = jeton.a, r = await fetch(chemin.startsWith('http') ? chemin : API + chemin, { method, headers: { Authorization: 'Bearer ' + a, ...(corps ? { 'Content-Type': 'application/json' } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : {}; }
    if (r.status === 401 && !refait) { refait = true; if (jeton && jeton.a === a) jeton.fin = 0; continue; }
    if (r.status === 429) {
      const s = Number(r.headers.get('Retry-After')) || 5 * 2 ** essai;
      if (s <= 30 && essai < 4) { await dort(s * 1000 + 300); continue; }
      const jusqu = Date.now() + Math.max(s, 60) * 1000; pauses[fam] = jusqu; ecrit('pauses', pauses);
      if (fam === 'artists' && s > 600) ecrit('plafond', Math.max(30, Math.floor(recents() * 0.7)));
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

/* ---------- Sorties des artistes suivis ---------- */
let cache = lit('cache', {});            // id artiste -> { t, tf, s: [sorties], f: [featurings] }
const faits = lit('faits', {}), masques = new Set(lit('masques', []));
const allege = a => ({ id: a.id, nom: a.name, art: a.artists.map(x => x.name).join(', '), aid: a.artists[0].id, aids: a.artists.map(x => x.id), date: a.release_date, n: a.total_tracks, type: a.album_type, img: ((a.images || []).find(i => i.width && i.width <= 320) || (a.images || [])[0] || {}).url || '', url: (a.external_urls || {}).spotify || 'https://open.spotify.com/album/' + a.id });
const recente = a => a && !live(a.name) && a.release_date_precision === 'day' && a.release_date >= isoJour(new Date(Date.now() - 61 * JOUR)) && a.release_date <= isoJour(new Date(Date.now() + JOUR));
let balaye = false;                      // vrai pendant une recherche demandée avec « Chercher des sorties »
async function balayer(force) {
  balaye = true;
  const n = ++balayage, now = Date.now(), vu = (a, k) => (cache[a.id] || {})[k] || 0;
  const A = suivis.filter(a => now - vu(a, 't') > (force ? 36e5 : 6 * JOUR)).sort((a, b) => vu(a, 't') - vu(b, 't'));
  const F = suivis.filter(a => now - vu(a, 'tf') > 7 * JOUR).sort((a, b) => vu(a, 'tf') - vu(b, 'tf'));
  const total = A.length + F.length; let k = 0;
  const lire = async (a, g) => (await fond(`/artists/${a.id}/albums?include_groups=${g}&limit=10`)).items.filter(Boolean);
  const avance = t => { $('barre').hidden = false; $('barre').firstElementChild.style.width = 100 * k++ / total + '%'; etat(t); };
  try {
    for (const a of A) {
      if (n !== balayage) return; if (recents() >= plafond()) break;
      avance(`Recherche des sorties : ${a.name}`);
      let l = await lire(a, 'album,single');     // second appel seulement si des albums occupent toute la page
      if (l.length === 10 && l.every(x => x.album_type === 'album')) l = l.concat(await lire(a, 'single'));
      const s = l.filter(recente).map(allege);
      cache[a.id] = { ...cache[a.id], t: Date.now(), s }; ecrit('cache', cache); if (s.length) dessiner();
    }
    for (const a of F) {
      if (n !== balayage) return; if (recents() >= plafond()) break;
      avance(`Recherche des featurings : ${a.name}`);
      const f = (await lire(a, 'appears_on')).filter(x => recente(x) && x.album_type !== 'compilation' && x.artists[0].name !== 'Various Artists').map(allege);
      cache[a.id] = { ...cache[a.id], tf: Date.now(), f }; ecrit('cache', cache); if (f.length) dessiner();
    }
    fini();
  } catch (e) { if (n === balayage) { $('barre').hidden = true; const m = explique(e); if (m) etat(e.code === 429 ? bilan() : `${m} ${bilan()}`); dessiner(); } }
}
function bilan() {
  if (!suivis.length) return 'Tu ne suis encore aucun artiste sur Spotify.';
  const min = isoJour(new Date(Date.now() - 7 * JOUR)), L = sorties().filter(s => s.date >= min && s.date <= isoJour(new Date())), A = new Set();
  for (const s of L) if (s.feat) s.feat.forEach(f => A.add(f.id)); else (s.aids || [s.aid]).filter(i => suivis.some(a => a.id === i)).forEach(i => A.add(i));
  const faits7 = suivis.filter(a => (cache[a.id] || {}).t > Date.now() - 7 * JOUR).length, arret = balaye && $('barre').hidden && faits7 < suivis.length;
  return `Ces 7 derniers jours : ${pluriel(L.length, 'sortie')} chez ${pluriel(A.size, 'artiste')} que tu suis.` + (arret ? ` Recherche arrêtée à ${faits7} artistes sur ${suivis.length} : limite de Spotify atteinte. Relance-la ${pauses.artists > Date.now() ? 'après ' + quand(pauses.artists) : 'demain'}, elle reprendra au suivant.` : '');
}
function fini() { $('barre').hidden = true; dessiner(); etat(bilan()); }
const genre = s => s.feat ? 'feat' : s.type === 'album' || s.n >= 4 ? 'album' : 'single';
/* Émissions de radio et mix publiés comme des albums : visibles, mais jamais ajoutés d'office à la playlist */
const emission = s => s.n > 3 && /\b(episode|épisode|radio ?show|dj mix|mixed by|yearmix|year mix)\b|\basot \d|\bradio\b.*\d{2,}/i.test(s.nom);
const libelle = s => emission(s) ? 'Émission ou mix' : s.feat ? `Featuring de ${s.feat.map(f => f.nom).join(', ')}` : s.type === 'album' ? 'Album' : s.n >= 4 ? 'EP' : 'Single';
function sorties() {
  const parId = new Map(), S = new Map(suivis.map(a => [a.id, a.name])), N = listeNouv(), c = N && contenu.get(N.id);
  for (const x of c && c.s || []) {        // tout ce que la version automatique a mis dans « Nouveautés »
    if (live(x.nom)) continue; const siens = (x.aids || []).some(i => S.has(i)), inv = (x.inv || []).filter(i => S.has(i));
    if (siens) parId.set(x.id, { ...x, pl: true }); else if (inv.length) parId.set(x.id, { ...x, pl: true, feat: inv.map(id => ({ id, nom: S.get(id) })) });
  }
  for (const a of suivis) for (const s of (cache[a.id] || {}).s || []) if (!live(s.nom) && (!parId.has(s.id) || parId.get(s.id).feat)) parId.set(s.id, { ...s, pl: parId.has(s.id) });
  for (const a of suivis) for (const s of (cache[a.id] || {}).f || []) {
    const d = parId.get(s.id); if (live(s.nom)) continue;
    if (!d) parId.set(s.id, { ...s, feat: [{ id: a.id, nom: a.name }] }); else if (d.feat && !d.feat.some(f => f.id === a.id)) d.feat.push({ id: a.id, nom: a.name });
  }
  const vus = new Map();                  // une seule version d'une même sortie, de préférence celle de la playlist
  for (const s of parId.values()) { const c = net(s.nom.replace(/\s*[([](explicit|clean)[)\]]/i, '')) + '|' + s.aid + '|' + genre(s), d = vus.get(c); if (!d || (!!s.pl > !!d.pl) || (!!s.pl === !!d.pl && s.n > d.n)) vus.set(c, s); }
  return [...vus.values()].sort((a, b) => b.date.localeCompare(a.date) || a.art.localeCompare(b.art, 'fr'));
}

/* ---------- Découvertes : liste préparée chaque semaine, retrouvée sur Spotify ---------- */
const trouve = lit('trouve', {});
const cleAlb = (art, t) => plat(art) + '|' + plat(t), RATTRAPAGE = 8;
async function idSpotify(s) {              // une découverte n'est cherchée sur Spotify que lorsque tu t'en sers
  if (!s.cle) return s.id; const m = trouve[s.cle]; if (m && m.id) return m.id;
  for (const q of [`album:"${s.nom}" artist:"${s.art}"`, `${s.art} ${s.nom}`]) {
    const l = (((await api('/search?' + new URLSearchParams({ q, type: 'album', limit: 10 }))).albums || {}).items || []).filter(Boolean).sort((x, y) => Math.abs(x.total_tracks - s.n) - Math.abs(y.total_tracks - s.n));
    const a = l.find(x => x.artists.some(y => plat(y.name) === plat(s.art)) && (plat(x.name) === plat(s.nom) || plat(x.name).startsWith(plat(s.nom) + ' ')));
    if (a) { trouve[s.cle] = allege(a); ecrit('trouve', trouve); return a.id; }
  }
  throw Object.assign(new Error('introuvable'), { code: 'absent' });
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
function listeDecouv() {
  const S = new Set(suivis.map(a => plat(a.name))), L = [];
  for (const d of decouv ? decouv.items : []) {
    if (d.rattrapage ? connu(d) : S.has(plat(d.artiste))) continue;
    const cle = cleAlb(d.artiste, d.titre), t = trouve[cle] || {}, n = d.rattrapage ? possedes(d) : 0, v = t.id && masques.has(t.id);
    if (v) masques.add('d:' + cle);       // masqué avec une version précédente du site
    L.push({ id: 'd:' + cle, cle, nom: d.titre, art: d.artiste, date: d.date, n: t.n || d.titres || 1, type: d.type === 'album' ? 'album' : 'single', img: d.img || t.img || '', url: t.url || 'https://open.spotify.com/search/' + encodeURIComponent(d.artiste + ' ' + d.titre),
      rattrapage: !!d.rattrapage, famille: d.rattrapage ? '' : d.famille, pourquoi: d.raison + (n ? ` Tu en as déjà ${pluriel(n, 'titre')}.` : ''), source: d.source });
  }
  return L;
}

/* ---------- Titres et ajout aux playlists ---------- */
const memoTitres = new Map();
async function titres(s) {
  const id = await idSpotify(s);
  if (!memoTitres.has(id)) memoTitres.set(id, (await tout(`/albums/${id}/tracks?limit=50`)).map(t => ({ u: t.uri, a: id, cle: cleTitre(t.name, t.artists[0].name), nom: t.name, art: t.artists.map(a => a.name).join(', '), ids: t.artists.map(a => a.id) })));
  const l = memoTitres.get(id); if (!s.feat) return l;
  const f = new Set(s.feat.map(x => x.id)), g = l.filter(t => t.ids.some(i => f.has(i))); return g.length ? g : l;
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
    else {                                 // « Nouveautés » : lue en détail, pour l'onglet, les doublons et les versions live
      Object.assign(c, { k: {}, s: [], trop: [], bis: [], live: [] }); const S = new Map();
      for (const { item: t } of await tout(`/playlists/${p.id}/items?limit=100&fields=next,items(item(uri,name,artists(id,name),album(id,name,album_type,release_date,release_date_precision,total_tracks,images,external_urls,artists(id,name))))`)) {
        if (!t || !t.uri) continue; const al = t.album && t.album.artists && t.album.artists.length ? t.album : null, x = { u: t.uri, a: al && al.id, cle: cleTitre(t.name, (t.artists && t.artists[0] || {}).name) };
        if (c.u.has(x.u)) { if (!c.bis.some(y => y.u === x.u)) c.bis.push(x); continue; }
        if (live(t.name) || (al && live(al.name))) c.live.push(x); else if (c.k[x.cle]) c.trop.push(x);
        const avant = c.k[x.cle]; noter(c, x, 1); if (avant) c.k[x.cle] = avant;
        if (al && recente(al)) { if (!S.has(al.id)) S.set(al.id, { ...allege(al), inv: [] }); const s = S.get(al.id); for (const a of t.artists || []) if (!s.inv.includes(a.id)) s.inv.push(a.id); }
      }
      c.s = [...S.values()];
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
  const L = [...coches.values()], n = L.reduce((t, s) => t + (s.feat ? 1 : s.n), 0); $('lot').hidden = !L.length; document.body.classList.toggle('avec-lot', !!L.length);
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
/* Mise à jour de la playlist : albums et EP en entier, un titre par single, jamais deux fois la même sortie (même si tu la retires) */
let synchro = lit('synchro', {});         // id sortie -> { u: [titres], d: date de sortie }
const dejaMis = s => {
  if (emission(s) || s.rattrapage) return true;
  const x = synchro[s.id] || synchro[idConnu(s)], N = listeNouv(), c = N && contenu.get(N.id), k = c && c.a[idConnu(s)] || 0;
  if (k && (genre(s) !== 'album' || k >= s.n * 0.6)) return true;      // des titres peuvent manquer : déjà présents ailleurs, ou live
  return !!x && (Array.isArray(x.u) || genre(s) !== 'album');           // avant, un album n'apportait qu'un titre : à compléter
};
async function majNouveautes(discret) {
  const b = $('tout'); if (b.disabled) return; b.disabled = true; b.textContent = 'Mise à jour…';
  const fait = [], neufs = []; let souci = '', otes = 0;
  try {
    const L = affichees().filter(s => !dejaMis(s)), p = await listeNouveautes(), r = await tousTitres(L, k => { b.textContent = `Lecture ${k} sur ${L.length}`; });
    if (r.souci) souci = explique(r.souci);
    for (const { s, t: T } of r.ok) { const t = T.filter(x => !live(x.nom)); if (t.length) neufs.push({ s, l: genre(s) === 'single' ? t.slice(0, 1) : t }); }
    if (neufs.length) { b.textContent = 'Ajout…'; fait.push(...await ajouter([p], neufs.flatMap(x => x.l))); for (const { s, l } of neufs) synchro[s.id] = { u: l.map(x => x.u), d: s.date, a: l[0].a }; ecrit('synchro', synchro); }
    if ($('menage').checked) {
      const lim = isoJour(new Date(Date.now() - 30 * JOUR)), c = await dedans(p), vus = new Set(), vieux = [];
      for (const [id, x] of Object.entries(synchro)) if (x.d < lim) for (const u of [].concat(x.u)) if (c.u.has(u) && !vus.has(u) && vus.add(u)) vieux.push({ u, a: x.a || id });
      for (let i = 0; i < vieux.length; i += 100) { await retirer([{ p, lot: vieux.slice(i, i + 100) }]); otes += vieux.slice(i, i + 100).length; }
    }
  } catch (e) { souci = explique(e) || souci; }
  b.disabled = false; libelleTout(); statuts();
  const n = nbDe(fait), txt = [n && `${pluriel(n, 'titre')} ajouté${n > 1 ? 's' : ''} à « ${NOM_LISTE} ».`, otes && `${otes} ancien${otes > 1 ? 's' : ''} titre${otes > 1 ? 's' : ''} retiré${otes > 1 ? 's' : ''}.`, souci].filter(Boolean).join(' ');
  if (txt || !discret) toast(txt || `« ${NOM_LISTE} » est déjà à jour.`, n ? async () => { await retirer(fait); for (const x of neufs) delete synchro[x.s.id]; ecrit('synchro', synchro); } : null);
}
async function listeNouveautes() {
  let p = listeNouv();
  if (!p) { const r = await api('/me/playlists', { method: 'POST', corps: { name: NOM_LISTE, public: false, description: 'Remplie depuis Mes nouveautés' } }); p = { id: r.id, nom: r.name, snap: r.snapshot_id, mienne: true }; listes.unshift(p); contenu.set(p.id, { u: new Set(), a: {}, k: {}, s: [], trop: [], bis: [], live: [] }); dessinerListes(); }
  ecrit('nouveautes', p.id); return p;
}

/* Retirer de « Nouveautés » les doublons et versions live qui y sont déjà */
async function nettoyer() {
  const b = $('propre'), p = listeNouv(), c = p && contenu.get(p.id); if (!c) return; b.disabled = true;
  const ote = [...new Map([...c.trop, ...c.live].map(x => [x.u, x])).values()], bis = c.bis.filter(x => !ote.some(y => y.u === x.u)), envoyer = async (m, l) => { for (let i = 0; i < l.length; i += 100) { const r = await api(`/playlists/${p.id}/items`, { method: m, corps: m === 'POST' ? { uris: l.slice(i, i + 100).map(x => x.u) } : { items: l.slice(i, i + 100).map(x => ({ uri: x.u })) } }); p.snap = r.snapshot_id || p.snap; } };
  const relire = async () => { contenu.delete(p.id); ecrit('pd.' + p.id, null); await dedans(p); dessiner(); statuts(); libelleTout(); majBilan(); };
  try {
    await seul(p, async () => { await envoyer('DELETE', [...ote, ...bis]); await envoyer('POST', bis); await relire(); });   // un titre présent deux fois est retiré puis remis une seule fois
    toast(`${pluriel(ote.length + bis.length, 'doublon ou version live').replace(/doublon ou version lives$/, 'doublons ou versions live')} retiré${ote.length + bis.length > 1 ? 's' : ''}.`, () => seul(p, async () => { await envoyer('POST', [...ote, ...bis]); await relire(); }));
  } catch (e) { const m = explique(e); if (m) toast(m); await relire().catch(() => {}); }
  b.disabled = false;
}

/* ---------- Affichage ---------- */
const types = new Set(lit('types', ['album', 'single', 'feat']));
function affichees() {
  const voir = $('masques').checked;
  if (vue === 'decouvertes') { const L = listeDecouv().filter(s => voir || !masques.has(s.id)); return [...L.filter(s => !s.rattrapage), ...L.filter(s => s.rattrapage).slice(0, voir ? 99 : RATTRAPAGE)]; }
  const min = isoJour(new Date(Date.now() - Number($('jours').value) * JOUR)), max = isoJour(new Date());
  return sorties().filter(s => s.date >= min && s.date <= max && types.has(genre(s)) && (voir || !masques.has(s.id)));
}
const ouverts = new Map();                // id -> { ecoute, liste } : ce que l'utilisateur a déplié
function carte(s) {
  const o = ouverts.get(s.id) || {}, n = s.feat ? null : s.n;
  const bAj = h('button', { className: 'fort', on: () => clicAjout(bAj, () => titres(s)) }, n === null ? 'Ajouter le titre' : n === 1 ? 'Ajouter' : `Ajouter les ${n} titres`);
  const cache = masques.has(s.id), bMasq = h('button', { className: cache ? '' : 'croix', title: cache ? '' : s.rattrapage ? 'Je le connais déjà' : 'Masquer', 'aria-label': `${cache ? 'Réafficher' : s.rattrapage ? 'Je connais déjà' : 'Masquer'} ${s.nom}`, on: () => { cache ? masques.delete(s.id) : masques.add(s.id); ecrit('masques', [...masques].slice(-3000)); dessiner(); } }, cache ? 'Réafficher' : '×');
  const extra = h('div', { className: 'large' });
  const basc = k => { ouverts.set(s.id, { ...(ouverts.get(s.id) || {}), [k]: !(ouverts.get(s.id) || {})[k] }); remplir(); };
  const remplir = async () => {
    const x = ouverts.get(s.id) || {}; bEc.textContent = x.ecoute ? 'Fermer' : 'Écouter'; bTi.textContent = x.liste ? 'Replier' : 'Titres';
    if (x.ecoute && !extra.querySelector('iframe')) {
      let id; try { id = await idSpotify(s); } catch (e) { ouverts.set(s.id, { ...ouverts.get(s.id), ecoute: false }); bEc.textContent = 'Écouter'; const m = explique(e); if (m) toast(m); return; }
      if ((ouverts.get(s.id) || {}).ecoute && !extra.querySelector('iframe')) extra.prepend(h('iframe', { src: `https://open.spotify.com/embed/album/${encodeURIComponent(id)}`, title: `Écouter ${s.nom}`, allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', loading: 'lazy' }));
    }
    if (!x.ecoute) extra.querySelector('iframe')?.remove();
    if (!x.liste) extra.querySelector('.titres')?.remove();
    else if (!extra.querySelector('.titres')) {
      const ul = h('ul', { className: 'titres' }, h('li', {}, 'Chargement…')); extra.append(ul);
      try { ul.replaceChildren(...(await titres(s)).map(t => { const b = h('button', { 'aria-label': `Ajouter ${t.nom}`, on: () => clicAjout(b, async () => [t]) }, 'Ajouter'); return h('li', {}, h('span', {}, t.nom, t.art !== s.art ? h('span', { className: 'meta' }, ' · ' + t.art) : ''), b); })); }
      catch (e) { ul.replaceChildren(h('li', {}, explique(e))); }
    }
  };
  const bEc = h('button', { on: () => basc('ecoute') }), bTi = h('button', { on: () => basc('liste') });
  const coche = h('input', { type: 'checkbox', 'aria-label': `Cocher ${s.nom}`, 'data-id': s.id, on: () => { coches.has(s.id) ? coches.delete(s.id) : coches.set(s.id, s); majLot(); } });
  const el = h('article', { className: cache ? 'masque' : '' },
    h('a', { className: 'pochette', href: /^https:\/\/open\.spotify\.com\//.test(s.url) ? s.url : '#', target: '_blank', rel: 'noopener', 'aria-label': `Ouvrir ${s.nom} dans Spotify` }, s.img ? h('img', { src: s.img, alt: '', loading: 'lazy' }) : h('div', { className: 'sans' })),
    h('h3', { title: s.nom }, s.nom), h('p', { className: 'artiste' }, s.art),
    h('div', { className: 'infos' }, h('p', {}, h('span', { className: 'type ' + genre(s) }, libelle(s)), h('span', { className: 'meta' }, jourCourt(s.date))),
      s.famille && h('p', {}, s.famille), s.pourquoi && h('p', {}, s.pourquoi, s.source && /^https:\/\//.test(s.source.url) ? h('span', {}, ' ', h('a', { href: s.source.url, target: '_blank', rel: 'noopener' }, s.source.nom)) : ''),
      h('p', { className: 'fait', id: 'f-' + s.id })),
    h('div', { className: 'boutons' }, bAj, bEc, n === 1 ? null : bTi, cache && bMasq), extra, !cache && bMasq,
    !cache && h('label', { className: 'coche', title: 'Cocher pour ajouter plusieurs sorties d’un coup' }, coche));
  if (o.ecoute || o.liste) remplir(); else { bEc.textContent = 'Écouter'; bTi.textContent = 'Titres'; }
  return el;
}
const jourCourt = d => { if (!d) return ''; const [y, m, j] = d.split('-').map(Number); return new Date(y, (m || 1) - 1, j || 1).toLocaleDateString('fr-FR', y === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { year: 'numeric' }); };
/* « Déjà dans » : lu dans le contenu réel des playlists chargées, sinon d'après les anciens ajouts du site */
function statut(s) {
  const id = idConnu(s), ok = [], part = [];
  for (const p of listes) {
    const c = contenu.get(p.id);
    if (c) { const k = id && c.a[id] || 0; if (k) (s.feat || k >= s.n) ? ok.push(p.nom) : part.push(`${k} sur ${s.n} dans ${p.nom}`); } else if ((faits[s.id] || faits[id] || []).includes(p.nom)) ok.push(p.nom);
  }
  return [ok.length && 'Déjà dans ' + ok.join(', '), ...part].filter(Boolean).join(' ; ');
}
const statuts = (L = affichees()) => { for (const s of L) { const e = $('f-' + s.id); if (e) e.textContent = statut(s); } };
const suivies = () => [...new Set([...choisies(), listeNouv()])].filter(Boolean);
const majBilan = () => { const t = $('etat').textContent, i = t.indexOf('Ces 7 derniers jours'); if (i >= 0) etat(t.slice(0, i) + bilan()); };
const precharger = () => Promise.all(suivies().map(p => dedans(p).catch(() => {}))).then(() => { dessiner(); statuts(); libelleTout(); majBilan(); });   // le premier ajout n'a plus à attendre
const cartes = new Map();                 // évite de recréer une carte (et son lecteur) pendant le balayage
let signature = '';
function dessiner() {
  if ($('appli').hidden) return;
  const L = affichees(), g = $('grille'), D = vue === 'decouvertes';
  $('filtres').hidden = D; $('profil').hidden = !D; $('acces').hidden = !D || !jeton || (jeton.s || '').includes('user-library-read'); $('actu').hidden = D;
  $('intro').textContent = D && decouv && decouv.intro && L.length ? decouv.intro : '';
  libelleTout(L);
  const sig = vue + L.map(s => s.id + masques.has(s.id) + (s.feat ? s.feat.length : '') + (s.pourquoi || '')).join(); if (sig === signature && L.length) { statuts(L); return; } signature = sig;
  const N = []; let part = null;
  for (const s of L) {
    if (D && s.rattrapage !== part) { part = s.rattrapage; N.push(h('div', { className: 'partie' }, h('h2', {}, part ? 'À rattraper chez tes artistes' : 'Sorties récentes'), h('p', {}, part ? 'Des albums que tu ne sembles pas avoir écoutés. Si tu en connais un, clique sur sa croix : un autre prendra sa place.' : 'Des artistes que tu ne suis pas encore.'))); }
    const c = s.id + masques.has(s.id) + (s.feat ? s.feat.length : '') + D + (s.pourquoi || ''); if (!cartes.has(c)) cartes.set(c, carte(s)); N.push(cartes.get(c));
  }
  if (!N.length) N.push(D ? h('div', { className: 'vide' }, h('h3', {}, 'Pas encore de découvertes'), h('p', {}, 'Clique sur « Copier mon profil musical », puis colle-le dans ta conversation avec Claude. Il s’en servira pour préparer une sélection chaque vendredi.'))
    : h('div', { className: 'vide' }, h('h3', {}, 'Rien de neuf sur cette période'), h('p', {}, $('barre').hidden ? 'Cet onglet se remplit chaque vendredi avec la playlist « Nouveautés ». Tu peux élargir la période, ou lancer « Chercher des sorties ».' : 'La recherche est en cours, les sorties apparaîtront ici au fur et à mesure.')));
  for (let i = 0; i < N.length; i++) if (g.children[i] !== N[i]) g.insertBefore(N[i], g.children[i] || null);
  while (g.children.length > N.length) g.lastChild.remove();
  statuts(L); majLot();
}
function libelleTout(L = affichees()) {
  const b = $('tout'), A = L.filter(s => !dejaMis(s)), k = A.length, n = A.reduce((t, s) => t + (genre(s) === 'album' ? s.n : 1), 0); if (b.disabled) return;
  const N = listeNouv(), c = N && contenu.get(N.id), z = c && c.k ? new Set([...c.trop, ...c.live, ...c.bis].map(x => x.u)).size : 0; $('propre').hidden = !z; $('propre').textContent = z > 1 ? `Retirer ${z} doublons ou live` : 'Retirer 1 doublon ou live';
  b.textContent = 'Mettre à jour'; $('reste').textContent = k ? `${pluriel(k, 'sortie')} à ajouter, soit environ ${pluriel(n, 'titre')} : albums et EP en entier, un titre par single, sans doublon ni version live.` : 'Toutes les sorties affichées y sont déjà.';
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
function montrerAuto() { balayage++; montrer('automatique'); $('aid').value ||= lit('cid', ''); etat(''); $('barre').hidden = true; scrollTo(0, 0); }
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
async function ouvrir(force = false) {
  suivis = lit('suivis', null) || Object.keys(cache).map(id => ({ id, name: 'un artiste suivi' })); listes = lit('listes', []); montrer('appli'); dessinerListes(); dessiner(); etat('Chargement de ton compte…'); chercherDecouvertes();
  try {
    moi = await api('/me'); $('nom').textContent = moi.display_name || '';
    await chargerListes();
    if (force || Date.now() - lit('tsuivis', 0) > JOUR || !lit('suivis', null)) {
      suivis = (await tout('/me/following?type=artist&limit=50', x => x.artists)).map(a => ({ id: a.id, name: a.name })); ecrit('suivis', suivis); ecrit('tsuivis', Date.now());
      const ids = new Set(suivis.map(a => a.id)); for (const k of Object.keys(cache)) if (!ids.has(k)) delete cache[k];
    }
  } catch (e) { const m = explique(e); if (m) etat(`${m} ${suivis.length ? bilan() : ''}`); dessiner(); return; }
  if (force) { await balayer(true); balaye = false; } else fini();   // à l'ouverture, aucun artiste n'est interrogé : l'onglet vient de la playlist
  if ($('auto').checked && vue === 'suivis' && !$('appli').hidden) await majNouveautes(true);
  lireBiblio().catch(() => {}).then(() => dessiner());
}
$('redir').textContent = REDIR; $('choix').open = matchMedia('(min-width:900px)').matches;
$('copredir').onclick = e => copier(REDIR, e.currentTarget);
$('okcid').onclick = () => { const v = $('cid').value.trim(); if (!/^[0-9a-f]{32}$/i.test(v)) { $('errcid').textContent = 'Un Client ID compte 32 caractères, des chiffres et des lettres de a à f. Vérifie la copie.'; return; } $('errcid').textContent = ''; ecrit('cid', v); montrer('connexion'); };
$('entrer').onclick = $('autoriser').onclick = () => connecter(); $('autrecid').onclick = () => { $('cid').value = lit('cid', ''); montrer('reglage'); };
$('sortir').onclick = () => deconnecter('Tu es déconnecté sur cet appareil.');
$('cherche').oninput = dessinerListes; $('masques').onchange = dessiner;
if (!lit('v8', false)) { ecrit('jours', '7'); ecrit('v8', true); }
$('propre').onclick = nettoyer; $('jours').value = lit('jours', '7'); $('jours').onchange = e => { ecrit('jours', e.target.value); dessiner(); };
document.querySelectorAll('[data-type]').forEach(b => { b.setAttribute('aria-pressed', String(types.has(b.dataset.type))); b.onclick = () => { const t = b.dataset.type; types.has(t) ? types.delete(t) : types.add(t); ecrit('types', [...types]); b.setAttribute('aria-pressed', String(types.has(t))); dessiner(); }; });
document.querySelectorAll('[data-vue]').forEach(b => { b.onclick = () => { vue = b.dataset.vue; document.querySelectorAll('[data-vue]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); dessiner(); }; });
$('tout').onclick = () => majNouveautes(false);
for (const i of ['auto', 'menage']) { $(i).checked = lit(i, false); $(i).onchange = e => ecrit(i, e.target.checked); }
$('lotadd').onclick = ajouterLot; $('lotnon').onclick = () => { coches.clear(); majLot(); };
$('lottous').onclick = () => { for (const s of affichees()) if (!emission(s) && !masques.has(s.id)) coches.set(s.id, s); majLot(); };
$('actu').onclick = () => ouvrir(true); $('profil').onclick = e => copierProfil(e.currentTarget);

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
