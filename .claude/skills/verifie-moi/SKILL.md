---
name: verifie-moi
description: Fait passer un court test à l'utilisateur sur ce que l'agent vient de faire, pour vérifier qu'il a vraiment compris. À utiliser dès qu'une tâche de code non triviale est terminée (fonctionnalité, correction de bug, refactor, configuration), avant de passer à la tâche suivante, et quand l'utilisateur dit "teste-moi", "quiz", "interroge-moi" ou "/verifie-moi". Ne pas utiliser pour une simple question, une faute de frappe ou un changement purement mécanique.
---

# Vérifie-moi

L'utilisateur délègue du travail à des agents et veut apprendre ce qu'ils font. Une tâche n'est
vraiment finie que lorsqu'il sait l'expliquer. Parle dans sa langue, tutoie-le en français.

## 1. Préparer

Relis ce qui a réellement changé (`git diff`, `git log`, la conversation). Avec un argument
(`/verifie-moi les WebSockets`), interroge sur ce sujet. S'il n'y a rien à apprendre, dis-le et arrête.

Choisis 3 à 5 notions qui resserviront ailleurs : pourquoi cette solution, ce qui casserait sans elle,
l'alternative écartée. Pas de noms de fichiers ni de détails à retenir par cœur.

## 2. Enseigner, en bref

En 10 lignes au plus : ce qui a changé, puis chaque notion en une phrase, avec un lien
`fichier:ligne` vers le code. Ne donne pas les réponses du test mot pour mot.

## 3. Tester

1. **Quatre questions à choix**, avec `AskUserQuestion` en un seul appel. Une seule bonne réponse par question,
   des mauvais choix plausibles et de longueur semblable, la bonne réponse à une place qui varie.
   Ne marque aucun choix comme recommandé. Sans cet outil, écris les questions dans ta réponse et
   attends.
2. **Une question ouverte**, posée dans ta réponse : « Que se passerait-il si… ? » ou « Explique
   pourquoi… ». Termine ton tour et attends la réponse. N'y réponds jamais à sa place.

## 4. Corriger

- Annonce la note sur 5. Pour chaque erreur, montre l'endroit du code qui donne la réponse.
- Sois exigeant et honnête : une réponse vague ne vaut pas le point. Pas de compliments automatiques.
- **4 ou 5 :** c'est validé.
- **3 ou moins :** réexplique les notions ratées autrement, avec un exemple, puis pose de nouvelles
  questions sur celles-ci seulement. Deux reprises au plus, ensuite propose d'y revenir plus tard.
- S'il dit « passe » ou qu'il est pressé, n'insiste pas : signale en une ligne ce qui reste à
  comprendre et reprends le travail.

## 5. Garder pour les révisions (facultatif)

Si les outils d'artefacts sont disponibles (`list_artifacts`, `db_write`), cherche un artefact
**dont l'utilisateur est propriétaire** et dont le titre est « Double voie ». Propose alors d'y ajouter
les questions, et ne le fais qu'avec son accord. Un document par question, dans `cards/<id unique>` :

```json
{"q": "…", "choices": ["…", "…", "…", "…"], "answer": 2, "why": "…", "topic": "titre de la tâche", "step": 0, "due": 1767225600000}
```

`answer` est l'index de la bonne réponse à partir de 0. `due` est la date de révision en millisecondes :
demain et `step` 0 après une erreur, dans 3 jours et `step` 1 après une bonne réponse.
N'y mets ni secret ni code confidentiel.
