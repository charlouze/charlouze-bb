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
_Code_: `plugin`, « Charlouze » dans l'interface

**Grilling** :
Une session où l'agent pose des séries de questions jusqu'à épuiser l'arbre de décisions.
_Avoid_: interview
_Code_: `grilling`, « Grilling » dans l'interface

**Série** :
Les questions que l'agent pose en un message, et auxquelles l'humain répond en un ou plusieurs messages.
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
Ce que l'humain donne à une question : « Oui », l'un de ses choix ou une réponse libre. Elle règle la question, pas forcément ses décisions.
_Code_: `answer`

**Réponse non envoyée** :
Une réponse donnée à une question de la série en cours, pas encore partie dans un message de réponse.
_Code_: `unsentAnswer`

**Décision** :
Ce que l'on cherche à trancher par une ou plusieurs questions, puis ce que l'on en retient. Elle est « en discussion », « réglée » ou « abandonnée ».
_Avoid_: question
_Code_: `decision`, « Décision » dans l'interface

**Décision en discussion** :
Une décision sur laquelle il reste quelque chose à demander.
_Code_: `discussed`, « en discussion » dans l'interface

**Décision réglée** :
Une décision tranchée, sur laquelle il ne reste rien à demander.
_Avoid_: validé
_Code_: `settled`, « réglée » dans l'interface

**Décision abandonnée** :
Une décision devenue sans objet, ou pas encore tranchée quand l'humain arrête le grilling.
_Code_: `abandoned`, « abandonnée » dans l'interface

**Nouvel avis** :
Un message de l'humain qui remet en cause une décision réglée ou abandonnée, et amène une nouvelle question.
_Avoid_: reprise, retour sur une décision
_Code_: `newOpinion`

**Question en attente** :
Une question que l'agent ne peut pas encore poser, avec ce qu'elle attend.
_Code_: `pending`, « À venir » dans l'interface

**Fichier d'état** :
Ce que l'agent tient pour le plugin, sur une consigne du plugin.
_Code_: `stateFile`

**Série en cours** :
La dernière série d'un grilling, tant que l'une de ses questions n'a pas de réponse envoyée.
_Code_: `currentSeries`, « Série en cours » dans l'interface

**Message de réponse** :
Un message de l'humain qui répond à au moins une question de la série en cours.
_Code_: `answerMessage`

**Ligne du grilling** :
La ligne au-dessus du composer qui dit où en est le grilling.
_Code_: `grillingLine`

**Fin du grilling** :
Le moment où l'agent signale qu'il ne reste aucune décision en discussion.
_Code_: `finished`, « Grilling terminé » dans l'interface
