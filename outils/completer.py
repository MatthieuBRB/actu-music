"""Complète decouvertes.json depuis l'API publique de Deezer : pochette, nombre de titres, type et date.
usage : python3 outils/completer.py decouvertes.json   (à lancer après chaque réécriture du fichier)
Affiche les éléments introuvables, à corriger ou à retirer."""
import json, re, sys, time, unicodedata, urllib.parse, urllib.request
plat = lambda s: re.sub(r"[\W_]+", " ", "".join(c for c in unicodedata.normalize("NFD", re.sub(r"\s*[(\[].*?[)\]]", "", s)) if not unicodedata.combining(c)).lower()).strip()
def get(u):
    for n in range(5):
        time.sleep(0.12)
        try:
            d = json.load(urllib.request.urlopen("https://api.deezer.com/" + u, timeout=20))
            if "error" not in d: return d
        except (OSError, ValueError): pass
        time.sleep(2 + 2 * n)
    return {}
f = sys.argv[1]; D = json.load(open(f, encoding="utf-8")); ko = []
for x in D["items"]:
    if x.get("img") and x.get("titres"): continue
    L = []
    for q in (f'artist:"{x["artiste"]}" album:"{x["titre"]}"', f'{x["artiste"]} {x["titre"]}', f'{x["artiste"]} ' + re.sub(r"\s*[(\[].*?[)\]]", "", x["titre"])):
        L = [a for a in get("search/album?limit=25&q=" + urllib.parse.quote(q)).get("data", []) if plat(a["artist"]["name"]) == plat(x["artiste"]) and plat(a["title"]) == plat(x["titre"])]
        if L: break
    if not L:                                  # la recherche tarde parfois à connaître une sortie : on passe par l'artiste
        A = [a for a in get("search/artist?q=" + urllib.parse.quote(x["artiste"])).get("data", []) if plat(a["name"]) == plat(x["artiste"])][:2]
        L = [dict(b) for a in A for b in get(f"artist/{a['id']}/albums?limit=200").get("data", []) if plat(b["title"]) == plat(x["titre"])]
    L = [d for d in (get(f"album/{a['id']}") for a in L[:6]) if d]
    if not L: ko.append(f'{x["artiste"]} - {x["titre"]}'); continue
    d = min(L, key=lambda d: abs(d["nb_tracks"] - x["titres"]) if x.get("titres") else (d["release_date"] != x.get("date"), -d["nb_tracks"]))
    x["img"], x["titres"], x["type"] = d["cover_big"], d["nb_tracks"], d["record_type"]; x.setdefault("date", d["release_date"])
json.dump(D, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(D["items"]), "éléments, introuvables :", ko or "aucun")
