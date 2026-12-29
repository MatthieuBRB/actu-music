"""Complète decouvertes.json depuis l'API publique de Deezer : pochette (copiée dans pochettes/), nombre de titres, type et date.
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
    if (x.get("img") or x.get("img_web")) and x.get("titres"): continue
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
# pochettes hébergées avec le site : certains navigateurs ou bloqueurs refusent les images de Deezer
import hashlib, os
dossier = os.path.join(os.path.dirname(os.path.abspath(f)), "pochettes"); os.makedirs(dossier, exist_ok=True); garder = set()
for x in D["items"]:
    web = x.get("img_web") or (x.get("img") if str(x.get("img", "")).startswith("https://") else "")
    if not web: continue
    nom = hashlib.md5(web.encode()).hexdigest()[:16] + ".jpg"; chemin = os.path.join(dossier, nom)
    if not os.path.exists(chemin):
        for n in range(4):
            try:
                b = urllib.request.urlopen(re.sub(r"/\d+x\d+-", "/300x300-", web), timeout=20).read()
                if b[:3] == b"\xff\xd8\xff": open(chemin, "wb").write(b); break
            except OSError: pass
            time.sleep(2 + 2 * n)
    if os.path.exists(chemin): x["img"], x["img_web"] = "pochettes/" + nom, web; garder.add(nom)
for n in os.listdir(dossier):
    if n.endswith(".jpg") and n not in garder: os.remove(os.path.join(dossier, n))
json.dump(D, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(D["items"]), "éléments, introuvables :", ko or "aucun")
