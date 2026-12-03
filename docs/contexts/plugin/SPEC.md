# Plugin

## Boundary

Le plugin met en lumière dans bb le flux que mène le framework : il le montre et facilite les réponses de l'humain, sans mener le flux lui-même. Il couvre le grilling.

Le flux reste au framework : les questions, les décisions, l'écriture des glossaires, des spécifications fonctionnelles et des ADR. Le framework fonctionne sans le plugin comme dans Claude Code.

## Grilling

### Séries

Un message de l'agent est une série quand il se découpe entièrement au format des séries de `grilling` : des questions `❓ **Qn** - **titre** : corps`, chacune suivie de sa recommandation `➡️ …`, séparées par `---`. Le message peut s'ouvrir sur un texte avant la première question et se clore sur un texte après la dernière recommandation. La première série d'un thread y ouvre le grilling, quelle que soit la façon dont il a été lancé.

Une question commence à une ligne `❓ **Qn`. Ce qui suit le numéro jusqu'à la fin de son gras, ou en italique juste après, est une annotation, montrée en tête du corps : `❓ **Qn (à préciser)**`, `❓ **Qn** *(sans réponse)*`. Le titre est le segment en gras qui suit le tiret ; les deux-points après lui sont facultatifs. Le corps va jusqu'à la recommandation. Un texte entre `---` et la question suivante est ignoré. Chaque question garde un titre, un corps et une recommandation non vides, et deux questions restent séparées par `---`.

Un message de l'agent n'est lu qu'une fois terminé : tant que l'agent travaille et qu'aucun autre message ne le suit, il n'ouvre pas de série.

Un message de l'agent qui contient le début d'une question au format des séries sans se découper entièrement s'affiche en texte brut, sans écran de question.

Une question d'une série suivante qui porte le même titre qu'une question sans décision réglée la remplace.

### Réponses

Une question a pour réponse, dans le premier message de l'humain qui suit sa série, hors message de discussion, le texte qui suit son numéro en début de ligne : le reste de cette ligne, ou les lignes suivantes jusqu'au prochain numéro. Le numéro peut s'écrire seul, `Q4`, en gras ou en citation.

Une question est une décision réglée quand elle a une réponse qui n'est pas « en suspens ». Un message de l'humain dont une ligne commence par « Je reviens sur Qn » remplace la réponse de cette décision réglée.

Tant que la dernière série du thread n'a pas de message de réponse, elle est la série en cours. Elle se montre dans le thread, au-dessus du composer, une question à la fois : une puce par question, répondue ou non, mène à l'écran de la question, qui montre son titre, son corps et sa recommandation.

L'humain répond à une question de la série en cours par « Oui », qui accepte sa recommandation, ou par une réponse libre, et peut changer cette réponse jusqu'à l'envoi.

« Envoyer la série » envoie un seul message ordinaire, une ligne par question de la série dans son ordre, au format `Qn : <réponse>`, « Oui » s'écrivant `oui`. Une question sans réponse y part « en suspens ». L'envoi est possible dès qu'une question a une réponse, et le bouton indique combien en ont une.

Les réponses données et pas encore envoyées sont conservées pour le thread, rechargement et changement de thread compris, jusqu'à l'envoi de la série.

Le composer reste disponible pendant toute la série en cours.

### Discussion d'une question

Depuis l'écran d'une question, l'humain ouvre sa discussion : le composer est pré-rempli de « Sur Qn, pas encore une réponse : », et le message envoyé ainsi est un message de discussion.

Les messages de l'agent qui suivent un message de discussion, jusqu'au prochain message de l'humain, appartiennent à la question discutée. L'écran de la question montre sa discussion, dans l'ordre, chaque fois qu'on y revient.

### Onglet Grilling

L'onglet « Grilling » du panneau du thread apparaît avec la première série. Il montre, à jour à chaque message, les sections Réglé, Série en cours, En attente, Termes et ADR, et masque une section vide.

Réglé montre chaque décision réglée et sa réponse. Choisir une décision réglée pré-remplit le composer de « Je reviens sur Qn : », sans l'envoyer.

Série en cours montre les questions de la série en cours qui ont une réponse pas encore envoyée, avec cette réponse.
