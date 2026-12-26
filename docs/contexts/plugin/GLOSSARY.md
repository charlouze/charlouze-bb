# Plugin

Le plugin bb qui met en lumière, dans bb, le flux que mène le framework.

## Language

**Framework** :
charlouze-skills et mattpocock-skills, les plugins Claude Code qui portent le flux.
_Avoid_: skills
_Code_: `framework`

**Plugin** :
Le plugin bb qui met en lumière le flux du framework. À ne pas confondre avec un plugin Claude Code.
_Avoid_: extension
_Code_: `plugin`

**Grilling** :
Une session où l'agent pose des séries de questions jusqu'à épuiser l'arbre de décisions.
_Avoid_: interview
_Code_: `grilling`, « Grilling » dans l'interface

**Série** :
Les questions que l'agent pose en un message, et auxquelles l'humain répond en un message.
_Avoid_: round, lot
_Code_: `series`, « Série » dans l'interface

**Question** :
Ce que l'agent demande à l'humain pour trancher une ou plusieurs décisions, posé dans une série avec sa recommandation, ou en attente de l'être.
_Avoid_: élément, décision
_Code_: `question`, « Question » dans l'interface

**Choix** :
Une réponse que l'agent propose à une question parmi d'autres.
_Avoid_: option
_Code_: `choice`

**Recommandation** :
La réponse que l'agent conseille à une question. Elle peut désigner l'un de ses choix ; sans choix, « Oui » l'accepte.
_Code_: `recommendation`, « Recommandé » dans l'interface

**Réponse** :
Ce que l'humain donne à une question : « Oui », une réponse libre, ou « en suspens », que l'envoi donne aussi à une question restée sans réponse.
_Code_: `answer`

**Réponse non envoyée** :
Une réponse donnée à une question de la série en cours, pas encore partie dans un message de réponse.
_Code_: `unsentAnswer`

**En suspens** :
La réponse qui reporte une question, que l'agent reposera.
_Code_: `deferred`, « en suspens » dans l'interface

**Décision réglée** :
Une question qui a une réponse autre que « en suspens », tant qu'aucune question reposée ne la remplace.
_Avoid_: validé
_Code_: `settled`, « Réglé » dans l'interface

**Question reposée** :
Une question que l'agent pose à nouveau sous le même titre, ou dans la série en cours sous le même numéro, et qui remplace l'ancienne.
_Avoid_: reprise
_Code_: `askedAgain`

**Retour sur une décision** :
Une ligne « Je reviens sur Qn » d'un message de l'humain, qui remplace la réponse d'une décision réglée.
_Avoid_: reprise
_Code_: `revisit`

**Question en attente** :
Une question que l'agent ne peut pas encore poser, avec ce qu'elle attend.
_Code_: `pending`, « En attente » dans l'interface

**Sous-question suggérée** :
Un raccourci, proposé par l'agent, pour discuter d'une question.
_Code_: `suggestedSubQuestion`

**Fichier d'état** :
Ce que l'agent tient pour le plugin, sur une consigne du plugin.
_Code_: `stateFile`

**Série en cours** :
Les dernières séries d'un grilling, qui se suivent sans message de réponse entre elles, tant que l'humain n'y a pas répondu.
_Code_: `currentSeries`, « Série en cours » dans l'interface

**Message de réponse** :
Le message de l'humain qui répond à au moins une question de la série en cours, et la ferme.
_Code_: `answerMessage`

**Discussion** :
Les messages de discussion d'une question et les messages de l'agent qui leur répondent, y compris la série qui la repose.
_Code_: `discussion`, « Discuter » dans l'interface

**Message de discussion** :
Un message de l'humain sur une question, qui n'y répond pas encore.
_Avoid_: sous-conversation
_Code_: `discussionMessage`
