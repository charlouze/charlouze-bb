# Ce que le SDK bb permet pour une revue guidée

Recherche pour l'issue [#2](https://github.com/charlouze/charlouze-bb/issues/2), sous la carte [#1](https://github.com/charlouze/charlouze-bb/issues/1). Date : 2026-11-30.

## Sources

Toutes locales, de première main :

- **AUTH** : la skill intégrée `bb-plugin-authoring`, `C:\Users\me\AppData\Local\Programs\bb\resources\app.asar.unpacked\node_modules\bb-app\server\dist\builtin-skills\bb-plugin-authoring\` (`SKILL.md`, `references\*.md`).
- **BP** : les plugins intégrés, `...\bb-app\server\dist\builtin-plugins\` (code compilé `dist/`).
- **SRV** : le serveur bb, `...\bb-app\server\dist\start-server.js`.
- **DTS** : les déclarations de `@get-bb/plugin-sdk` 0.6.205, installé dans un dossier temporaire hors du dépôt (`bundled-types/bb-plugin-sdk.d.ts`, `bb-plugin-sdk-app.d.ts`). bb installé : 0.50.1. La version exacte du SDK que ce bb embarque n'a pas été vérifiée (`bb plugin types` la réalignerait).
- **LOG** : le journal d'événements du thread bb où tourne cette recherche (`bb thread log --self --json --all`), lu en lecture seule. Preuve « en pratique » pour la question 4.
- **GR** : la skill `guided-review` de charlouze-skills, `C:\Users\me\.claude\plugins\cache\charlouze-skills\charlouze-skills\652d1c2e5599\skills\guided-review\SKILL.md`.

Aucun plugin n'a été installé dans bb.

## Ce dont la revue guidée a besoin (GR)

- `gh` sous l'identité de l'humain : le script `guided-review.sh` retire lui-même `GH_TOKEN` et `GITHUB_TOKEN` (GR l. 21).
- L'extrait de diff autour d'un `path`/`line` pour chaque fil, chargé seulement quand on l'atteint (GR l. 46).
- Un élément à la fois, opinion de l'agent, verdict de l'humain (GR l. 46).
- Un fichier de soumission montré en entier, puis `submit` après accord (GR l. 78).
- La skill est `disable-model-invocation: true` (GR l. 5) : c'est l'humain qui la lance par `/guided-review`, l'agent ne l'appelle pas par l'outil `Skill`.

## 1. Un outil natif peut-il afficher une carte interactive et rendre le choix à l'agent ?

**Oui, avec deux nuances qui comptent.**

Comment :

- Côté serveur, l'outil (`bb.agents.registerTool`) appelle `bb.ui.requestInput({ threadId, rendererId, title, payload, timeoutMs?, presentation?, describeSubmission? })`, qui se résout en `{ outcome: "submitted", value }` ou `{ outcome: "cancelled", reason }` (AUTH `references/backend-cli-agents.md` l. 130-160).
- Côté app, un slot `pendingInteraction` dont l'`id` égale le `rendererId` dessine le formulaire, avec `submit(value)` et `cancel()` (AUTH `references/frontend-core-slots.md` l. 211-217). `experimental_useQuestionFormHost()` donne les raccourcis clavier des choix (AUTH `references/frontend-hooks-and-ui.md` l. 42-49).
- Référence complète : le plugin `ask-user-question` (BP `ask-user-question/dist/server.js` l. 27), qui fait exactement ça : questions, options, texte libre, minuteur.

Nuance 1, **où s'affiche la carte** : le formulaire **remplace le composer** tant qu'il est en attente ; ce n'est pas une carte dans la timeline. La timeline reçoit une ligne « Waiting for … » puis « Submitted … », dont `describeSubmission(value)` fournit le titre, un détail Markdown et un `payload` rendu par le `experimental_timelineRenderer` du plugin (AUTH `backend-cli-agents.md` l. 139-149). Pour une carte riche *dans* la timeline, la voie est autre : un bloc de code dans le message de l'agent rendu par `experimental_codeFenceRenderer`, ou une directive `messageDirective` (AUTH `references/frontend-renderer-slots.md` l. 134-197) ; un tel composant peut ouvrir un onglet du panneau et agir sur le composer (`useComposer()`, AUTH `frontend-hooks-and-ui.md` l. 68-71), mais il ne rend rien directement à un appel d'outil.

Nuance 2, **comment le choix revient** : l'appel d'outil ne bloque pas. Dès que le formulaire s'ouvre, l'agent reçoit tout de suite le texte « The request is shown to the user. A successful result will arrive separately. Do not ask again or assume an answer. Continue independent work; if blocked, briefly say what you are waiting for and end your turn. » (SRV l. 169820). La réponse arrive plus tard comme message système `tool-result-delivered` mis en file sur le thread, qui relance l'agent actif ou inactif ; une erreur n'atteint qu'un agent actif (SRV `deliverDetachedToolResult`, l. 226150-226170 ; AUTH `backend-cli-agents.md` l. 151-154). Pour la revue, c'est un tour par verdict : compatible avec le rythme « un élément à la fois », mais l'agent termine son tour à chaque question.

À noter : avec le provider claude-code, l'`AskUserQuestion` natif de Claude Code est déjà rendu par bb (`supportsNativeUserQuestion: true`, BP `provider-claude-code/dist/server.js` ; traitement dans `provider-claude-code/dist/host.js` l. 283), et `ask-user-question` se désactive alors (BP `ask-user-question/dist/server.js` l. 27, `configure`). La collecte de verdicts de `/guided-review` peut donc déjà passer par une carte sans aucun plugin.

Non vérifié : le rendu réel en direct ; la latence de relance après un `tool-result-delivered` sous claude-code.

## 2. Afficher le diff d'une PR, ou un fichier à une ligne, dans un panneau, et l'ouvrir depuis un message ou une carte ?

**Oui pour le fichier à une ligne ; oui pour le diff, sans surlignage de ligne natif.**

Comment :

- **Fichier à une ligne** : `useBbNavigate().experimental_openFilePreview({ target, location })`, avec `target = { kind: "workspace", environmentId, path, experimental_ref? }` et `location = { kind: "line", line, column } | { kind: "range", startLine, endLine }` (DTS `bb-plugin-sdk-app.d.ts` l. 25714-25756 ; AUTH `frontend-hooks-and-ui.md` l. 50-56). `experimental_ref` accepte `HEAD` ou un SHA : on peut ouvrir le fichier tel qu'il est à la tête de la PR, en lecture seule, si le commit est présent dans le worktree. Un `fileOpener` reçoit aussi `experimental_lineRange` (AUTH `frontend-core-slots.md` l. 249-279), et `experimental_SourceCode` accepte `highlightedLines` (AUTH `references/frontend-components.md` l. 119-123).
- **Diff** : le composant `experimental_Diff` prend le patch d'un fichier, y compris un patch de l'API REST GitHub ou un `@@` nu, en vue unifiée ou côte à côte, avec dépliage du contexte si on fournit les deux versions complètes (AUTH `frontend-components.md` l. 134-158). Il n'a pas de prop de ligne ciblée : pour pointer une ligne, il faut découper le patch au bon hunk, ou surcharger le rendu.
- **Panneau** : un onglet `experimental_tab` de contexte `thread`, `availability: "action"`, ouvert par `experimental_useAppPanel().openTab({ tab, params, title })` (AUTH `frontend-hooks-and-ui.md` l. 325-360 ; `frontend-core-slots.md` l. 167-177).
- **Depuis un message ou une carte** : `messageDirective` et `experimental_codeFenceRenderer` peuvent appeler `openTab` (AUTH `frontend-renderer-slots.md` l. 144-150, 184-185) ; `messageDirective` reçoit aussi `openWorkspaceFile(path)`. Un `messageAction` reçoit `experimental_panel` (l. 211-226).
- Le plugin intégré `github` lit déjà les fichiers et les commentaires de revue d'une PR par `gh api repos/…/pulls/<n>/files` et `…/comments` (BP `github/dist/server.js` l. 51), et AUTH le cite comme référence de `experimental_Diff` (`plugins/github/app.tsx`).

Non vérifié : l'ouverture avec `experimental_ref` sur un SHA absent du worktree (sans doute une erreur) ; le rendu de `experimental_Diff` sur un très gros patch.

## 3. Instructions injectées par thread et skill `guided-review` en cours : combinaison, et détection

**Partiellement.** Elles s'ajoutent, mais pas à chaud ; et le plugin ne sait qu'indirectement que la skill tourne.

Comment se combinent les instructions :

- `bb.agents.configure(ctx => ({ tools, skills, instructions }))` et `bb.agents.contributeInstructions(({ threadId, projectId }) => string | null)` sont synchrones et appelés à `thread.start` et `turn.submit` (AUTH `backend-cli-agents.md` l. 188-227).
- Ordre : instructions standard de bb, extraits statiques des outils retenus, `contributeInstructions`, `configure`, instructions utilisateur, puis du workspace ; chaque contribution est tronquée à 32 768 caractères (l. 246-251).
- **Elles ne prennent effet qu'à la prochaine construction de la session du provider ; bb ne modifie jamais une session en cours** (l. 224-226). Elles vont dans les instructions système, à côté de la skill, pas dedans : une skill chargée au milieu de la conversation n'est ni remplacée ni modifiée.

Détection de la skill :

- Aucun événement « skill lancée » dans le SDK (liste des événements, AUTH `references/backend-events.md` l. 3-38).
- Mais le journal du thread porte les appels d'outils : un `item/completed` de type `toolCall` avec `tool: "Skill"` et `arguments.skill` (LOG, seq 26, 27, 891). Un plugin peut l'écouter : `experimental_thread.events` (notification, au plus une par seconde) puis `bb.sdk.threads.events.list({ types, afterSeq })` (AUTH `backend-events.md` l. 106-111 ; `references/backend-sdk.md` l. 270-273).
- Or `guided-review` est `disable-model-invocation: true` : lancée par l'humain en `/guided-review`, elle n'apparaît pas comme appel `Skill`, mais sans doute comme texte du message utilisateur. Non vérifié.
- Voie plus sûre : un signal explicite. La skill (ou l'humain) appelle un outil du plugin ou une commande `bb <plugin> …` qui ouvre la session de revue ; ou le plugin lance lui-même la revue (`bb.sdk.threads.spawn` avec `pluginMetadata`, AUTH `backend-sdk.md` l. 104-110), et `configure` reconnaît alors le thread par `context.pluginMetadata`. Ce signal demanderait de toucher à `guided-review`, donc une issue sur charlouze/charlouze-skills.

Non vérifié : si le provider claude-code reconstruit sa session à chaque tour (ce qui rendrait les instructions effectives dès le tour suivant) ; la forme exacte d'un `/guided-review` tapé dans le journal.

## 4. Les événements de la timeline (appels d'outils, sous-agents) remontent-ils au plugin en pratique ?

**Oui**, par lecture, pas par poussée.

Comment : `bb.events.on("experimental_thread.events", ({ thread, sequence }) => …)` annonce que la séquence a avancé, sans contenu ; on lit ensuite `bb.sdk.threads.events.list` ou `bb.sdk.threads.timeline` (AUTH `backend-events.md` l. 106-111 ; `backend-sdk.md` l. 252-273). Les types d'événements incluent `item/started`, `item/completed`, `item/delegation/progress`, `item/delegation/completed`, `turn/started`, `turn/completed`, `system/interaction/lifecycle` (DTS `threadEventSchema`, l. 931 et suivantes). `interaction.pending` est poussé directement (AUTH `backend-events.md` l. 17).

Preuve en pratique (LOG, thread de cette recherche, provider claude-code) : 4 `toolCall` (dont `Skill` avec son argument), 70 `commandExecution`, des `fileRead` et `search`, 2 `delegation` (sous-agents, avec `label`, `status`, `background`) et des `backgroundTask`. Les appels d'outils du sous-agent remontent aussi dans le thread parent, rattachés par `parentToolCallId` (LOG seq 891).

Non vérifié : la latence réelle ressentie par un plugin (coalescence d'une seconde annoncée) ; le rendu personnalisé de ces lignes : `experimental_timelineRenderer` ne vaut que pour les lignes des providers du plugin lui-même, les types du cœur gardent le rendu de bb (AUTH `frontend-renderer-slots.md` l. 256-273).

## 5. Le code hôte peut-il lancer `gh` sous l'identité de l'humain ?

**Oui.**

Comment : une entrée hôte (`bb.host` dans le manifeste, `experimental_defineHostEntry`, appelée du serveur par `bb.hosts.experimental_client(...).call(...)`) peut utiliser `child_process` et appeler les outils du `PATH` (AUTH `references/backend-foundation.md` l. 160-232, 329-332). Les plugins intégrés le font : `github-pr-status` lance `gh` « dans le workspace de l'environnement, sur sa machine », avec le login `gh` de cette machine (BP `github-pr-status/skills/github-pr-status/SKILL.md` ; ordonnanceur de processus `gh` dans `github-pr-status/dist/host.js` l. 71). Le plugin `github` lance `gh` depuis son serveur (BP `github/dist/server.js` l. 51).

Identité : `gh` prend le compte de son login, sauf si `GH_TOKEN` ou `GITHUB_TOKEN` est dans l'environnement. L'environnement hérité du démon hôte bb n'en contient pas (vérifié dans le processus de cette recherche, lancé par lui). Comme le fait `guided-review.sh`, le code hôte doit tout de même les retirer explicitement avant d'appeler `gh`, par prudence. L'agent, lui, peut continuer à lancer le script de la skill par Bash, comme dans Claude Code.

Non vérifié : que le processus worker de l'entrée hôte hérite exactement de l'environnement du démon.

## Ce que ça change pour les autres tickets

- **#3, discussion intégrée au code** : faisable. Un onglet de panneau avec `experimental_Diff` ou l'aperçu de fichier à une ligne (`experimental_openFilePreview` + `location`), ouvert depuis un bloc rendu dans le message de l'agent. Pour la réponse de l'humain, le plugin `agent-annotations` montre un modèle : `bb.ui.registerMentionProvider` résout une mention du composer en contexte au moment de l'envoi (BP `agent-annotations/dist/server.js` l. 7) ; on pourrait insérer une mention « fichier:ligne » depuis le diff. `experimental_Diff` n'ayant pas de ligne ciblée, le centrage sur la ligne d'un fil est à construire.
- **#4, où j'en suis dans la pile** : les données sont accessibles (`gh` côté hôte ou serveur, journal des appels d'outils), et les surfaces existent (`experimental_threadHeaderRow`, cartes de contexte, `experimental_CollapsibleStackCard`). La progression dans la revue n'est connue du plugin que s'il la lit dans le journal ou si l'agent la lui dit par un outil.
- **#5, branchement** : pas d'événement « skill lancée », et les instructions injectées ne s'appliquent pas à chaud. Le branchement le plus solide est explicite (outil ou commande du plugin appelé par la skill, ou revue lancée par le plugin) ; la détection passive du `/guided-review` reste à vérifier.
