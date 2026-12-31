# Chantiers

## Boundary

Le contexte Chantiers montre dans bb les chantiers de tous les projets, sur une page du plugin, le dashboard. Pour chaque chantier, il dit à quelle étape il en est et qui doit agir, et propose une action pour le faire avancer. Il ne lance une étape que si l'humain le demande.

Le framework fait le travail de chaque étape. Le dashboard renvoie à [Séances](../seances/SPEC.md) pour répondre à une série ou juger une pull request, et à GitHub pour répondre à un ticket ou fusionner.

Il lit les tickets et les pull requests sur GitHub, avec le compte de l'humain, et l'activité dans les threads de bb. Il n'écrit rien sur GitHub.

## Projets

Un projet de bb est au dashboard si son dépôt est sur GitHub et si le framework y est installé.

## Chantiers

Chaque ticket ouvert d'un projet est un ticket principal et donne un chantier, sauf si le tri l'a écarté ou s'il est le sous-ticket d'un ticket ouvert du même projet. Une change spec est toujours un ticket principal, même si elle est le sous-ticket d'une carte wayfinder.

Une pull request ouverte appartient au chantier des tickets qu'elle ferme. Si ces tickets viennent de plusieurs chantiers, ces chantiers n'en font plus qu'un tant que la pull request est ouverte. Si elle ne ferme aucun ticket ouvert, elle est un chantier à elle seule.

Un chantier quitte le dashboard quand son ticket principal est fermé ou, s'il n'a pas de ticket, quand sa pull request est fermée. Si la pull request est fermée mais que le ticket reste ouvert, le chantier revient à l'étape indiquée par le ticket.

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

## Dashboard

Le dashboard réunit les chantiers de tous les projets. Chaque vue et chaque chantier ont une adresse, que l'humain peut garder ou partager.

### Fraîcheur

Quand le dashboard est affiché, un changement sur GitHub y apparaît en une minute au plus, et un changement dans un thread aussitôt.

Si le dashboard n'arrive pas à lire un projet sur GitHub, il le dit, donne la raison et continue de montrer les autres projets. Pour ce projet, il garde ce qu'il a lu en dernier, avec l'heure, et ne peut rien lancer.
