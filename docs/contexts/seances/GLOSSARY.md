# Séances

Le grilling et la revue guidée du framework, tels que le plugin les met en lumière dans bb.

## Language

**Framework** :
charlouze-skills et mattpocock-skills, les plugins Claude Code qui portent le flux.
_Avoid_: skills
_Code_: `framework`

**Plugin** :
Le plugin bb qui met en lumière le flux du framework. À ne pas confondre avec un plugin Claude Code.
_Avoid_: extension
_Code_: `plugin`, « Charlouze » dans l'interface

**Séance** :
Un grilling ou une revue guidée, que l'humain et l'agent mènent dans un thread.
_Avoid_: session
_Code_: `sitting`

**Grilling** :
Une séance où l'agent pose des séries de questions jusqu'à épuiser l'arbre de décisions.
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

**Revue guidée** :
La séance où l'humain juge avec l'agent les éléments d'une pull request, puis fait poster sa review.
_Avoid_: walkthrough, débrief
_Code_: `guidedReview`, « Revue » dans l'interface

**Élément** :
Ce que la revue guidée soumet au verdict de l'humain : un point d'attention, une réponse à un commentaire ou une vérification manuelle.
_Avoid_: item, question
_Code_: `reviewItem`

**Ticket** :
L'issue GitHub à laquelle un élément se rattache ; un élément en a zéro, un ou plusieurs.
_Avoid_: issue
_Code_: `ticket`

**Réponse à un commentaire** :
L'élément où l'agent répond à un commentaire que l'humain a laissé dans une review précédente. À ne pas confondre avec la réponse, que l'humain donne à une question, ni avec la réponse de l'agent, qui suit un échange.
_Avoid_: fil
_Code_: `commentReply`, « réponse à ton commentaire » dans l'interface

**Élément trivial** :
Un élément que l'agent propose d'accepter parce qu'il n'y reste rien à trancher, présenté en une ligne.
_Avoid_: élément mineur
_Code_: `trivialItem`, « Triviaux » dans l'interface

**Choix de conception** :
Un choix de structure dont un autre module dépend, et auquel il existait une autre solution crédible. À ne pas confondre avec un choix, que l'agent propose à une question.
_Avoid_: décision technique, choix seul
_Code_: `designChoice`, « choix de conception » dans l'interface

**Choix validé** :
Un choix de conception que l'humain a accepté avant le développement, et que le framework numérote `C<n>`.
_Avoid_: choix approuvé, décision validée
_Code_: `validatedChoice`, « C<n> » dans l'interface

**Choix de conception couvert** :
Un élément trivial qui porte sur un choix de conception et dont l'en-tête nomme au moins une ADR ou un choix validé.
_Avoid_: choix couvert
_Code_: `coveredDesignChoice`, « Choix de conception couverts » dans l'interface

**Vérification manuelle** :
L'élément que l'humain juge en essayant le produit lancé, et non en lisant le code.
_Avoid_: test, recette
_Code_: `manualCheck`

**En suspens** :
Un élément que l'humain remet à plus tard sans le juger.
_Avoid_: reporté
_Code_: `onHold`, « en suspens » dans l'interface

**Verdict** :
Ce que l'humain statue sur un élément : l'accepter, ou ce qu'il faut changer ; une vérification manuelle peut aussi être reportée.
_Avoid_: avis, décision, réponse
_Code_: `verdict`, « verdict » dans l'interface

**Demande** :
Un verdict qui demande un changement. Un point refusé en est une.
_Code_: `changeRequest`, « Demande » dans l'interface

**Verdict proposé** :
Le verdict que l'agent propose pour un élément, et que l'humain adopte d'un « oui ».
_Avoid_: recommandation
_Code_: `proposedVerdict`

**Verdict non envoyé** :
Un verdict donné à un élément, pas encore parti dans un message.
_Code_: `unsentVerdict`

**Échange** :
Un message de l'humain sur un élément, qui part aussitôt et ne le juge pas : par exemple demander des détails, signaler un environnement bloqué ou rouvrir un trivial.
_Avoid_: question
_Code_: `exchange`

**Réponse de l'agent** :
Ce que l'agent écrit après un échange autre qu'une réouverture, montré sous l'élément. À ne pas confondre avec la réponse, que l'humain donne à une question.
_Code_: `agentReply`, « Réponse de l'agent » dans l'interface

**Review** :
Ce que GitHub reçoit de l'humain pour la pull request : un message, des commentaires et un événement. À ne pas confondre avec la revue guidée.
_Avoid_: revue
_Code_: `review`, `postedReview` pour ce qui en est gardé une fois postée, « review » dans l'interface

**Événement** :
Ce qu'une review déclare : commenter, demander des changements ou approuver.
_Code_: `reviewEvent`, « Commenter », « Demander des changements » et « Approuver » dans l'interface

**Soumission** :
La review telle qu'elle est montrée à l'humain avant qu'il ne la fasse poster.
_Avoid_: envoi
_Code_: `submission`, « Soumission » dans l'interface

**Ligne de la revue** :
La ligne au-dessus du composer qui dit où en est la revue guidée.
_Code_: `reviewLine`
