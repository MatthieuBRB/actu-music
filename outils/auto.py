"""Remplit la playlist « Nouveautés » sans ouvrir le site. Lancé chaque vendredi par .github/workflows/nouveautes.yml.
Variables : SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN (secrets GitHub), GARDER_JOURS (facultatif).
Les sorties sont repérées sur Deezer et Apple Music (sans clé), puis retrouvées sur Spotify, où l'identifiant de l'artiste
suivi est contrôlé : un homonyme ne peut donc rien ajouter. Albums et EP en entier, un titre par single,
sans version live ni doublon (même titre et même artiste principal, même avec un autre identifiant).
Le dépôt est public, donc son journal aussi : ce programme n'affiche que des nombres, jamais de noms."""
import base64, hashlib, json, os, re, subprocess, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Lock

ID, SECRET, CLE = (os.environ.get(k, "").strip() for k in ("SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "SPOTIFY_REFRESH_TOKEN"))
ETAT, NOM, JOURS = os.environ.get("ETAT", "etat/etat.json"), "Nouveautés", 10
GARDER = int(os.environ.get("GARDER_JOURS") or 0)
SP, ACC, DZ = (os.environ.get(k, v) for k, v in (("URL_SPOTIFY", "https://api.spotify.com/v1"), ("URL_COMPTE", "https://accounts.spotify.com/api/token"), ("URL_DEEZER", "https://api.deezer.com/")))
MIX = re.compile(r"\b(episode|épisode|radio ?show|dj mix|mixed by|yearmix|year mix)\b|\basot \d|\bradio\b.*\d{2,}", re.I)
LIVE = [re.compile(x, re.I) for x in (r"[(\[]\s*live\b", r"\blive\s*[)\]]", r"\s[-–—:|]\s*live\b(?!\s+(your|my|for|forever|and|it|like|a|the|to|life)\b)", r"\blive\s+(at|from|à|au|aux|sessions?|version|acoustic|acoustique|album|edition|recording|performance|performed|(19|20)\d{2})\b", r"\blive\s+on\s+(kexp|bbc|tour|stage|fip|tv)\b", r"\b(en|in)\s+concert\b|\bunplugged\b")]
FIN = re.compile(r"(\S+)\s+live(\s+\d{2,4})?\s*$", re.I)
PAS = {"i", "we", "you", "they", "to", "long", "that", "people", "never", "lets", "let", "gonna", "us", "me", "who", "cannot", "can't", "can’t", "don't", "don’t", "and", "or", "how", "where", "why", "still", "must", "will", "i'll", "i’ll", "we'll", "we’ll", "wanna"}
def live(t):                                  # même règle que dans app.js
    m = FIN.search(t or ""); return any(x.search(t or "") for x in LIVE) or bool(m and m[1].lower() not in PAS)
net = lambda s: " ".join(re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", s or "") if not unicodedata.combining(c)).lower()).split()) or (s or "").strip()
MEME = r"(?:explicit|clean|radio edit|original mix|original version|album version|single version)"
BANAL = re.compile(r"(intro|outro|interlude|prelude|skit|introduction|interlude \d+|untitled)$")
def cle_titre(t):
    n = re.sub(r"\s*[(\[](?:feat|ft|featuring|with|avec)\b[^)\]]*[)\]]", "", t["name"], flags=re.I); n = re.sub(r"\s+(?:feat|ft|featuring)\b\.?\s.*$", "", n, flags=re.I)
    n = net(re.sub(rf"\s*[(\[]{MEME}[)\]]|\s+-\s+{MEME}\s*$", "", n, flags=re.I))
    return "" if BANAL.match(n) else n + "|" + net(t["artists"][0]["name"] if t.get("artists") else "")
plat = lambda s: re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", re.sub(r"\s*[(\[].*?[)\]]", "", s)) if not unicodedata.combining(c)).lower()).strip()

def stop(m): print("::error::" + m); sys.exit(1)
def requete(u, methode="GET", corps=None, entetes=None):
    r = urllib.request.Request(u, data=corps, method=methode, headers=entetes or {})
    with urllib.request.urlopen(r, timeout=30) as x: t = x.read()
    return json.loads(t) if t else {}

if not (ID or SECRET or CLE): print("Pas encore configuré : aucun secret enregistré."); sys.exit(0)
if not (ID and SECRET and CLE): stop("Secrets manquants : SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET et SPOTIFY_REFRESH_TOKEN.")
try: E = json.load(open(ETAT, encoding="utf-8"))
except (OSError, ValueError): E = {}
E.setdefault("vus", {}); marque = hashlib.sha256((CLE + SECRET).encode()).hexdigest()
def sauver():
    os.makedirs(os.path.dirname(ETAT) or ".", exist_ok=True); lim = (date.today() - timedelta(400)).isoformat()
    E["vus"] = {k: v for k, v in E["vus"].items() if v["d"] >= lim}; json.dump(E, open(ETAT, "w", encoding="utf-8"))

if os.environ.get("RATTRAPAGE") and E.get("fini", "") >= (date.today() - timedelta((date.today().weekday() - 4) % 7)).isoformat():   # depuis vendredi
    print("Déjà fait cette semaine."); sys.exit(0)

# --- connexion ; si Spotify remplace la clé, la nouvelle est gardée chiffrée avec le Client secret
def chiffre(texte, sens):
    return subprocess.run(["openssl", "enc", sens, "-aes-256-cbc", "-pbkdf2", "-a", "-A", "-pass", "env:SPOTIFY_CLIENT_SECRET"], input=texte, capture_output=True, text=True, check=True).stdout
cle = CLE
if E.get("marque") == marque and E.get("cle"):
    try: cle = chiffre(E["cle"], "-d")
    except subprocess.CalledProcessError: pass
try:
    d = requete(ACC, "POST", urllib.parse.urlencode({"grant_type": "refresh_token", "refresh_token": cle}).encode(), {"Authorization": "Basic " + base64.b64encode(f"{ID}:{SECRET}".encode()).decode(), "Content-Type": "application/x-www-form-urlencoded"})
except urllib.error.HTTPError as e:
    stop(f"Spotify refuse la connexion ({e.code}). L'autorisation dure 180 jours : refais la clé sur le site, page #automatique, et remplace le secret SPOTIFY_REFRESH_TOKEN.")
JETON = d["access_token"]; E["marque"] = marque
if d.get("refresh_token") and d["refresh_token"] != cle: E["cle"] = chiffre(d["refresh_token"], "-e"); sauver()

def sp(chemin, methode="GET", corps=None):
    u = chemin if chemin.startswith("http") else SP + chemin
    for n in range(5):
        time.sleep(0.15)
        try: return requete(u, methode, json.dumps(corps).encode() if corps is not None else None, {"Authorization": "Bearer " + JETON, "Content-Type": "application/json"})
        except urllib.error.HTTPError as e:
            if e.code == 429:
                s = int(e.headers.get("Retry-After") or 5)
                if s <= 60 and n < 4: time.sleep(s + 1); continue
                sauver(); stop(f"Spotify demande une pause d'environ {max(1, round(s / 3600))} h. Nouvel essai samedi, puis mardi.")
            if e.code >= 500 and methode == "GET" and n < 4: time.sleep(2 * n + 2); continue
            sauver(); stop(f"Spotify a répondu {e.code}.")
def tout(u, lire=lambda x: x):
    L = []
    while u: p = lire(sp(u)); L += [x for x in p["items"] if x]; u = p.get("next")
    return L

# --- sorties récentes des artistes suivis, d'après Deezer
verrou, prochain = Lock(), [0.0]
def dz(chemin):
    for n in range(5):
        with verrou: t = max(time.time(), prochain[0]); prochain[0] = t + 0.125
        time.sleep(max(0, t - time.time()))
        try:
            d = requete(DZ + chemin)
            if d.get("error", {}).get("code") != 4: return d
        except (OSError, ValueError): pass
        time.sleep(2 + 2 * n)
    return {}
suivis = tout("/me/following?type=artist&limit=50", lambda x: x["artists"])
lim, auj = (date.today() - timedelta(JOURS)).isoformat(), date.today().isoformat()
def catalogue(i):                             # les sorties récentes ne sont pas toujours dans les 100 premières
    L = []
    for k in (0, 100, 200):
        p = dz(f"artist/{i}/albums?limit=100&index={k}").get("data", []); L += p
        if len(p) < 100: break
    return L
def sorties(a):
    L = sorted((x for x in dz("search/artist?limit=10&q=" + urllib.parse.quote(a["name"])).get("data", []) if plat(x["name"]) == plat(a["name"])), key=lambda x: -x.get("nb_fan", 0))[:2]
    return [(a, x) for d in L for x in catalogue(d["id"]) if lim <= x.get("release_date", "") <= auj and x["record_type"] != "compile" and not MIX.search(x["title"]) and not live(x["title"])]
trouvees, cles = [], set()
for l in ThreadPoolExecutor(8).map(sorties, suivis):
    for a, x in l:
        k = a["id"] + "|" + plat(x["title"]) + "|" + x["record_type"]
        if k not in cles and k not in E["vus"]: cles.add(k); trouvees.append((k, a, x))

# --- deuxième avis, Apple Music : Deezer oublie parfois une sortie dans la liste d'un artiste. Une panne d'Apple ne bloque rien
AP, ecart, apple = os.environ.get("URL_APPLE", "https://itunes.apple.com/"), float(os.environ.get("ECART_APPLE", "3.2")), 0
def ap(chemin):                               # environ 20 demandes par minute au plus
    for n in range(3):
        time.sleep(ecart * (1 + 4 * n))
        try: return requete(AP + chemin).get("results", [])
        except (OSError, ValueError): pass
    raise LookupError
try:
    I = E.setdefault("apple", {})             # identifiants Apple, cherchés une seule fois par artiste
    for a in suivis:
        if a["id"] not in I:
            I[a["id"]] = next((x["artistId"] for x in ap("search?entity=musicArtist&limit=8&country=FR&term=" + urllib.parse.quote(a["name"])) if plat(x["artistName"]) == plat(a["name"])), 0); sauver()
    connues, L = {(a["id"], plat(x["title"])) for l in trouvees for a, x in [l[1:]]} | {tuple(k.split("|")[:2]) for k in E["vus"]}, [a for a in suivis if I[a["id"]]]
    for i in range(0, len(L), 10):
        lot = {I[a["id"]]: a for a in L[i:i + 10]}
        for x in ap("lookup?entity=album&limit=40&sort=recent&country=FR&id=" + ",".join(map(str, lot))):
            t, d = x.get("collectionName", ""), x.get("releaseDate", "")[:10]
            if x.get("wrapperType") != "collection" or not lim <= d <= auj or MIX.search(t) or live(t) or x.get("artistName") == "Various Artists": continue
            m = re.search(r" - (Single|EP)$", t); titre, genre = t[:m.start()] if m else t, m[1].lower() if m else "album"
            mots = f" {net(x.get('artistName', ''))} {net(t)} "       # collaboration rangée chez un autre artiste : on retrouve celui que tu suis
            for a in [lot[x["artistId"]]] if x.get("artistId") in lot else [a for a in lot.values() if f" {net(a['name'])} " in mots]:
                if (a["id"], plat(titre)) in connues: continue
                connues.add((a["id"], plat(titre))); apple += 1; trouvees.append((a["id"] + "|" + plat(titre) + "|" + genre, a, {"title": titre, "record_type": genre, "release_date": d}))
except LookupError: print("Apple Music n'a pas répondu : seules les sorties de Deezer sont traitées.")

# --- les mêmes sur Spotify
def chercher(a, x):
    for q in (f'album:"{x["title"]}" artist:"{a["name"]}"', f'{a["name"]} {x["title"]}'):
        L = [y for y in (sp("/search?" + urllib.parse.urlencode({"q": q, "type": "album", "limit": 10})).get("albums") or {}).get("items", []) if y and plat(y["name"]) == plat(x["title"]) and y.get("release_date", "") >= (date.today() - timedelta(JOURS + 5)).isoformat()]
        L.sort(key=lambda y: ((y["album_type"] == "album") != (x["record_type"] == "album"), -y["total_tracks"]))
        for y in L:
            if a["id"] in [z["id"] for z in y["artists"]]: return y, tout(f"/albums/{y['id']}/tracks?limit=50"), False
        for y in L[:2]:                       # l'artiste suivi n'est qu'invité : on cherche son titre
            T = [t for t in tout(f"/albums/{y['id']}/tracks?limit=50") if a["id"] in [z["id"] for z in t["artists"]]]
            if T: return y, T, True
    return None
moi = sp("/me")["id"]
P = next((p for p in tout("/me/playlists?limit=50") if p["name"] == NOM and p["owner"]["id"] == moi), None)
P = P or sp("/me/playlists", "POST", {"name": NOM, "public": False, "description": "Remplie automatiquement"})
contenu = [x["item"] for x in tout(f"/playlists/{P['id']}/items?limit=100&fields=next,items(item(uri,name,artists(name)))") if x.get("item")]
dedans = {t["uri"] for t in contenu}; connus = {cle_titre(t) for t in contenu}
# la playlist repart de zéro un vendredi sur deux, juste avant les ajouts (même calendrier que dans app.js)
DEPART, vides = date.fromisoformat(os.environ.get("VIDER_DEPUIS", "2027-01-01")), 0
echeance = (DEPART + timedelta((date.today() - DEPART).days // 14 * 14)).isoformat()
if date.today() >= DEPART and E.get("vide", "") < echeance:
    L = sorted(u for u in dedans if u.startswith(("spotify:track:", "spotify:episode:")))
    for i in range(0, len(L), 100): sp(f"/playlists/{P['id']}/items", "DELETE", {"items": [{"uri": u} for u in L[i:i + 100]]})
    vides, dedans, connus = len(L), set(), set(); E["vide"] = echeance; sauver()
ajoutes = absentes = 0; albums = {v["a"] for v in E["vus"].values()}
for k, a, x in trouvees:
    r = chercher(a, x)
    if not r: absentes += 1; continue         # pas encore sur Spotify : nouvel essai la semaine suivante
    y, T, invite = r; T = [t for t in T if not live(t["name"])]
    if live(y["name"]): T = []
    T = T if invite or y["album_type"] == "album" or y["total_tracks"] >= 4 else T[:1]
    if y["id"] not in albums:
        neufs = []
        for t in T:
            c = cle_titre(t)
            if t["uri"] not in dedans and (not c or c not in connus): neufs.append(t["uri"]); dedans.add(t["uri"]); connus.add(c)
        for i in range(0, len(neufs), 100): sp(f"/playlists/{P['id']}/items", "POST", {"uris": neufs[i:i + 100]})
        ajoutes += len(neufs)
        E["vus"][k] = {"a": y["id"], "d": x["release_date"], "u": neufs}; albums.add(y["id"])
    else: E["vus"][k] = {"a": y["id"], "d": x["release_date"], "u": []}
    sauver()

# --- ménage facultatif : seulement ce que ce programme a ajouté
otes = []
if GARDER > 0:
    vieux = (date.today() - timedelta(GARDER)).isoformat()
    otes = list(dict.fromkeys(u for v in E["vus"].values() if v["d"] < vieux for u in v["u"] if u in dedans))
    for i in range(0, len(otes), 100): sp(f"/playlists/{P['id']}/items", "DELETE", {"items": [{"uri": u} for u in otes[i:i + 100]]})
    for v in E["vus"].values():
        if v["d"] < vieux: v["u"] = []
E["fini"] = date.today().isoformat(); sauver()
m = f"{len(suivis)} artistes vérifiés, {len(trouvees) - absentes} sorties traitées, {vides} titres vidés, {ajoutes} ajoutés, {len(otes)} retirés, {absentes} sorties pas encore trouvées sur Spotify, {apple} sorties repérées seulement chez Apple Music."
print(m)
if os.environ.get("GITHUB_STEP_SUMMARY"): open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8").write(m + "\n")
