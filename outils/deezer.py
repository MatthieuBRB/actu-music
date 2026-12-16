"""Repère les sorties récentes d'artistes proches, via l'API publique de Deezer (sans clé).
usage : python3 deezer.py profil.json [--jours 10] > candidats.json
profil.json : {"poids": {"Artiste": 3, ...}, "suivis": [...], "ecoutes": [...]}
 - poids   : artistes qui servent de point de départ, et leur importance
 - suivis  : artistes suivis sur Spotify, exclus (le site les affiche déjà)
 - ecoutes : artistes écoutés mais non suivis, signalés avec "famille": "ecoute"
Les messages d'avancement partent sur stderr."""
import argparse, json, re, sys, time, unicodedata, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict
from datetime import date, timedelta
from threading import Lock

a = argparse.ArgumentParser(); a.add_argument("profil"); a.add_argument("--jours", type=int, default=10); a.add_argument("--max", type=int, default=450); a = a.parse_args()
P = json.load(open(a.profil, encoding="utf-8"))
plat = lambda s: re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c)).lower()).strip()
verrou, prochain = Lock(), [0.0]

def get(chemin):                       # 8 requêtes par seconde au plus (limite Deezer : 50 pour 5 s)
    for n in range(5):
        with verrou:
            t = max(time.time(), prochain[0]); prochain[0] = t + 0.125
        time.sleep(max(0, t - time.time()))
        try:
            d = json.load(urllib.request.urlopen("https://api.deezer.com/" + chemin, timeout=20))
            if not (isinstance(d, dict) and d.get("error", {}).get("code") == 4): return d
        except (OSError, ValueError): pass
        time.sleep(2 + 2 * n)
    return {}

def trouver(nom):
    L = [x for x in get("search/artist?limit=10&q=" + urllib.parse.quote(nom)).get("data", []) if plat(x["name"]) == plat(nom)]
    return max(L, key=lambda x: x.get("nb_fan", 0)) if L else None

pool = ThreadPoolExecutor(8)
suivis = {plat(x) for x in P["suivis"]}; ecoutes = {plat(x) for x in P["ecoutes"]} - suivis
noms = list(dict.fromkeys(list(P["poids"]) + P["ecoutes"]))
ids = {n: x for n, x in zip(noms, pool.map(trouver, noms)) if x}
print("introuvables :", [n for n in noms if n not in ids], file=sys.stderr)
score, via, art = defaultdict(float), defaultdict(list), {}
G = [n for n in P["poids"] if n in ids]
for n, r in zip(G, pool.map(lambda n: get(f"artist/{ids[n]['id']}/related?limit=25").get("data", []), G)):
    for k, x in enumerate(r):
        if plat(x["name"]) in suivis | ecoutes: continue
        score[x["id"]] += P["poids"][n] * (1 - k / 50); via[x["id"]].append(n); art[x["id"]] = x
cibles = sorted(score, key=score.get, reverse=True)[:a.max]
for n in P["ecoutes"]:
    if n in ids and plat(n) in ecoutes: i = ids[n]["id"]; art[i] = ids[n]; score[i] = 99; via[i] = []; cibles.insert(0, i)
print(len(score), "artistes proches,", len(cibles), "vérifiés", file=sys.stderr)
lim, auj = (date.today() - timedelta(a.jours)).isoformat(), date.today().isoformat(); out = []
for i, alb in zip(cibles, pool.map(lambda i: get(f"artist/{i}/albums?limit=100").get("data", []), cibles)):
    for x in alb:
        if lim <= x.get("release_date", "") <= auj:
            out.append({"artiste": art[i]["name"], "titre": x["title"], "type": x["record_type"], "date": x["release_date"], "famille": "ecoute" if score[i] == 99 else "proche", "via": via[i][:5], "score": round(score[i], 1), "fans": art[i].get("nb_fan"), "id": x["id"]})
vus, uniq = set(), []
for x in sorted(out, key=lambda x: (-x["score"], x["date"])):
    c = plat(x["artiste"]) + "|" + plat(re.sub(r"[(\[].*?[)\]]", "", x["titre"]))
    if c not in vus: vus.add(c); uniq.append(x)
def detail(x):
    d = get(f"album/{x.pop('id')}"); x["titres"] = d.get("nb_tracks"); x["genres"] = [g["name"] for g in d.get("genres", {}).get("data", [])]; x["artiste_principal"] = d.get("artist", {}).get("name"); return x
json.dump(list(pool.map(detail, uniq)), sys.stdout, ensure_ascii=False, indent=0)
