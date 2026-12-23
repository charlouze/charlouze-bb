# Ce que bb permet à un plugin d'afficher

Réponse à [« Ce que bb permet à un plugin d'afficher »](https://github.com/charlouze/charlouze-bb/issues/70), pour la maquette de [la reprise de l'interface du grilling](https://github.com/charlouze/charlouze-bb/issues/69). Elle remplace [la recherche précédente](https://github.com/charlouze/charlouze-bb/issues/2) pour ce qui touche à l'affichage.

**Conventions.** Ce qui porte un lien a été lu dans la source liée. Ce qui est marqué *(déduit)* est un calcul ou une conclusion tirée de ces sources. Rien n'a été essayé dans une instance de bb.

## Versions

| Élément | Version | Source |
| --- | --- | --- |
| bb installé | 0.52.0, aussi la dernière version stable sur npm | `bb --version`, `npm view bb-app dist-tags` |
| SDK livré avec bb 0.52.0 | 0.6.255 | `packages/plugin-sdk/package.json` au tag `desktop-v0.52.0` |
| SDK fixé par le plugin | 0.6.157 | `plugin/package.json` |
| Dernier SDK publié | 0.6.329 | `npm view @get-bb/plugin-sdk dist-tags` |

Tous les liens de code pointent sur le tag [`desktop-v0.52.0`](https://github.com/get-bb/bb/tree/desktop-v0.52.0), commit `d7a3c5d7`.

**Un SDK plus récent ne change pas la réponse.** Les types publiés ont été comparés :

- de 0.6.157 à 0.6.255, `PluginAppSlots` gagne trois emplacements : `experimental_threadRail`, `experimental_threadRailOutline` et `experimental_threadContextItem`. S'en servir oblige à relever le SDK du plugin ; tous les autres emplacements de ce document existent déjà en 0.6.157 ;
- de 0.6.255 à 0.6.329, `PluginAppSlots` est identique ;
- sur la branche `main` de bb au 22 décembre 2026, `theme.css` et le seuil mobile sont inchangés.

« Expérimental » veut dire que le nom porte le préfixe `experimental_` et que l'API peut encore changer ([`docs/api_to_audit.md`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/docs/api_to_audit.md#L1-L10)). Un nom sans préfixe est tenu pour stable.

## Seuil mobile

- **Mobile : largeur de fenêtre de 767 px ou moins. Desktop : à partir de 768 px** ([`use-compact-viewport.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/hooks/use-compact-viewport.tsx#L10)). C'est le `md:` de Tailwind.
- C'est la **fenêtre** qui compte, pas le panneau ni la colonne. Un panneau de 300 px sur desktop reste « desktop ».
- Les tailles tactiles (texte et boutons plus grands) demandent en plus un pointeur grossier : `(max-width: 767px) and (pointer: coarse)` ([`theme.css`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/theme.css#L110-L150)). Une fenêtre étroite à la souris a la disposition mobile avec les tailles desktop.
- L'app iOS et Android est une coque autour de la même page web, threads et plugins compris ([`apps/mobile/README.md`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/mobile/README.md#L6-L24)). Il n'y a donc pas de troisième format à dessiner *(déduit)*.

## Emplacements

La colonne du thread fait au plus 760 px, avec 16 px de marge de chaque côté ([`page-shell.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/page-shell.tsx#L43-L68)). Il reste donc **728 px utiles sur desktop, et 358 px sur un téléphone de 390 px** *(déduit)*.

### Dans le fil

| Emplacement | Statut | Mobile | Desktop | Taille | Ce qu'il permet |
| --- | --- | --- | --- | --- | --- |
| Bloc de code d'un langage choisi, `experimental_codeFenceRenderer` | expérimental | oui | oui | largeur de la colonne, hauteur libre ; jusqu'à 1100 px avec `experimental_WideBlock`, SDK > 0.6.157 ([doc `experimental_WideBlock`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L216-L223)) | Remplace le bloc par un composant React du plugin, interactif, dès le début du streaming. Peut ouvrir le panneau. **L'agent doit écrire ce bloc.** [doc `experimental_codeFenceRenderer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L174-L215) |
| Directive, `messageDirective` (`::nom{cle="valeur"}`) | stable | oui | oui | idem | Même chose, pour une ligne avec des attributs texte. Inerte tant que la ligne n'est pas complète. **L'agent doit écrire cette ligne.** [doc `messageDirective`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L141-L173) |
| Ajout à un message, `experimental_messageMetadata` | expérimental | oui | oui | au-dessus du message, ou dans sa rangée d'actions | Composant React **autour** de n'importe quel message, sans rien demander à l'agent. Le composant reçoit l'identité du message, pas son texte, et ne le remplace pas. [doc `experimental_messageMetadata`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L224-L236) |
| Action de message, `messageAction` | stable, options expérimentales | oui | oui | bouton icône ou ligne du menu « … » | Icône et libellé dessinés par bb. Aussi sur une sélection de texte. [doc `messageAction`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L237-L296) |
| Corps d'une ligne d'outil, `experimental_timelineRenderer` | expérimental | oui | oui | corps déplié de la ligne | Réservé aux lignes du plugin ou de ses propres providers. **Les messages et les outils de claude-code sont exclus.** [doc `experimental_timelineRenderer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L351-L368) |

### Autour du composer

| Emplacement | Statut | Mobile | Desktop | Taille | Ce qu'il permet |
| --- | --- | --- | --- | --- | --- |
| Bannière, `app.composer.customize({ banners })` | stable | oui | oui | largeur de la colonne ; **aucune hauteur maximale** posée par bb | Composant React libre au-dessus du composer, qui reste utilisable. `card` : cadre de bb, rayon 8 px, bordure, fond `surface-raised-solid` ([`chrome-style-tokens.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/chrome-style-tokens.ts#L10-L11)). `bare` : aucun cadre ([`PluginComposerBanners.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/plugin/PluginComposerBanners.tsx#L47-L53)). Absente si le composer est masqué, thread archivé par exemple. [doc composer](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L196-L215) |
| Carte repliable, `experimental_CollapsibleStackCard` | expérimental | oui | oui | en-tête, puis contenu ; repliée au départ | Composant de bb à placer dans une bannière `bare`. [doc carte repliable](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-collapsible-stack-card.md#L1-L14) |
| Formulaire à la place du composer, `pendingInteraction` | stable | oui | oui | hauteur du contenu limitée à `min(512 px, 50 % de l'écran)`, puis défilement ([`PendingInteractionShell.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/thread/pending-interactions/PendingInteractionShell.tsx#L146-L194)) | Composant React libre dans un cadre de bb. **Le composer est masqué tant que le formulaire attend** ([`FollowUpPromptBox.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/promptbox/FollowUpPromptBox.tsx#L708-L717)). [doc `pendingInteraction`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-core-slots.md#L238-L245) |
| Boutons du composer, `actions` | stable | seulement composer déplié | oui | icônes ; trois plugins visibles, le reste derrière un bouton | Composants React à côté du micro et de l'envoi. [SDK, `ComposerCustomization`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/plugin-sdk/src/app-contract.ts#L5224-L5254) |
| Menus `+` et envoi, `plusMenu`, `sendMenu` | stable | oui | oui | lignes de menu | Dessinés par bb : libellé, icône, description. [doc composer](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L196-L215) |
| Popup du composer, `experimental_popups` | expérimental | tiroir | popup, comme le menu des mentions | placée par bb | Composant React libre, ouvert par une commande ou par le menu `+`. [doc popups](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L220-L237) |
| Boîte du composer entière, `experimental_composer` | expérimental, **exclusif** | oui | oui | celle du composer | Remplace la zone de saisie **partout dans bb**, nouveau thread compris. Il faut refaire éditeur, mentions, pièces jointes et voix. Un seul plugin gagne, au choix de l'utilisateur. [doc `experimental_composer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L39-L49), [doc emplacements exclusifs](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/exclusive-slots.md#L3-L42) |
| Rangée de contexte, `experimental_threadContextItem` (partie `banner`) | expérimental, SDK > 0.6.157 | oui | oui ; si l'élément a aussi une partie `card`, seulement quand le thread est trop étroit pour la carte | segment d'une rangée ; un seul déplié à la fois | Résumé, action et détail, à côté du thread parent, des fichiers modifiés et de la PR. [doc rangée de contexte](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-registration.md#L285-L301) |

### Autour du thread

| Emplacement | Statut | Mobile | Desktop | Taille | Ce qu'il permet |
| --- | --- | --- | --- | --- | --- |
| Onglet du panneau, `experimental_tab` | expérimental | **plein écran, couvre le thread** ([`CompactSecondaryPanelShelf.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/secondary-panel/CompactSecondaryPanelShelf.tsx#L244-L266)) | à côté du thread | 50 % par défaut ([`threadSecondaryPanelAtoms.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/secondary-panel/threadSecondaryPanelAtoms.ts#L19)), redimensionnable ; 240 px au moins de chaque côté ([`sizing.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/lib/split-layout/sizing.ts#L1-L14)) | Composant React libre. `fixed` : un onglet non fermable, que le plugin peut cacher. `action` : des onglets fermables avec paramètres. `padded` : marge de 16 px et défilement de bb ; `flush` : bord à bord, défilement à gérer ([`ThreadSecondaryPanel.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/secondary-panel/ThreadSecondaryPanel.tsx#L780-L822)). [doc `experimental_tab`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-core-slots.md#L192-L203) |
| Rangée sous l'en-tête, `experimental_threadHeaderRow` | expérimental | oui | oui | toute la largeur du thread, hauteur libre | Composant React toujours visible au-dessus de la conversation. Peut ouvrir le panneau. [doc rangée d’en-tête](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-thread-header-row.md#L1-L39) |
| Bouton d'en-tête, `experimental_threadAction` avec `placement: "header"` | expérimental | replié dans le menu du thread | oui | icône et libellé | Dessiné par bb. [doc bouton d’en-tête](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-registration.md#L192-L217) |
| Carte de contexte, `experimental_threadContextItem` (partie `card`) | expérimental, SDK > 0.6.157 | **non** ([`ThreadDetailView.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/views/thread-detail/ThreadDetailView.tsx#L278-L280)) | si le thread fait au moins 1072 px de large ([`PluginThreadContextCard.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/plugin/PluginThreadContextCard.tsx#L49-L61)) ; sinon derrière un bouton | 288 px de large, 576 px de haut au plus ([`PluginThreadContextCard.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/plugin/PluginThreadContextCard.tsx#L368-L381)) | Lignes et sections au style de bb, à droite de la conversation. [doc carte de contexte](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-thread-context-card.md#L1-L48) |
| Rail, `experimental_threadRail` | expérimental, SDK > 0.6.157 | **non** | si le thread fait au moins 896 px ([`PluginThreadRail.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/plugin/PluginThreadRail.tsx#L23)) | étroit, au bord droit | Petit élément sous le plan du thread. [doc rail](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-thread-rail.md#L61-L75) |
| Ligne ou section de l'onglet Info, `experimental_threadInfoRow`, `experimental_threadInfoSection` | expérimental | oui, dans le panneau | oui, dans le panneau | celle du panneau | Lignes au style de bb. [doc onglet Info](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-registration.md#L222-L283) |

### Hors du thread

| Emplacement | Statut | Mobile | Desktop | Taille | Ce qu'il permet |
| --- | --- | --- | --- | --- | --- |
| Surcouche, `experimental_appOverlay` | expérimental | oui | oui | libre | React monté une fois par fenêtre : bouton flottant, feuille du bas, modale. bb ne fournit ni position, ni focus, ni adaptation. [doc `experimental_appOverlay`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-core-slots.md#L92-L103) |
| Page du plugin, `navPanel` | stable | oui | oui | toute la zone principale | Page entière, avec son entrée de navigation et son panneau. On quitte le thread. [doc `navPanel`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-core-slots.md#L104-L150) |
| Script de contenu, `app.contentScripts` | stable | oui | oui | sans objet | Accès au DOM de bb. **Aucune garantie** sur ce DOM, et tout est à nettoyer soi-même. [doc scripts de contenu](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-core-slots.md#L3-L60) |

La liste complète est dans [SDK, `PluginAppSlots`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/plugin-sdk/src/app-contract.ts#L4782). Sont laissés de côté les emplacements sans rapport avec un thread en grilling : barre latérale, réglages, page d'accueil, navigateur, rendu de code et de diff.

## Actions possibles

| Action | Possible ? | Comment, et à quelle condition |
| --- | --- | --- |
| Ouvrir le panneau sur un onglet | oui | `experimental_useAppPanel().openTab(…)`, avec une cible pour dire quoi montrer. Depuis une bannière, un bloc du fil, une rangée d'en-tête. [doc contrôleur du panneau](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L344-L398) |
| Fermer le panneau | oui | `close()`, ou `toggleTab(…)`. Même source. |
| Savoir si l'onglet est visible | oui | `experimental_useTabVisible()`. Même source. |
| Choisir la largeur du panneau | **non** | Aucune méthode du contrôleur ne la donne ni ne la règle. C'est l'humain qui la tire *(déduit de l'absence dans le contrat)*. |
| Envoyer un message, par le composer | oui | `useComposer().submit()`. Il envoie le brouillon : il faut donc remplacer puis rendre celui de l'humain, comme `plugin/composer.ts`. Refusé pendant un formulaire en attente. [doc `useComposer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L71-L138) |
| Envoyer un message, sans le composer | oui | `useSdk().threads.send(…)` côté app ([doc `useSdk`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L5-L21)), ou `bb.sdk.threads.send(…)` côté serveur. Le brouillon n'est pas touché. Sans thread expéditeur, l'auteur retenu est l'utilisateur ([`dispatch-author.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/server/src/services/threads/dispatch-author.ts#L15-L31)) : le message s'affiche comme le sien *(déduit)*. |
| Préremplir le composer, y mettre le focus | oui | `insert`, `replace`, `focus`. [doc `useComposer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L71-L138) |
| Verrouiller la saisie | oui | `setInputLock(true)`, levé tout seul quand le composant disparaît. Le composer reste visible, en lecture seule. [doc `useComposer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L71-L138) |
| Remplacer le composer dans un thread, le temps d'une réponse | oui | `bb.ui.requestInput(…)` côté serveur, avec un `pendingInteraction`. Réponse de 64 Kio au plus ; délai de dix minutes par défaut, sept jours au plus. [doc `requestInput`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/backend-cli-agents.md#L134-L170) |
| Masquer le composer sans rien mettre à la place | **non** | Aucune API. Un script de contenu pourrait le cacher en CSS, sans garantie. |
| Remplacer le composer d'un seul thread, durablement | **non** | `experimental_composer` vaut pour tout bb. |
| Habiller un message de l'agent | en partie | Autour : `experimental_messageMetadata`. Dedans : seulement là où l'agent a écrit une directive ou un bloc de code prévu. |
| Remplacer ou masquer un message ordinaire de l'agent | **non** | Les messages utilisent toujours le rendu de bb ([doc `experimental_timelineRenderer`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-renderer-slots.md#L351-L368)). |
| Faire défiler jusqu'à un message | oui | `useBbNavigate().toThread(id, { messageSeq })` : bb charge l'historique et surligne le message. [doc rail, « Revealing a message »](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-thread-rail.md#L112-L118) |

### Le formulaire à la place du composer

C'est la piste la plus proche de « taper une carte pour répondre », et elle a des règles précises :

- **Elle ne demande pas d'outil.** `requestInput` est une méthode du serveur du plugin. Une demande de plugin n'est liée à aucun tour ([`pending-interactions.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/server/src/services/interactions/pending-interactions.ts#L557-L561)), et seules les demandes liées à un tour bloquent l'envoi d'un message ([`pending-interactions.ts` (db)](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/db/src/data/pending-interactions.ts#L238-L255), [`thread-send.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/server/src/services/threads/thread-send.ts#L182-L197)). Le plugin peut donc ouvrir le formulaire en lisant la série, puis envoyer la réponse en message ordinaire, ce qui respecte l'ADR 0001 *(déduit, à essayer avant de s'y engager)*.
- **bb impose un cadre** : une ligne de titre repliable avec un point ambre, puis « Requested by Grilling » en anglais, puis le contenu du plugin ([`PendingInteractionShell.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/thread/pending-interactions/PendingInteractionShell.tsx#L146-L194), [`PluginPendingInteractionComposer.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/plugin/PluginPendingInteractionComposer.tsx#L94-L110)).
- **Replier le cadre ne rend pas le composer.** Il faut répondre ou annuler *(déduit de [`FollowUpPromptBox.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/promptbox/FollowUpPromptBox.tsx#L708-L717))*.
- **La bannière du plugin reste visible au-dessus** du formulaire ([`FollowUpPromptBox.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/promptbox/FollowUpPromptBox.tsx#L896-L912)).
- Chaque réponse laisse une ligne « Submitted … » dans le fil ; le plugin en choisit le libellé ([doc `requestInput`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/backend-cli-agents.md#L134-L170)).
- Un rechargement du plugin annule le formulaire : il faut savoir le rouvrir ([doc `requestInput`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/backend-cli-agents.md#L134-L170)).

## Thème clair

Le thème actif sur ce poste est `default` (`bb theme show`). Les valeurs viennent de [`theme.css`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/theme.css#L498-L740). La colonne « Rendu » est **calculée** depuis `oklch` et `color-mix`, à l'arrondi près ; les rouges foncés sortent un peu du sRVB et sont ramenés à la couleur la plus proche.

Le plugin emploie les classes de bb (`bg-card`, `text-muted-foreground`, `border-border`…) et n'écrit aucune couleur en dur ([doc styles](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/bb-guide/skills/bb-plugin-authoring/references/frontend-hooks-and-ui.md#L324-L330)). La maquette nomme donc ses variables comme ci-dessous.

| Variable | Valeur dans bb | Rendu |
| --- | --- | --- |
| `--canvas` | `oklch(1 0 0)` | `#ffffff` |
| `--ink` | `oklch(0.3211 0 0)` | `#333333` |
| `--background` | `var(--canvas)` | `#ffffff` |
| `--foreground` | `var(--ink)` | `#333333` |
| `--card` | `var(--canvas)` | `#ffffff` |
| `--popover` | `var(--canvas)` | `#ffffff` |
| `--primary` | `oklch(0.27 0 0)` | `#262626` |
| `--primary-foreground` | `oklch(1 0 0)` | `#ffffff` |
| `--secondary` | `color-mix(in oklch, var(--ink) 8%, var(--canvas))` | `#ededed` |
| `--accent` | `color-mix(in oklch, var(--ink) 8%, var(--canvas))` | `#ededed` |
| `--muted` | `color-mix(in oklch, var(--ink) 11%, var(--canvas))` | `#e6e6e6` |
| `--muted-foreground` | `oklch(0.44 0 0)` | `#525252` |
| `--subtle-foreground` | `oklch(0.5 0 0)` | `#636363` |
| `--readback-foreground` | `oklch(0.47 0 0)` | `#5b5b5b` |
| `--timeline-accent` | `oklch(0.55 0.1 250)` | `#4075aa` |
| `--state-hover` | `color-mix(in oklab, var(--ink) 5.9%, transparent)` | `#333333` à 5.9 % |
| `--state-active` | `color-mix(in oklab, var(--ink) 11.8%, transparent)` | `#333333` à 11.8 % |
| `--destructive` | `oklch(0.45 0.19 25.8625)` | `#a5000f` |
| `--destructive-foreground` | `oklch(1 0 0)` | `#ffffff` |
| `--destructive-text` | `oklch(0.45 0.19 25.8625)` | `#a5000f` |
| `--attention` | `oklch(0.74 0.15 80)` | `#dc9e12` |
| `--attention-foreground` | `var(--ink)` | `#333333` |
| `--warning` | `oklch(0.7 0.16 50)` | `#eb7c33` |
| `--warning-text` | `oklch(0.55 0.14 50)` | `#b0540e` |
| `--success` | `oklch(0.7 0.15 155)` | `#3bb974` |
| `--success-foreground` | `oklch(0.53 0.14 155)` | `#008246` |
| `--diff-added` | `oklch(0.4 0.13 163)` | `#005c32` |
| `--diff-removed` | `oklch(0.4 0.17 28)` | `#8d0000` |
| `--border` | `color-mix(in oklch, var(--ink) 14%, var(--canvas))` | `#dfdfdf` |
| `--border-hairline` | `color-mix(in oklch, var(--ink) 14.7%, var(--canvas))` | `#dedede` |
| `--border-seam` | `color-mix(in oklch, var(--ink) 9.5%, var(--canvas))` | `#e9e9e9` |
| `--input` | `color-mix(in oklch, var(--ink) 29.5%, var(--canvas))` | `#bdbdbd` |
| `--ring` | `var(--primary)` | `#262626` |
| `--surface-recessed` | `color-mix(in oklab, var(--ink) 6%, transparent)` | `#333333` à 6.0 % |
| `--surface-recessed-solid` | `color-mix(in oklab, var(--ink) 6%, var(--canvas))` | `#f1f1f1` |
| `--surface-raised` | `color-mix(in oklab, var(--ink) 2.5%, transparent)` | `#333333` à 2.5 % |
| `--surface-raised-solid` | `color-mix(in oklab, var(--ink) 2.5%, var(--canvas))` | `#f9f9f9` |
| `--surface-destructive` | `color-mix( in oklab, var(--destructive) 6%, transparent )` | `#a5000f` à 6.0 % |
| `--surface-destructive-border` | `color-mix( in oklab, var(--destructive) 25%, transparent )` | `#a5000f` à 25.0 % |
| `--surface-attention` | `color-mix(in oklab, var(--attention) 14%, transparent)` | `#dc9e12` à 14.0 % |
| `--surface-selected` | `color-mix(in oklab, var(--primary) 16%, transparent)` | `#262626` à 16.0 % |
| `--surface-selected-border` | `color-mix( in oklab, var(--primary) 35%, transparent )` | `#262626` à 35.0 % |
| `--sidebar` | `color-mix(in oklch, var(--ink) 2.2%, var(--canvas))` | `#fafafa` |
| `--sidebar-accent` | `color-mix(in oklch, var(--ink) 8%, var(--canvas))` | `#ededed` |
| `--sidebar-border` | `color-mix(in oklch, var(--ink) 14%, var(--canvas))` | `#dfdfdf` |

`card` et `popover` sont blancs comme la page : bb marque le relief par la bordure et l'ombre, pas par un fond. Le panneau, lui, a le fond `sidebar`.

### Police

- Texte : `--font-sans`, soit `"Inter Variable", Inter, sans-serif`.
- Code : `--font-mono`, soit `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`.

| Classe | Desktop | Mobile tactile |
| --- | --- | --- |
| `text-2xs` | 10 / 14 px | 11 / 15 px |
| `text-xs` | 12 / 16 px (défaut de Tailwind) | 14 / 20 px |
| `text-sm` | 13 / ≈ 18,6 px | 15 / 22 px |
| `text-base` | 15 / 22 px | 16 / 24 px |

Source : [`theme.css`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/theme.css#L110-L150). Les messages de l'agent sont en `text-sm` avec un interligne de 1,625, soit environ 21 px sur desktop et 24 px sur mobile ([`markdown-preview.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/markdown-preview.tsx#L1869)).

### Rayons, espacement, ombres

- Rayons ([`theme.css`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/ui/theme.css#L94-L97)) : `sm` 4 px, `md` 6 px, `lg` 8 px (`--radius: 0.5rem`), `xl` 12 px.
- Pas d'espacement : `--spacing`, 4 px.
- Ombres : `--shadow-sm` est `0 2px 0 0` et `0 1px 2px -1px`, en `hsl(0 0% 20% / 0.15)`. `--shadow-lift`, celle du composer, est `0 -4px 12px -4px hsl(0 0% 20% / 0.07)`.
- Trait des icônes : `--icon-stroke-width`, 1,75.

### Repères de composants

| Composant | Valeurs | Source |
| --- | --- | --- |
| Bouton | 36 px de haut par défaut, 32 px en `sm`, 40 px en `lg` ; rayon 6 px ; `text-sm` medium. **Le bouton ne grandit pas sur mobile** : à faire soi-même | [`button.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/button.tsx#L8-L36) |
| Champ d'une ligne | 36 px, 40 px en tactile ; bordure `input` | [`input.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/input.tsx#L10-L27), [`coarse-pointer-sizing.ts`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/coarse-pointer-sizing.ts#L54-L55) |
| Champ de plusieurs lignes | 60 px au moins, rayon 6 px, marges 12 × 8 px | [`textarea.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/textarea.tsx#L14) |
| Composer | rayon 12 px, bordure `border`, fond `background`, ombre `lift` | [`PromptBoxInternal.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/plugins/composer/src/PromptBoxInternal.tsx#L3327) |
| Bulle de l'humain | 70 % de large au plus, rayon 12 px, fond `surface-recessed`, marges 16 × 10 px | [`ConversationMessageContent.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/thread/timeline/ConversationMessageContent.tsx#L401-L411) |
| Barre d'onglets du panneau | 48 px de haut | [`app.css`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/app.css#L31) |
| Barre latérale | 320 px par défaut, de 240 à 460 px | [`AppLayout.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/src/components/layout/AppLayout.tsx#L150-L152) |

## Conséquences pour la maquette

**Cadres à dessiner** *(déduits)* :

- desktop, fenêtre de 1440 px : barre latérale de 320 px, zone du thread de 1120 px. Panneau fermé : colonne de 760 px. Panneau ouvert : environ 560 px pour le thread et 560 px pour le panneau, soit 528 px utiles de chaque côté ;
- desktop serré : panneau de 240 px, le minimum. Le contenu doit y tenir ;
- mobile, 390 px : 358 px utiles, dans le thread comme dans l'onglet ;
- dans un formulaire à la place du composer, retirer encore 26 px : environ 332 px utiles sur mobile.

**Faisable, à dessiner librement :**

1. Répondre sans quitter le fil : bannière en `bare` ou en `card`, avec des cartes de choix, un champ de plusieurs lignes et l'envoi au même endroit. C'est l'emplacement stable, présent sur les deux formats, qui laisse le composer disponible. **C'est la piste recommandée pour le parcours de réponse.**
2. Répondre à la place du composer, avec les contraintes de la section dédiée.
3. Répondre dans un onglet : confortable sur desktop, mais sur mobile il couvre le thread. Le garder pour la consultation (décisions, termes, ADR).
4. Un état du grilling toujours visible sous l'en-tête, utile entre deux séries.
5. Des cartes dans le message de l'agent, si la consigne injectée lui fait écrire un bloc prévu. Le texte normal de la série reste affiché : les skills l'imposent, et bb ne sait pas le masquer. Il y aurait donc doublon.

**À ne pas dessiner :**

- la série de l'agent remplacée par des cartes, ou son texte replié ;
- un onglet et le fil visibles ensemble sur mobile ;
- un composer caché, ou restylé dans le seul thread de grilling ;
- une carte de contexte ou un rail sur mobile ;
- un panneau dont le plugin fixe la largeur ;
- un formulaire à la place du composer sans le titre et la mention imposés par bb.

**Points d'attention :**

- La bannière n'a pas de hauteur maximale : une question longue pousserait la conversation hors de l'écran, surtout clavier ouvert, car la page rétrécit alors ([`index.html`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/apps/app/index.html#L7)). La maquette doit prévoir une hauteur limite et un défilement interne. Celle des formulaires de bb, `min(512 px, 50 % de l'écran)`, est un bon repère.
- bb fournit un formulaire de questions prêt à copier, `@bb/question-form` : choix en lignes, réponse libre, onglets entre les questions ([`question-form.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/question-form.tsx#L85-L140), [`question-form.tsx`](https://github.com/get-bb/bb/blob/desktop-v0.52.0/packages/shared-ui/src/components/ui/question-form.tsx#L412-L423)). Son texte est en `text-xs`. Il peut servir de base ou de référence de style.
- D'autres bannières s'empilent au même endroit : fichiers modifiés, tâches, messages en file. Dessiner aussi le cas où la nôtre n'est pas seule.

## Non vérifié

- Aucun emplacement n'a été affiché dans bb : les tailles viennent du code, pas d'une mesure à l'écran.
- L'ouverture d'un formulaire depuis le serveur, hors d'un outil, puis l'envoi de la réponse par `threads.send`.
- Le rendu d'une bannière haute avec le clavier d'un téléphone ouvert.
