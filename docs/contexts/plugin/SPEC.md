# Plugin

## Boundary

Le plugin met en lumière dans bb le flux que mène le framework : il le montre et facilite les réponses de l'humain, sans mener le flux lui-même. Il couvre le grilling.

Le flux reste au framework : les questions, les décisions, l'écriture des glossaires, des spécifications fonctionnelles et des ADR. Le framework fonctionne sans le plugin comme dans Claude Code.

Le plugin ne sert que dans les threads bb du provider claude-code. Il s'appuie sur bb pour les threads, le composer et le panneau, lit le transcript du thread et le fichier d'état, et ne parle à l'agent que par des messages ordinaires du thread.

## Grilling

### Séries

Un message de l'agent est une série quand il se découpe entièrement au format des séries de `grilling` : des questions `❓ **Qn** - **titre** : corps`, chacune suivie de sa recommandation `➡️ …`, séparées par `---`. Le message peut s'ouvrir sur un texte avant la première question et se clore sur un texte après la dernière recommandation. La première série d'un thread y ouvre le grilling, quelle que soit la façon dont il a été lancé.

Une question commence à une ligne `❓ **Qn`. Ce qui suit le numéro jusqu'à la fin de son gras, ou en italique juste après, est une annotation, montrée en tête du corps : `❓ **Qn (à préciser)**`, `❓ **Qn** *(sans réponse)*`. Le titre est le segment en gras qui suit le tiret ; les deux-points après lui sont facultatifs. Le corps va jusqu'à la recommandation. Un texte entre `---` et la question suivante est ignoré. Chaque question garde un titre, un corps et une recommandation non vides, et deux questions restent séparées par `---`.

Les choix d'une question sont la liste qui clôt son corps, juste avant la recommandation : au moins deux éléments, étiquetés dans l'ordre à partir de `A` ou de `1`, chaque étiquette suivie d'un point ou d'une parenthèse, en gras ou non. Une liste qui ne se lit pas ainsi reste du texte du corps, et la question est sans choix.

Le choix recommandé est celui dont l'étiquette ouvre la recommandation ; le reste de la recommandation en est la raison. Quand la recommandation ne s'ouvre sur l'étiquette d'aucun choix, aucun choix n'est recommandé.

Un message de l'agent n'est lu qu'une fois terminé, et il l'est dès qu'un élément le suit dans le thread : un autre message, un appel d'outil, une délégation à un sous-agent. Ce que fait un sous-agent sous sa délégation n'est pas un élément du thread. Le dernier élément du thread, quand il est un message de l'agent, est terminé dès que l'agent a fini de l'écrire et s'est arrêté, même si un sous-agent en arrière-plan travaille encore ; tant que l'agent l'écrit, il n'ouvre pas de série.

Un message de l'agent qui contient le début d'une question au format des séries sans se découper entièrement s'affiche en texte brut, sans écran de question.

Une question d'une série suivante qui porte le même titre qu'une question d'une série déjà répondue la remplace, que celle-ci soit une décision réglée ou non : une décision réglée ainsi remplacée cesse de l'être. Dans la série en cours, c'est la règle de remplacement des Réponses qui vaut.

Le plugin demande à l'agent de tout thread claude-code, quand il mène un grilling, de tenir ce format à la lettre, plus strict que ce que le plugin accepte : un en-tête sans annotation, ni dans le gras ni hors du gras, une recommandation en un paragraphe, une question reposée sous son titre exact, une série posée avant la réponse de l'humain numérotée à la suite de la série en cours, et, après un message de discussion, une réponse en texte, la question discutée n'étant reposée au format des séries que si la discussion la change.

### Réponses

Le message de réponse de la série en cours est le premier message de l'humain qui suit l'une de ses séries, hors message de discussion, et dont une ligne commence par le numéro de l'une de ses questions. Un autre message de l'humain ne la ferme pas.

Une question a pour réponse, dans le message de réponse de sa série, le texte qui suit son numéro en début de ligne : le reste de cette ligne, ou les lignes suivantes jusqu'au prochain numéro. Le numéro peut s'écrire seul, `Q4`, en gras ou en citation.

Une question est une décision réglée quand elle a une réponse qui n'est pas « en suspens », tant qu'aucune question reposée ne la remplace. Un message de l'humain dont une ligne commence par « Je reviens sur Qn » remplace la réponse de cette décision réglée.

Les séries de l'agent qui se suivent sans message de réponse entre elles forment la série en cours, jusqu'à son message de réponse. Les questions d'une série s'ajoutent à celles des séries précédentes ; une question qui porte le numéro ou le titre d'une question d'une série précédente la remplace, à sa place.

La série en cours se montre dans une bannière d'une ligne au-dessus du composer, qui montre combien de ses questions ont une réponse et permet d'envoyer la série. La bannière ouvre dans l'onglet Grilling l'écran de la première question sans réponse de la série en cours, ou de sa première question quand toutes en ont une.

L'humain répond à une question par l'un de ses choix, par « Oui », qui accepte la recommandation d'une question sans choix, ou par une réponse libre. Une question n'a qu'une réponse non envoyée : la dernière donnée remplace la précédente, jusqu'à l'envoi.

« Envoyer la série » envoie un seul message ordinaire, une ligne par question de la série dans son ordre, au format `Qn : <réponse>`, « Oui » s'écrivant `oui`. Une question sans réponse y part « en suspens ». L'envoi est possible dès qu'une question a une réponse, et le bouton indique combien en ont une.

Les réponses non envoyées sont conservées pour le thread, rechargement, changement de thread, message de l'humain qui n'est pas un message de réponse et arrivée d'une série suivante compris, jusqu'à l'envoi de la série. Une question qui en remplace une garde sa réponse non envoyée quand son titre, son corps et sa recommandation sont ceux de la question remplacée ; sinon, cette réponse est perdue.

Le composer reste disponible pendant toute la série en cours.

### Discussion d'une question

L'écran d'une question a un champ de discussion. Son envoi part comme un message ordinaire du thread, « Sur Qn, pas encore une réponse : » suivi du texte, sans toucher au brouillon du composer, et ce message est un message de discussion.

Les messages de l'agent qui suivent un message de discussion, jusqu'au prochain message de l'humain ou à la prochaine série qui ne repose pas la question discutée, appartiennent à la question discutée. L'écran de la question montre sa discussion, dans l'ordre, chaque fois qu'on y revient.

Une série repose la question discutée quand l'une de ses questions la remplace dans la série en cours. Elle appartient alors à la discussion de cette seule question ; ses autres questions rejoignent la série en cours sans entrer dans aucune discussion.

Dans la discussion, une série qui repose la question discutée montre son texte avant la première question et après la dernière recommandation, et, à la place de ses questions, « Qn reposée » suivi du titre, du corps et de la recommandation de la version qu'elle pose : chacun tel quel s'il n'a pas changé, sinon en entier, en diff avec la version qu'elle remplace, les mots changés surlignés à l'intérieur des lignes. Chaque série qui repose la question garde son propre diff, avec la version qu'elle remplace.

Tant que le dernier message d'une discussion est un message de discussion et que l'agent travaille, la discussion se termine par « L'agent répond… ».

Un message de discussion ne ferme pas la série en cours, même quand sa question n'y figure pas : une série qui le suit la rejoint. Quand sa question n'y figure pas, ni lui ni les messages de l'agent qui le suivent n'appartiennent à une question. La discussion d'une question dure jusqu'au message de réponse, et la question qui la remplace la garde.

L'écran d'une question montre ses sous-questions suggérées, quand le fichier d'état en donne, sauf celles dont le texte est déjà parti dans sa discussion. En choisir une envoie un message de discussion de cette question qui la reprend, sans toucher au brouillon du composer.

### Onglet Grilling

L'onglet « Grilling » du panneau du thread apparaît avec la première série. Il montre, à jour à chaque message, les sections Réglé, Série en cours, En attente, Termes et ADR, et masque une section vide.

L'écran d'une question de la série en cours s'ouvre dans l'onglet, depuis la bannière, depuis la section Série en cours ou depuis l'écran d'une autre question, et ramène aux sections. Il montre son titre, son corps, sa recommandation, sa réponse non envoyée quand elle en a une, et sa discussion, et permet de lui répondre et d'envoyer la série.

L'écran d'une question montre une puce par question de la série en cours, dans son ordre, qui dit si elle a une réponse non envoyée ; la puce de la question de l'écran se distingue des autres. Choisir une puce ouvre l'écran de sa question.

Une réponse donnée sur l'écran d'une question ouvre l'écran de la première question sans réponse qui la suit dans la série en cours ; quand aucune ne la suit, l'écran reste sur la question répondue.

Quand le panneau couvre le thread, l'écran d'une question a un bouton « Retour au thread », qui ferme le panneau.

Tant que l'agent ou l'un de ses sous-agents travaille, ce bouton le signale : il se lit « Retour au thread · l'agent travaille ».

Réglé montre chaque décision réglée et sa réponse. Choisir une décision réglée ouvre sous elle un champ, dont l'envoi part comme le message ordinaire « Je reviens sur Qn : » suivi du texte, sans toucher au brouillon du composer.

Quand le panneau couvre le thread, il se ferme une fois parti le message d'un retour sur une décision, ou le message de réponse envoyé depuis l'écran d'une question.

Une fois la série envoyée depuis l'écran d'une question, l'onglet revient à ses sections.

Série en cours montre chaque question de la série en cours, avec sa réponse non envoyée quand elle en a une. Choisir une question ouvre son écran.

En attente montre chaque question en attente et ce qu'elle attend, Termes chaque terme avec sa définition, réglé ou en discussion, et ADR chaque ADR proposée. Ces trois sections viennent du fichier d'état seul.

### Fichier d'état

Le plugin demande à l'agent de tout thread claude-code de tenir, quand il mène un grilling, un fichier d'état dans le stockage du thread : les questions en attente et ce que chacune attend, les termes réglés ou en discussion, les ADR proposées, et les sous-questions suggérées de chaque question de la série en cours.

Le fichier d'état ne reprend ni les questions posées ni leurs réponses : le transcript seul en fait foi. Seul le plugin le lit : ni le framework ni `/to-spec` n'en dépendent.
