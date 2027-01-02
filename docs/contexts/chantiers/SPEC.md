# Chantiers

## Boundary

Le contexte Chantiers montre dans bb les chantiers de tous les projets, sur une page du plugin, le dashboard. Pour chaque chantier, il dit à quelle étape il en est et qui doit agir, et propose une action pour le faire avancer. Il ne lance une étape que si l'humain le demande. Il archive les threads dont ses chantiers n'ont plus besoin.

Le framework fait le travail de chaque étape. Le dashboard renvoie à [Séances](../seances/SPEC.md) pour répondre à une série ou juger une pull request, et à GitHub pour répondre à un ticket ou fusionner.

Il lit les tickets et les pull requests sur GitHub, avec le compte de l'humain, et l'activité dans les threads de bb. Il n'écrit rien sur GitHub.

## Projets

Un projet de bb est au dashboard si son dépôt est sur GitHub et si le framework y est installé.

## Chantiers

Chaque ticket ouvert d'un projet est un ticket principal et donne un chantier, sauf si le tri l'a écarté ou s'il est le sous-ticket d'un ticket ouvert du même projet. Une change spec est toujours un ticket principal, même si elle est le sous-ticket d'une carte wayfinder.

Une pull request ouverte appartient au chantier des tickets qu'elle ferme. Si ces tickets viennent de plusieurs chantiers, ces chantiers n'en font plus qu'un tant que la pull request est ouverte. Si elle ne ferme aucun ticket ouvert, elle est un chantier à elle seule.

Un chantier est fini quand son ticket principal est fermé ou, s'il n'a pas de ticket, quand sa pull request est fermée. Il quitte alors l'accueil. Si la pull request est fermée mais que le ticket reste ouvert, le chantier revient à l'étape indiquée par le ticket.

Un chantier est commencé dans l'un de ces cas : il a une pull request ouverte ; son ticket principal est une carte wayfinder ou une change spec ; un thread s'occupe de son étape ; un thread l'a déjà cadré, même si ce thread est archivé depuis. Un chantier à trier n'est jamais commencé. Les chantiers qui ne sont pas commencés forment le Backlog.

## Étapes

L'étape d'un chantier se lit sur GitHub. Certaines étapes ont un second nom, utilisé quand un thread s'en occupe :

| Étape | Sans thread | Avec un thread | Situation sur GitHub |
|---|---|---|---|
| Tri | À trier | | le ticket n'est pas trié, ou l'humain vient de donner la réponse qui manquait |
| Précision | À préciser | | il manque une réponse de l'humain sur le ticket |
| Cadrage | À cadrer | En cadrage | le ticket demande l'humain, ou c'est une carte wayfinder, ou une change spec sans sous-ticket |
| Développement | Prêt à développer | En développement | le ticket est prêt pour l'agent |
| Revue | À relire | En revue | la pull request est prête, et ni en reprise ni en fusion |
| Reprise | À reprendre | En reprise | la pull request est en conflit, ou l'humain a demandé des changements dans sa dernière review et l'agent n'a pas encore répondu à tout |
| Fusion | À fusionner | | la pull request est prête, approuvée et sans conflit |

Si le chantier a une pull request ouverte, c'est elle qui donne l'étape, et non le ticket. S'il en a plusieurs, c'est la dernière ouverte. Sans pull request, une carte wayfinder est toujours en cadrage. Une change spec sans sous-ticket l'est aussi, même si elle est prête pour l'agent. Si un ticket correspond à plusieurs étapes, la première du tableau compte.

Une pull request en brouillon est en reprise si l'humain a demandé des changements dans sa dernière review et que l'agent n'a pas encore répondu à tout. Sinon, elle est en développement, même sans thread.

L'humain a répondu à un ticket si le dernier commentaire du ticket est de lui.

L'agent n'a pas répondu à tout s'il reste, sur la pull request, un fil non résolu dont le dernier message est de l'humain, ou un commentaire ou un texte de review de l'humain sans réponse de l'agent.

Une pull request est approuvée si la dernière review où l'humain approuve ou demande des changements est une approbation, et si elle n'a pas été révoquée. Une réponse de l'humain dans un fil n'est pas une review.

Un chantier prêt à développer est bloqué tant que son ticket principal est bloqué sur GitHub par un ticket ouvert. Il reste à la même étape, et le dashboard montre le ticket qui le bloque.

S'il manque une réponse de l'humain sur un sous-ticket, le chantier reste à la même étape et le dashboard le signale. S'il en manque une sur tous les sous-tickets ouverts et qu'il n'y a pas de pull request, le chantier est à préciser.

## Threads d'un chantier

Les commandes d'étape sont les commandes du framework qui font le travail d'une étape. Un thread est rattaché aux tickets et aux pull requests que l'humain cite au début des arguments d'une commande d'étape : `132`, `#132`, `sur #177`, `190 193 170` ou une adresse GitHub. Si la commande ne cite rien au début, seul compte le premier ticket ou la première pull request cité plus loin, sous la forme `#132` ou d'une adresse GitHub. La règle est la même pour tous les threads, lancés depuis le dashboard ou non.

Si aucune commande d'étape du thread ne cite de ticket ni de pull request au début de ses arguments, le thread est aussi rattaché aux tickets et aux pull requests que l'agent y crée. Un tri lancé sans numéro au début concerne tout le projet : il n'est rattaché à aucun chantier.

Un thread enfant appartient aux mêmes chantiers que son parent et n'est pas montré à part. Un thread travaille si lui ou l'un de ses enfants travaille. Un thread sans commande d'étape n'est rattaché à rien.

L'étape d'un thread est celle de la dernière commande d'étape qu'il a reçue. Le cadrage comprend le grilling d'un ticket, l'avancée d'une carte wayfinder, l'écriture d'une change spec et son découpage.

Un thread s'occupe de l'étape d'un chantier s'il lui est rattaché, s'il n'est pas archivé, et si son étape est celle du chantier. S'il ne travaille pas, il faut aussi qu'aucun autre thread du chantier n'ait reçu ensuite une commande d'une autre étape. Tant qu'un thread travaille, le chantier prend l'étape de ce thread, quoi que dise GitHub ; si plusieurs travaillent, celle du dernier qui a reçu une commande. Un thread de tri ne change pas l'étape d'un chantier.

## Qui doit agir

C'est à l'humain d'agir si un thread qui s'occupe de l'étape du chantier attend une réponse de sa part, même si un autre thread travaille. Sinon, c'est à l'agent d'agir si un thread du chantier travaille et n'attend ni réponse de l'humain ni limite d'usage. Sauf si un thread qui s'occupe de son étape, ou qui travaille, attend une réponse de l'humain, le chantier est en attente s'il est en file, s'il est bloqué, ou si l'un de ses threads attend une limite d'usage. Dans tous les autres cas, c'est à l'humain d'agir.

Un thread attend une réponse de l'humain s'il a une série en cours, une revue guidée dont la review n'est pas postée, ou une question que l'agent a posée avec l'outil de bb. D'un thread enfant, seule une question posée avec l'outil de bb compte. Une série en cours ne compte plus une fois le grilling signalé comme fini, ni une revue guidée une fois sa pull request fermée.

Un thread attend une limite d'usage si bb doit le relancer seul quand cette limite sera levée. Il compte comme un thread qui travaille, et le dashboard montre l'heure où bb le relancera.

Un thread que bb peut encore relancer seul ne compte pas comme arrêté.

Le découpage d'une change spec, un développement ou une reprise a échoué si le thread qui s'en occupe s'est arrêté sans rien attendre, alors que le chantier est toujours à la même étape. Toute étape a échoué si bb signale l'échec de ce thread. Une change spec ou un lot dont tous les sous-tickets sont fermés n'a échoué que si bb le signale. Le chantier garde son étape, et le dashboard montre la fin du dernier message de l'agent.

## Aller où l'humain doit agir

Si un thread s'occupe de l'étape, l'action du chantier ouvre ce thread, ou son thread enfant si c'est lui qui a posé une question, sauf si le thread est arrêté et donne la commande suivante. S'il y en a plusieurs, elle ouvre celui qui attend une réponse de l'humain, sinon celui qui travaille, sinon le dernier actif.

L'humain arrive sur la conversation si l'agent y a posé une question avec l'outil de bb, sinon sur la série en cours ou sur la revue guidée dont la review n'est pas postée, sinon sur la conversation.

Pour un chantier à préciser, l'action ouvre le ticket sur GitHub. Pour un chantier à fusionner, elle ouvre la pull request sur GitHub, et le dashboard signale si la CI échoue.

## Lancer une étape

Si aucun thread ne s'occupe de l'étape, l'action du chantier lance un nouveau thread dans le projet, puis l'ouvre. Ce thread ne reçoit qu'un message, qui s'ouvre sur la commande de l'étape :

| Étape | Ce que fait le thread |
|---|---|
| Tri | trie tous les tickets à trier du projet |
| Cadrage | mène un grilling sur le ticket, continue la carte wayfinder, ou découpe la change spec |
| Développement | développe la change spec, le lot ou le ticket |
| Revue | mène la revue guidée de la pull request |
| Reprise | corrige la pull request et répond à la review |

Pour un découpage, un développement ou une reprise, le message demande aussi à l'agent de trancher seul, de ne pas faire approuver son découpage, et de rapporter ses choix sur GitHub.

Un thread arrêté donne la commande suivante si son dernier message contient, au début d'une ligne, une commande de l'étape du chantier qui cite l'un de ses tickets ou de ses pull requests. S'il y en a plusieurs, la première compte. L'action du chantier lance alors cette commande, avec tous ses arguments, dans un nouveau thread, et l'humain peut toujours ouvrir le thread arrêté.

Un projet n'a qu'un tri sans numéro à la fois. Tant qu'il travaille, le dashboard le montre et ne peut pas en lancer un autre.

Le thread lancé utilise Claude Code et travaille dans le dépôt principal du projet. Son nom donne l'étape, puis le numéro et le titre du chantier.

Un projet n'a qu'un développement ou une reprise à la fois. Tant qu'un thread y travaille ou que bb peut encore le relancer, lancer un autre développement ou une autre reprise met le chantier en file. Un thread arrêté ou une pull request en brouillon n'empêche rien.

L'humain peut relancer une étape si le thread qui s'en occupe s'est arrêté sans attendre de réponse de sa part, ou si la pull request est en brouillon et n'a pas de thread. Cela crée un nouveau thread. Le développement d'une pull request sans ticket ne peut pas être relancé.

Un chantier bloqué ne peut pas être lancé. Une change spec ou un lot dont tous les sous-tickets sont fermés non plus : l'action ouvre alors le ticket sur GitHub.

Si l'humain appuie deux fois, un seul thread est créé.

Si le chantier a changé d'étape entre-temps, ou si bb refuse le lancement, aucun thread n'est créé et le dashboard dit pourquoi.

## File

Chaque projet a sa file. Les reprises y passent avant les développements et, entre elles comme entre eux, dans l'ordre où l'humain les a lancés.

Quand plus aucun développement ni aucune reprise ne travaille sur le projet, et que bb ne peut plus en relancer, le premier chantier de la file part, même si le dashboard n'est pas affiché. Un chantier bloqué garde son rang et laisse passer les suivants.

Le dashboard montre le rang de chaque chantier en file, et l'humain peut l'en retirer. Un chantier sort aussi de la file s'il est fini, s'il change d'étape, ou si un thread s'occupe déjà de son étape et travaille.

Si le projet ne se lit pas sur GitHub ou si bb refuse le lancement, le chantier garde son rang et le dashboard dit pourquoi il ne part pas.

Un redémarrage de bb vide les files.

## Archiver les threads

Quand le dashboard lance une étape d'un chantier, il archive les autres threads de ce chantier. Une mise en file n'archive rien avant le départ.

Quand un chantier est fini, le dashboard archive tous ses threads, que l'humain ait lu leur dernier message ou non.

Restent ouverts un thread qui travaille, un thread que bb peut encore relancer, un thread qui attend une réponse de l'humain, un thread épinglé, un thread que l'humain a désarchivé, un thread rattaché aussi à un autre chantier qui n'est pas fini, et un thread dont le worktree créé par bb, ou celui d'un de ses enfants, a des modifications non commitées ou est en HEAD détachée.

Le dashboard ne supprime aucun thread et n'archive jamais un thread sans chantier.

## Dashboard

Le dashboard réunit les chantiers de tous les projets. Chaque vue et chaque chantier ont une adresse, que l'humain peut garder ou partager.

### Accueil

Sur téléphone, l'accueil ne montre que les chantiers commencés où c'est à l'humain d'agir, du plus proche au plus loin de la fusion. Les autres chantiers commencés sont dans une vue à part.

Un thread qui a reçu une commande d'étape mais n'a pas de chantier commencé se montre avec les chantiers de son étape, tant qu'il travaille ou attend une réponse de l'humain. Son action ouvre le thread.

Sur bureau, l'accueil montre tous les chantiers commencés, rangés par étape. Les reprises y sont rangées avec les revues, et les chantiers à préciser et les threads de tri avec les cadrages.

À une même étape, les chantiers où c'est à l'humain d'agir passent en premier, puis ceux de l'agent, puis ceux en attente. À égalité, celui qui n'a pas bougé depuis le plus longtemps passe devant.

### Backlog

Le Backlog range ses chantiers par étape, du ticket le plus ancien au plus récent.

L'humain peut filtrer le Backlog par projet. Le filtre ne change pas l'accueil, et reste en place quand l'humain ouvre un chantier puis revient.

### Page d'un chantier

La page d'un chantier montre son étape, son action, le dernier message de l'agent, ses tickets, ses threads, même archivés, et ses liens vers GitHub. Les tickets où il manque une réponse de l'humain passent en premier. Le dernier message est celui du thread arrêté le plus récemment, même archivé.

### Chantiers finis

Un chantier fini qui a eu au moins un thread reste 15 jours dans une vue à part, du dernier fini au plus ancien. Sa page reste lisible, sans action à lancer.

### Fraîcheur

Quand le dashboard est affiché, un changement sur GitHub y apparaît en une minute au plus, et un changement dans un thread aussitôt.

Si le dashboard n'arrive pas à lire un projet sur GitHub, il le dit, donne la raison et continue de montrer les autres projets. Pour ce projet, il garde ce qu'il a lu en dernier, avec l'heure, et ne peut rien lancer.
