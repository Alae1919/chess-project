# Double voie

App de productivité à deux voies : toi d'un côté, tes agents de l'autre. Un serveur Node, une base SQLite,
un seul utilisateur. Elle s'ouvre sur tous tes appareils avec le même mot de passe et se synchronise en direct.

## L'essayer sur ton ordinateur

Il faut Node 22.13 ou plus récent.

```bash
cd tools/double-voie
npm ci
APP_PASSWORD='un mot de passe long' AGENT_TOKEN=$(openssl rand -hex 24) npm start   # http://localhost:3000
npm test
```

## La mettre en ligne sur le serveur du jeu d'échecs

Elle tourne à côté du jeu, derrière le même Caddy. Elle reste éteinte tant que le profil n'est pas activé.

1. Crée un enregistrement DNS **A**, par exemple `focus.ton-domaine.eu`, vers l'adresse du serveur.
2. Ajoute au fichier `.env` du serveur :

```bash
COMPOSE_PROFILES=double-voie            # ou monitoring,double-voie si le monitoring est actif
DOUBLE_VOIE_ADDRESS=focus.ton-domaine.eu
DOUBLE_VOIE_PASSWORD=...                # 12 caractères au moins
DOUBLE_VOIE_AGENT_TOKEN=...             # openssl rand -hex 24
DOUBLE_VOIE_ANTHROPIC_API_KEY=          # facultatif, voir plus bas
```

3. Lance `docker compose -f docker-compose.prod.yml up -d --build`.

Si une valeur contient un `$`, écris-la entre apostrophes.

**Sauvegarde** (la base est dans le volume `double_voie_data`) :

```bash
docker exec double_voie node -e "new (require('node:sqlite').DatabaseSync)('/data/double-voie.db').exec(\"VACUUM INTO '/data/copie.db'\")"
docker cp double_voie:/data/copie.db ./double-voie-$(date +%F).db && docker exec double_voie rm /data/copie.db
```

## Sur chaque appareil

Ouvre l'adresse et entre le mot de passe. Pour les notifications sur iPhone (iOS 16.4 ou plus récent) : dans Safari,
Partager, « Sur l'écran d'accueil », ouvre l'app depuis son icône, puis Bilan, « Activer sur cet appareil ».

## Claude

Les tests et corrections passent par l'API d'Anthropic, payante à l'usage. La clé reste sur le serveur.

| Variable du conteneur | Rôle | Défaut |
|---|---|---|
| `ANTHROPIC_API_KEY` | Sans elle, l'app demande une explication écrite au lieu d'un test | aucune |
| `CLAUDE_MODEL` | Modèle utilisé | `claude-opus-5-6` |
| `CLAUDE_DAILY_LIMIT` | Nombre maximum d'appels par jour | 60 |

Claude Opus 5.6 impose une conservation des données de 30 jours chez Anthropic. Si un modèle refuse une demande,
l'API peut la confier à un autre modèle (`fallbacks`).

## Les agents envoient leur état

**Claude Code**, automatiquement : copie le contenu de `claude-hooks.json` dans `~/.claude/settings.json`, remplace
`VOTRE-ADRESSE`, et définis `DOUBLE_VOIE_TOKEN` dans ton terminal avec la valeur de `DOUBLE_VOIE_AGENT_TOKEN`.
L'app reçoit la première ligne de ta demande, le nom du dossier et la dernière réponse de l'agent.

**N'importe quel autre agent ou script** :

```bash
curl https://focus.ton-domaine.eu/api/agent -H "Authorization: Bearer $DOUBLE_VOIE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"id":"cache-redis","title":"Ajouter le cache Redis","state":"working","est":20}'
```

| Champ | Rôle |
|---|---|
| `id` | Identifiant choisi par l'agent. Réutilise-le pour mettre à jour la même tâche |
| `state` | Obligatoire : `working` (travaille), `waiting` (t'attend), `finished` (a fini) |
| `title`, `project`, `message` | Ce que tu vois dans l'app |
| `est` | Durée estimée, en minutes |
| `summary` | Résumé final. Le test est écrit à partir de lui : n'y mets aucun secret |

Le jeton des agents permet seulement d'envoyer un état. Il ne donne accès à aucune de tes données.
