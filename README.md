<div align="center">

# CÉDRIC contre ISSA

### antifitna — l’affiche de votre rivalité.

**Duels, défis, records coop, saisons et trophées. Avec le chambrage qui va avec.**

`100 % STATIQUE` · `SANS COMPTE` · `GITHUB PAGES` · `SUPABASE EN OPTION`

**[Ouvrir l’app →](https://feuille2cedric.github.io/antifitna/)**

</div>

---

## Le concept

antifitna sert à garder les comptes entre deux potes, **Cédric** et **Issa**, sur des jeux web ou n’importe quel autre jeu. Chaque jeu a sa fiche et son type :

| Type | Comment ça marche |
| --- | --- |
| **Duel · score** | Chacun a un score, le meilleur gagne (plus haut, plus bas ou chrono selon le jeu). Nul possible. |
| **Duel · victoire / défaite** | On note seulement qui a gagné, ou nul (échecs, jeux de combat…). |
| **Duel · manches** | Score en manches gagnées (2–1), avec un format BO1 à BO7 ou libre. |
| **Coop** | Vous jouez ensemble : on note le score du duo et l’app garde le record commun. |
| **Défi solo** | L’un pose un score à battre avec une deadline, l’autre poste ses tentatives. Défi réussi dès qu’une tentative bat la cible, raté si la deadline passe. |

Et autour :

- **ELO** global et par jeu, calculé sur les duels (K = 32, départ à 1000) ;
- **saisons de 3 mois** (hiver, printemps, été, automne) : ELO et bilan repartent à zéro, les records et trophées restent à vie ;
- **trophées** : premier sang, rouleau compresseur, remontada, fanny, recordman, chasseur de prime, bourreau, champion de saison ;
- **stats** : séries en cours et meilleures séries, forme récente, courbe ELO, progression des records ;
- **chambrage** : commentaire ou excuse sur chaque entrée, plus des phrases salées générées automatiquement ;
- **fil d’activité** avec un badge « nouveau depuis ta dernière visite » ;
- tout se **modifie** et se **supprime** depuis l’historique.

## Partager les scores (Supabase)

Sans configuration, les données restent dans le navigateur (localStorage). Pour que vous voyiez tous les deux les mêmes scores, en temps réel :

1. Crée un projet gratuit sur [supabase.com](https://supabase.com).
2. Dans **SQL Editor**, colle le contenu de [`supabase/schema.sql`](./supabase/schema.sql) et lance-le.
3. Dans **Project Settings → API**, copie la **Project URL** et la clé **anon public**.
4. Colle-les dans [`dist/config.js`](./dist/config.js), puis commit et push.

Si des données locales existent déjà dans un navigateur, l’app propose de les envoyer vers Supabase.

> Accès volontairement ouvert : il n’y a ni compte ni code. Toute personne qui a l’adresse du site peut lire, ajouter, modifier ou supprimer des entrées.

## Lancer en local

```bash
python -m http.server 8080 --directory dist
```

Puis ouvre <http://localhost:8080>.

## Déploiement

Le workflow [`pages.yml`](./.github/workflows/pages.yml) publie le dossier `dist` sur GitHub Pages à chaque push sur `main`.

## Structure

```text
.
├── .github/workflows/pages.yml  # Publication GitHub Pages
├── dist/
│   ├── index.html               # Squelette de l’app
│   ├── styles.css               # Style « affiche de combat »
│   ├── app.js                   # Données, ELO, défis, saisons, chambrage
│   └── config.js                # Clés Supabase (facultatif)
├── supabase/schema.sql          # Table + règles d’accès + temps réel
└── README.md
```

---

<div align="center">

**Les scores mentent parfois. Les historiques, beaucoup moins.**

</div>
