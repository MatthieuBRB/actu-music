"""Liste les albums studio marquants des artistes suivis ou écoutés, via l'API publique de Deezer (sans clé).
usage : python3 catalogue.py profil.json [--exclus decouvertes.json] > catalogue.json
Garde trois albums par artiste au plus, sans les versions live, deluxe, remix, les mix ni les émissions.
Un album déjà proposé peut revenir : "deja" = nombre de fois où il l'a été (liste "proposes" du fichier donné à --exclus)."""
import argparse, json, re, sys, time, unicodedata, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Lock

a = argparse.ArgumentParser(); a.add_argument("profil"); a.add_argument("--exclus"); a = a.parse_args()
P = json.load(open(a.profil, encoding="utf-8"))
plat = lambda s: re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", re.sub(r"\s*[(\[].*?[)\]]", "", s)) if not unicodedata.combining(c)).lower()).strip()
cle = lambda art, t: plat(art) + "|" + plat(t)
E = json.load(open(a.exclus, encoding="utf-8")) if a.exclus else {}
from collections import Counter
deja = Counter(E.get("proposes", []))
NON = re.compile(r"\b(live|deluxe|remix(es|ed)?|episode|radio|mix(ed|tape)?|yearmix|instrumentals?|acoustic|karaoke|anniversary|edition|version|best of|greatest|hits|collection|anthology|compilation|reissue|unplugged|sessions?|asot|vol\.? ?\d|christmas)\b", re.I)
verrou, prochain = Lock(), [0.0]

def get(chemin):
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

def artiste(nom):
    L = [x for x in get("search/artist?limit=10&q=" + urllib.parse.quote(nom)).get("data", []) if plat(x["name"]) == plat(nom)]
    if not L: return []
    x = max(L, key=lambda x: x.get("nb_fan", 0)); lim = (date.today() - timedelta(60)).isoformat(); vus, out = set(), []
    for al in sorted(get(f"artist/{x['id']}/albums?limit=200").get("data", []), key=lambda z: -z.get("fans", 0)):
        k = cle(nom, al["title"])
        if al["record_type"] != "album" or al["release_date"] > lim or NON.search(al["title"]) or k in vus: continue
        vus.add(k); d = get(f"album/{al['id']}")
        if not 6 <= d.get("nb_tracks", 0) <= 30 or plat(d.get("artist", {}).get("name", "")) != plat(nom): continue
        out.append({"artiste": nom, "titre": al["title"], "date": al["release_date"], "titres": d["nb_tracks"], "fans": al.get("fans", 0), "ecoute": P["poids"].get(nom, 0), "suivi": nom in P["suivis"], "deja": deja[k]})
        if len(out) == 3: break
    return out

noms = list(dict.fromkeys(P["suivis"] + P["ecoutes"]))
res = [x for l in ThreadPoolExecutor(8).map(artiste, noms) for x in l]
print(len(noms), "artistes,", len(res), "albums", file=sys.stderr)
json.dump(res, sys.stdout, ensure_ascii=False, indent=0)
