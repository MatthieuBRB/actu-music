"""Propose des albums marquants d'artistes proches de tes goûts que tu ne suis pas et n'écoutes pas, via l'API publique de Deezer.
usage : python3 incontournables.py profil.json [--exclus decouvertes.json] > incontournables.json
Pour chaque artiste proche (au moins 20 000 fans sur Deezer), garde ses deux albums studio les plus écoutés.
"deja" : nombre de fois où l'artiste a déjà été présenté (liste "incontournables" de decouvertes.json). Il peut revenir.
Les messages d'avancement partent sur stderr."""
import argparse, json, re, sys, time, unicodedata, urllib.parse, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Lock

a = argparse.ArgumentParser(); a.add_argument("profil"); a.add_argument("--exclus"); a.add_argument("--max", type=int, default=160); a = a.parse_args()
P = json.load(open(a.profil, encoding="utf-8"))
plat = lambda s: re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", re.sub(r"\s*[(\[].*?[)\]]", "", s)) if not unicodedata.combining(c)).lower()).strip()
E = json.load(open(a.exclus, encoding="utf-8")) if a.exclus else {}
deja = defaultdict(int)
for n in E.get("incontournables", []): deja[plat(n)] += 1
NON = re.compile(r"\b(live|deluxe|remix(es|ed)?|episode|radio|mix(ed|tape)?|yearmix|instrumentals?|acoustic|karaoke|anniversary|edition|version|best of|greatest|hits|collection|anthology|compilation|reissue|unplugged|sessions?|asot|vol\.? ?\d|christmas|noël)\b", re.I)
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
connus = {plat(x) for x in list(P["poids"]) + P["suivis"] + P["ecoutes"]}
G = [n for n in P["poids"]]
ids = {n: x for n, x in zip(G, pool.map(trouver, G)) if x}
score, via, art = defaultdict(float), defaultdict(list), {}
for n, r in zip(ids, pool.map(lambda n: get(f"artist/{ids[n]['id']}/related?limit=25").get("data", []), ids)):
    for k, x in enumerate(r):
        if plat(x["name"]) in connus or x.get("nb_fan", 0) < 20000: continue
        score[x["id"]] += P["poids"][n] * (1 - k / 50); via[x["id"]].append(n); art[x["id"]] = x
cibles = sorted(score, key=score.get, reverse=True)[:a.max]
print(len(score), "artistes proches,", len(cibles), "vérifiés", file=sys.stderr)
lim = (date.today() - timedelta(60)).isoformat()

def albums(i):
    out, vus = [], set()
    for al in sorted(get(f"artist/{i}/albums?limit=200").get("data", []), key=lambda z: -z.get("fans", 0)):
        k = plat(al["title"])
        if al["record_type"] != "album" or al["release_date"] > lim or NON.search(al["title"]) or k in vus: continue
        vus.add(k); d = get(f"album/{al['id']}")
        if not 6 <= d.get("nb_tracks", 0) <= 30 or d.get("artist", {}).get("id") != i: continue
        out.append({"artiste": art[i]["name"], "titre": al["title"], "date": al["release_date"], "titres": d["nb_tracks"], "fans_album": al.get("fans", 0),
                    "fans_artiste": art[i].get("nb_fan"), "genres": [g["name"] for g in d.get("genres", {}).get("data", [])], "via": via[i][:5], "score": round(score[i], 1), "deja": deja[plat(art[i]["name"])]})
        if len(out) == 2: break
    return out

res = [x for l in pool.map(albums, cibles) for x in l]
print(len(res), "albums", file=sys.stderr)
json.dump(res, sys.stdout, ensure_ascii=False, indent=0)
