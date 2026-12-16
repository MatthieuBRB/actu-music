# actu-music

Site personnel : nouveautés des artistes suivis sur Spotify, découvertes de la semaine et ajout à plusieurs playlists en un clic.

Site statique pour GitHub Pages, sans serveur ni secret. La connexion Spotify (PKCE) reste dans le navigateur.

`outils/deezer.py` repère les sorties d’artistes proches à partir d’un profil (jamais déposé ici).

`outils/catalogue.py` liste les albums plus anciens des artistes suivis, pour la partie « À rattraper ».

`outils/completer.py` ajoute pochettes et nombre de titres à `decouvertes.json` après chaque réécriture.

`outils/auto.py`, lancé chaque vendredi par GitHub Actions, remplit la playlist « Nouveautés » une fois les trois secrets enregistrés.

`decouvertes.json` contient la sélection hebdomadaire :
`{"maj":"AAAA-MM-JJ","intro":"…","items":[{"artiste":"","titre":"","famille":"","raison":"","source":{"nom":"","url":"https://…"}}]}`
