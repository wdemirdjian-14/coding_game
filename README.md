# JEMS Coding Game

Plateforme de challenges techniques chronométrés pour les consultants JEMS.
Premier challenge : **QCM Data Engineer — Databricks** (84 questions : Spark, Databricks & Delta, SQL, modélisation, qualité, Power BI, mises en situation).

🌐 Production : http://192.168.30.60:8780 · Espace manager : http://192.168.30.60:8780/admin

## Fonctionnement

**Manager (administrateur)**
1. Se connecte sur `/admin`.
2. Clique sur **+ Nouveau** : questionnaire, prénom, nom, email (optionnel), nombre de questions (tirage aléatoire ou toutes), durée maximale (optionnelle), ordre mélangé.
3. Un **lien unique** est généré : à copier, envoyer par email ou partager.
4. Suit en direct : statut (à faire / en cours / terminé), score, temps global, **temps par question**, réponses données vs bonnes réponses, erreurs, résultats **par thème**, correction de chaque question. Export CSV global et par consultant.
5. Onglet **Questionnaires** : import d'un nouveau QCM depuis Excel (même modèle que le QCM Databricks) pour challenger sur d'autres technologies.

**Consultant**
1. Ouvre son lien, voit les règles, clique sur **Démarrer**.
2. Répond question par question : compteur global (ou compte à rebours si durée max) + compteur par question. Pas de retour en arrière, aucune indication juste/faux.
3. À la fin : score global et message indiquant que tout a été transmis au manager JEMS.

Le lien est à usage unique : après la fin, il n'affiche que le résultat. En cas de rechargement de la page, le consultant reprend là où il en était (le chrono continue). Les bonnes réponses ne sont jamais envoyées au navigateur du consultant, et les temps sont mesurés côté serveur.

## Stack

- Node.js 22, Express, SQLite intégré à Node (`node:sqlite`), aucune étape de build front.
- Front HTML/CSS/JS, mobile first, charte JEMS (Open Sans, rose `#ff4c89` / orange `#ff7d55` / jaune `#ffbd11`).
- Docker + docker compose, données dans le volume `coding_game_data`.

```
src/        serveur (app.js = API, db.js, importXlsx.js, mailer.js)
public/     pages : index, quiz (consultant), admin (manager)
data/quizzes/   questionnaires livrés avec l'app (JSON)
test/       tests de bout en bout (node --test)
```

## En local

```bash
npm install
npm run dev        # http://localhost:3000 — admin / admin
npm test
```

## Déploiement (publication par tag)

Chaque tag `vX.Y.Z` poussé sur GitLab lance : tests dans Docker → build de l'image → `docker compose up -d` sur le serveur → vérification `/healthz`.

```bash
git tag v1.0.0
git push origin v1.0.0
```

### Mise en place (une seule fois)

1. **Runner sur le serveur** : dans GitLab, *Settings > CI/CD > Runners > New project runner*, tag `coding-game`. Puis sur 192.168.30.60 :
   ```bash
   sudo bash deploy/setup-runner.sh glrt-XXXXXXXX
   ```
   (installe Docker si besoin, installe et enregistre un runner *shell*, et l'ajoute au groupe docker).
2. **Variables CI/CD** (*Settings > CI/CD > Variables*, cochées *Masked*) :

   | Variable | Obligatoire | Exemple |
   |---|---|---|
   | `ADMIN_PASSWORD` | oui | mot de passe de l'espace manager |
   | `SESSION_SECRET` | oui | `openssl rand -hex 32` |
   | `ADMIN_USER` | non | `admin` |
   | `PUBLIC_URL` | non | `http://192.168.30.60:8780` |
   | `APP_PORT` | non | `8780` (le 8765 est déjà pris sur le serveur) |
   | `NOTIFY_TO` + `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | non | email envoyé au manager à chaque challenge terminé |

3. Pousser un tag.

Sans SMTP, les résultats restent consultables dans l'espace manager (et sont tracés dans les logs du conteneur).

### Exploitation

```bash
docker logs -f coding-game                     # logs
docker compose -p coding_game ps               # état
docker run --rm -v coding_game_data:/d -v $PWD:/b alpine cp /d/coding-game.db /b/backup.db   # sauvegarde
```

## Déploiement sur le VPS personnel (GitHub → https://coding.wazzz.fr)

Chaque tag `vX.Y.Z` poussé sur GitHub lance `.github/workflows/deploy.yml` : tests, puis connexion SSH au VPS, `git checkout` du tag, `docker compose up -d --build`, vérification `/healthz`. L'app écoute sur `127.0.0.1:8780`, et nginx la publie en HTTPS.

```bash
git tag v1.0.1
git push github v1.0.1
```

**Mise en place (une seule fois)**
1. Sur le VPS : `curl -fsSL https://raw.githubusercontent.com/wdemirdjian-14/coding_game/main/deploy/setup-vps.sh | sudo bash -s -- "<clé publique de déploiement>"` (crée l'utilisateur `deploy`, clone le dépôt dans `/opt/coding_game`, configure nginx et Let's Encrypt).
2. Secrets GitHub (*Settings > Secrets and variables > Actions*) : `VPS_HOST`, `VPS_USER` (`deploy`), `VPS_PORT` (si différent de 22), `VPS_SSH_KEY` (clé privée), `ADMIN_PASSWORD`, `SESSION_SECRET`, et éventuellement `SMTP_*` / `NOTIFY_TO`.
3. Le port SSH du VPS doit être joignable depuis GitHub Actions (pare-feu IONOS).

## Ajouter un questionnaire

- **Depuis l'interface** : onglet *Questionnaires* > importer un `.xlsx` au format du modèle (colonnes `N°, Thème, Notion, Niveau, Question, Code ou données, Réponse A–D, Bonne(s) réponse(s), Correction`). Plusieurs bonnes réponses : `A, C`.
- **Dans le code** : déposer un JSON dans `data/quizzes/` (voir `databricks-data-engineer.json`), chargé au démarrage.

Une question est comptée juste uniquement si **toutes** les bonnes réponses (et seulement elles) sont cochées.
