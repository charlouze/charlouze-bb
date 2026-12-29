# Ce que bb permet au dashboard

Recherche du ticket [#144](https://github.com/charlouze/charlouze-bb/issues/144), le 30 décembre 2026, avec bb 0.52.0 et son SDK 0.6.255.

- **Essayé** : vu dans un bb jetable, avec un plugin d'essai et Claude Haiku 5.5, sauf mention contraire.
- **Mesuré** : lu dans le bb en service ou sur GitHub, sans rien y écrire.
- **Lu** : dans les types du SDK (`bb-plugin-sdk.d.ts`, `bb-plugin-sdk-app.d.ts`), les références de la skill `bb-plugin-authoring` livrée avec bb, ou le code livré.

## 1. La page

Oui, sur bureau et sur téléphone.

- `app.slots.navPanel` donne une page pleine à `/plugins/<plugin>/<path>/*`, avec une entrée dans la navigation. **Essayé**.
- Sur téléphone (fenêtre de 390 × 844), on y arrive en deux touches : ouvrir la barre latérale, puis toucher l'icône dans la colonne de gauche. La page prend alors tout l'écran, sous la barre de titre de bb. **Essayé**.
- L'icône n'a pas de texte dans cette colonne, mais peut porter un compteur (`experimental_useBadge`). **Essayé**.
- L'adresse porte un sous-chemin que la page reçoit (`subPath`) : un lien direct vers un chantier s'ouvre bien. Ses segments arrivent encodés. **Essayé**. Des filtres peuvent aller dans l'adresse avec `experimental_search`. **Lu** (`frontend-core-slots.md`).

Inconnu : le rendu dans l'application mobile de bb et sur un vrai téléphone. Seule une fenêtre étroite de Chrome a été essayée.

## 2. Lancer une étape

Oui : une commande écrite au début du premier message est interprétée, même pour une skill `disable-model-invocation: true`.

| Premier message, passé à `threads.spawn` | Résultat (**essayé**) |
| --- | --- |
| `/essai-secret banane 42`, skill du projet réservée à l'humain | Interprétée, avec ses arguments |
| `/mattpocock-skills:wait-what …`, skill d'un plugin Claude réservée à l'humain | Interprétée |
| `/wait-what …`, la même sans son préfixe | Interprétée : Claude Code retrouve le nom complet |
| Une phrase qui demande à l'agent d'appeler `essai-secret` | Refusée : « cannot be used with Skill tool due to disable-model-invocation » |
| `Salut. /essai-secret milieu` | Pas interprétée comme commande. Le modèle a cherché la skill, puis l'a lancée par son outil : à ne pas tenir pour acquis |

La transcription de Claude Code montre la balise `<command-name>` dans les trois premiers cas : c'est bien la commande, et non le modèle, qui a chargé la skill. bb note ce message comme venant de l'humain (`initiator: "user"`). `threads.send` avec une commande, dans un thread arrêté, marche aussi. **Essayé**.

Donc : la commande d'abord, seule, avec ses arguments.

**Environnement.**

- `project-default` a créé un worktree neuf, sur une branche `bb/<titre>-<thread>`. **Essayé**, sur un projet neuf.
- Un worktree explicite demande `hostId`, sans quoi l'appel échoue (« hostId is required unless workspace.type is personal »). `projects.list` le donne dans `sources`. **Essayé**.
- Autres choix : le dépôt principal (`workspace: { type: "unmanaged", path: null }`) et un environnement existant (`{ type: "reuse", environmentId }`). **Lu** (`createThreadRequestSchema`).

**Provider et modèle.**

- `providerId`, `model`, `reasoningLevel` et `permissionMode` se passent à l'appel. **Essayé**.
- Sans eux, le thread est parti sur **Codex** (`gpt-6.3-astra`), pas sur Claude, dans un bb neuf. bb prend sinon le dernier choix fait dans le projet. **Essayé** pour Codex, **lu** pour le reste (`bb thread spawn --help`). Le dashboard doit donc toujours nommer le provider.
- Sous Codex, la commande n'a pas été interprétée : le modèle a cherché la skill avec des commandes shell, puis a suivi son texte. **Essayé**, avec une skill du projet que Codex ne liste pas.

Inconnu : une commande du framework sous Codex, où bb liste pourtant `charlouze-skills:guided-review`. Aucune vraie commande du framework n'a été lancée.

## 3. Agir page fermée

Oui.

- Une tâche planifiée du serveur (`bb.background.schedule`, cron à la minute) a lancé un thread avec sa commande, sans aucune page ouverte. Le thread a fini, et le serveur a reçu `thread.idle`. **Essayé**.
- Le serveur reçoit aussi `interaction.pending` quand un agent pose une question par l'outil de son harnais. **Essayé**. Il reçoit `thread.failed` quand un thread échoue. **Lu**.
- Une heure manquée, bb éteint ou plugin déchargé, donne un seul rattrapage, et deux passages ne se chevauchent pas. Pour une boucle plus fine que la minute : `bb.background.service`. **Lu** (`backend-events.md`).
- Une erreur dans la tâche ne se voit que dans `bb plugin list` et le journal du plugin. **Essayé** : le dashboard doit montrer lui-même un lancement raté.
- `gh` se lance depuis l'entrée hôte du plugin, comme `plugin/host.ts` le fait déjà à l'arrêt d'un agent. **Lu**.

Limite : rien ne part quand la machine de bb est éteinte ou en veille. Et rien, dans bb, n'empêche un double lancement : au plugin de noter ce qu'il a lancé.

## 4. Retrouver les threads d'un ticket

**Ce que le plugin attache.** Un objet JSON par thread et par plugin, 256 Kio au plus.

- Posé à la création (`pluginMetadata`), ou plus tard sur n'importe quel thread, même lancé par quelqu'un d'autre (`updatePluginMetadata`). **Essayé**, les deux sur des threads du plugin d'essai ; `plugin/server.ts` le fait déjà sur les threads de l'humain.
- Relu pour 200 threads en un appel (`experimental_listPluginMetadata`), archivés compris. **Essayé** à trois threads, **lu** pour le reste.
- bb ne cherche pas par métadonnée : il faut lister les threads, puis lire les leurs. **Lu** (`ThreadListArgs`).
- L'identifiant du plugin est la clé. Son passage de `grilling` à `charlouze` ([#150](https://github.com/charlouze/charlouze-bb/pull/150)) change donc l'espace lu par défaut ; l'ancien se lit en passant `pluginId: "grilling"`. **Lu**.

**Ce qu'il lit d'un thread qu'il n'a pas créé**, par `threads.list`, sans lire la conversation. **Mesuré** sur 200 threads du bb en service :

- `title`, qui peut être vide, et `titleFallback` : le premier message, coupé à 80 caractères. Une commande suivie d'un numéro y tient. Le premier message entier demande `threads.timeline`.
- `environmentBranchName`, qui **reste après la suppression du worktree** : les 65 threads concernés l'ont encore.
- `projectId`, `parentThreadId`, `originPluginId`, `archivedAt`.

**La pull request d'un thread.** Le RPC `pullRequests` de `bb--github-pr-status` ne suffit pas. Il part de la branche actuelle de l'environnement. **Mesuré** sur les threads de ce projet : aucun n'a donné de pull request. Il répond `absent` pour ceux du dépôt principal, dont la branche est `main`, et `unavailable` (« Environment is not ready ») pour ceux dont le worktree est supprimé.

Le rapprochement le plus sûr est `environmentBranchName` = `headRefName` de la pull request lue sur GitHub. Il ne dit rien des threads lancés depuis `main`, comme `/guided-review` ou `/implement-spec` : pour eux, restent la métadonnée et le numéro dans le premier message.

## 5. Savoir ce qu'un thread attend

En deux niveaux.

**L'état, pour tous à la fois.** `threads.list` rend `status`, `runtime.displayStatus`, `queuedWork` et `hasPendingInteraction`. **Essayé** : 3 à 6 ms pour une dizaine de threads.

**Une série ou une revue.** bb ne le sait pas. Une série du framework est un message ordinaire : le thread est `idle`, avec `hasPendingInteraction: false`. Seule une question posée par l'outil du harnais (`AskUserQuestion`) le met à `true`, avec un statut `active`. **Essayé**, les deux cas.

Il faut donc les lecteurs du plugin (`readGrilling`, `readGuidedReview`), qui lisent le thread entier. Lire 25 vrais threads de ce projet, l'un après l'autre, a pris 0,6 s en tout, de 5 à 82 ms et jusqu'à 1,3 Mo par thread. **Mesuré**, hors temps des lecteurs. Cela suffit si le serveur ne relit un thread qu'à son arrêt et garde le résultat ; relire tout à chaque affichage serait du gaspillage.

`threads.experimental_headState` n'aide pas : il rend tâches, commandes, mode plan et contexte, mais ni série ni question en attente. **Essayé**.

## 6. Mener au bon endroit

Oui, avec un relais à écrire dans le plugin.

- `toThread(threadId)` ne prend pas d'onglet : seulement `split` et `messageSeq`, ce dernier pour viser un message. **Lu** (`BbNavigate`).
- Le panneau d'un thread ne s'ouvre que depuis ce thread. Le relais essayé : la page retient la cible en mémoire, navigue, puis un composant sans rendu, placé dans le thread par `experimental_threadHeaderRow`, appelle `openTab({ tab, target })`. **Essayé** sur téléphone et sur bureau : l'onglet s'ouvre sur la bonne cible.
- Sur téléphone, l'onglet couvre tout le thread : on arrive droit sur la série. **Essayé**.
- Revenir ensuite au même thread par un lien simple rouvre l'onglet, resté ouvert, sans cible. **Essayé** sur bureau. Pour mener à la conversation, le relais doit donc fermer le panneau (`panel.close()`). **Lu** pour cette fermeture.
- `openTab` n'ouvre que les onglets du plugin lui-même : le dashboard doit vivre dans le même plugin que Grilling et Revue. **Lu**.

Inconnu : la cible étant en mémoire, une notification ou un lien ouvert dans un nouvel onglet du navigateur la perd. Aucun paramètre d'adresse n'a été trouvé pour ouvrir un onglet d'un thread. L'essai porte sur un onglet d'essai, pas sur les vrais onglets Grilling et Revue, qui utilisent la même API.

## 7. Lire GitHub

Oui, par `gh`, avec une seule requête GraphQL pour plusieurs dépôts.

- **Contenu et coût** : tickets ouverts, parents, sous-tickets, blocages, labels, pull requests, reviews et tickets fermés par chaque pull request, pour trois dépôts : 6 points sur 5 000 par heure, en 0,9 s. **Mesuré**. À une lecture par minute : 360 points par heure. Le coût monte avec le nombre de dépôts et la taille des pages.
- **Compte** : la mesure a été faite avec l'app `charlouze-dev-agent`, qui ne voit que les dépôts où elle est installée. Le plugin, lui, lit avec le compte `gh` de l'humain, en écartant `GH_TOKEN`. **Lu** (`plugin/host.ts`). Son quota est alors partagé avec tout ce que l'humain lance par `gh`.
- **Fraîcheur** : il faut interroger, car aucun webhook n'arrive sans adresse publique. En REST, une lecture conditionnelle (`If-None-Match`) sans changement répond 304 et ne coûte rien : le compteur n'a pas bougé entre deux. **Mesuré**. Une relecture peut aussi partir de `thread.idle`, quand un agent vient de finir.
- **Ce que bb a déjà** : un plugin `GitHub`, livré mais non installé, liste tickets et pull requests de plusieurs dépôts, toutes les 15 minutes, et lance un thread depuis un ticket. Il ne lit pas les sous-tickets. **Lu** (`builtin-plugins/github/dist/server.js`). Il ne remplace pas une lecture à nous.

Inconnu : le coût avec tous les dépôts de l'humain, et si l'ajout d'un sous-ticket ou d'un blocage change la réponse d'une lecture conditionnelle.

## Ce qui change un ticket de la carte

- [#146](https://github.com/charlouze/charlouze-bb/issues/146) : la pull request ne se lit pas par bb pour la plupart des threads. Le lien repose sur la métadonnée, la branche et le numéro du premier message.
- [#147](https://github.com/charlouze/charlouze-bb/issues/147) : lancer sans page marche. Restent au plugin : nommer provider, modèle et environnement, éviter les doublons, montrer les échecs.
- [#149](https://github.com/charlouze/charlouze-bb/issues/149) : le dashboard est à deux touches sur téléphone, derrière une icône sans texte, et peut mener droit à une série.
