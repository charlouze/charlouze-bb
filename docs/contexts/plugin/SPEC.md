# Plugin

## Boundary

Le plugin met en lumière dans bb le flux que mène le framework : il le montre et facilite les réponses de l'humain, sans mener le flux lui-même. Il couvre le grilling.

Le flux reste au framework : les questions, les décisions, l'écriture des glossaires, des spécifications fonctionnelles et des ADR. Le framework fonctionne sans le plugin comme dans Claude Code.

## Grilling

### Séries

Un message de l'agent est une série quand il se découpe entièrement au format des séries de `grilling` : des questions `❓ **Qn** - **titre** : corps`, chacune suivie de sa recommandation `➡️ …`, séparées par `---`. Le message peut s'ouvrir sur un texte avant la première question et se clore sur un texte après la dernière recommandation. La première série d'un thread y ouvre le grilling, quelle que soit la façon dont il a été lancé.

Une question commence à une ligne `❓ **Qn`. Ce qui suit le numéro jusqu'à la fin de son gras, ou en italique juste après, est une annotation, montrée en tête du corps : `❓ **Qn (à préciser)**`, `❓ **Qn** *(sans réponse)*`. Le titre est le segment en gras qui suit le tiret ; les deux-points après lui sont facultatifs. Le corps va jusqu'à la recommandation. Un texte entre `---` et la question suivante est ignoré. Chaque question garde un titre, un corps et une recommandation non vides, et deux questions restent séparées par `---`.

Un message de l'agent n'est lu qu'une fois terminé, et il l'est dès qu'un élément le suit dans le thread : un autre message, un appel d'outil, une délégation à un sous-agent. Ce que fait un sous-agent sous sa délégation n'est pas un élément du thread : un sous-agent en arrière-plan ne termine pas le message que l'agent écrit. Seul le message en cours d'écriture, le dernier élément du thread, n'ouvre pas de série tant que l'agent travaille.

Un message de l'agent qui contient le début d'une question au format des séries sans se découper entièrement s'affiche en texte brut, sans écran de question.

### Réponses

Les séries de l'agent qui se suivent sans message de réponse entre elles forment la série en cours, jusqu'à son message de réponse. Les questions d'une série s'ajoutent à celles des séries précédentes ; une question qui porte le numéro ou le titre d'une question d'une série précédente la remplace, à sa place.

La série en cours se montre dans le thread, au-dessus du composer, une question à la fois : une puce par question, répondue ou non, mène à l'écran de la question, qui montre son titre, son corps et sa recommandation.

L'humain répond à une question de la série en cours par « Oui », qui accepte sa recommandation, ou par une réponse libre, et peut changer cette réponse jusqu'à l'envoi.

« Envoyer la série » envoie un seul message ordinaire, une ligne par question de la série dans son ordre, au format `Qn : <réponse>`, « Oui » s'écrivant `oui`. Une question sans réponse y part « en suspens ». L'envoi est possible dès qu'une question a une réponse, et le bouton indique combien en ont une.

Les réponses données et pas encore envoyées sont conservées pour le thread, rechargement, changement de thread et arrivée d'une série suivante compris, jusqu'à l'envoi de la série. Une question remplacée perd la réponse donnée à celle qu'elle remplace.

Le composer reste disponible pendant toute la série en cours.

### Discussion d'une question

Depuis l'écran d'une question, l'humain ouvre sa discussion : le composer est pré-rempli de « Sur Qn, pas encore une réponse : », et le message envoyé ainsi est un message de discussion.

Les messages de l'agent qui suivent un message de discussion, jusqu'au prochain message de l'humain ou à la prochaine série, appartiennent à la question discutée. L'écran de la question montre sa discussion, dans l'ordre, chaque fois qu'on y revient.

Un message de discussion ne ferme pas la série en cours, même quand sa question n'y figure pas : une série qui le suit la rejoint. Quand sa question n'y figure pas, ni lui ni les messages de l'agent qui le suivent n'appartiennent à une question. La discussion d'une question dure jusqu'au message de réponse, et la question qui la remplace la garde.
