# Séances

## Boundary

Le contexte Séances met en lumière dans bb les séances du framework : le grilling et la revue guidée. Le plugin les montre et facilite les réponses de l'humain, mais c'est le framework qui les mène.

Le flux reste au framework : les questions, les décisions, l'écriture des glossaires, des spécifications fonctionnelles et des ADR, la lecture de la pull request, la préparation des vérifications manuelles et l'envoi de la review. Le framework fonctionne sans le plugin comme dans Claude Code.

Le contexte [Chantiers](../chantiers/SPEC.md) suit les chantiers et lance leurs étapes.

Le plugin met en lumière une séance dans tout thread bb, quel que soit son provider. Pour elle, il s'appuie sur bb pour les threads, le composer et le panneau, lit le transcript du thread, le fichier d'état et, sur GitHub, la review que l'humain a fait poster, et ne parle à l'agent que par des messages ordinaires du thread.

## Grilling

### Séries

Un message de l'agent est une série quand il se découpe entièrement au format des séries de `grilling` : des questions `❓ **Qn** - **titre** : corps`, chacune suivie de sa recommandation `➡️ …`, séparées par `---`. Le message peut s'ouvrir sur un texte avant la première question et se clore sur un texte après la dernière recommandation. La première série d'un thread y ouvre le grilling, quelle que soit la façon dont il a été lancé.

Une question commence à une ligne `❓ **Qn`. Ce qui suit le numéro jusqu'à la fin de son gras, ou en italique juste après, est une annotation, montrée en tête du corps : `❓ **Qn (à préciser)**`, `❓ **Qn** *(sans réponse)*`. Le titre est le segment en gras qui suit le tiret ; les deux-points après lui sont facultatifs. Le corps va jusqu'à la recommandation. Un texte entre `---` et la question suivante est ignoré. Chaque question garde un titre, un corps et une recommandation non vides, et deux questions restent séparées par `---`.

Les choix d'une question sont la liste qui clôt son corps, juste avant la recommandation : au moins deux éléments, étiquetés dans l'ordre à partir de `A` ou de `1`, chaque étiquette suivie d'un point ou d'une parenthèse, en gras ou non. Une liste qui ne se lit pas ainsi reste du texte du corps, et la question est sans choix.

Le choix recommandé est celui dont l'étiquette ouvre la recommandation ; le reste de la recommandation en est la raison. Quand la recommandation ne s'ouvre sur l'étiquette d'aucun choix, aucun choix n'est recommandé.

Un message de l'agent n'est lu qu'une fois terminé, et il l'est dès qu'une entrée le suit dans le thread : un autre message, un appel d'outil, une délégation à un sous-agent. Ce que fait un sous-agent sous sa délégation n'est pas une entrée du thread. La dernière entrée du thread, quand elle est un message de l'agent, est terminée dès que l'agent a fini de l'écrire et s'est arrêté, même si un sous-agent en arrière-plan travaille encore ; tant que l'agent l'écrit, il n'ouvre pas de série.

Un message de l'agent qui contient le début d'une question au format des séries sans se découper entièrement n'est pas une série : il reste un message ordinaire du fil.

Le plugin demande à l'agent, quand il mène un grilling, de tenir ce format à la lettre, plus strict que ce que le plugin accepte : un en-tête sans annotation, ni dans le gras ni hors du gras, des choix écrits `A. …`, un par ligne, à la fin du corps, une recommandation en un paragraphe, qui s'ouvre sur l'étiquette d'un seul choix quand la question en a, et une numérotation qui se poursuit dans tout le thread, sans jamais réemployer un numéro.

### Réponses

Un message de réponse est un message de l'humain dont une ligne commence par le numéro d'une question qui n'a pas encore de réponse envoyée. Il répond aux questions qu'il numérote ainsi, et à elles seules. Tout autre message de l'humain ne répond à aucune question, même s'il cite un numéro au milieu d'une ligne.

Une question a pour réponse, dans le message de réponse qui la numérote, le texte qui suit son numéro en début de ligne : le reste de cette ligne, ou les lignes suivantes jusqu'au prochain numéro. Le numéro peut s'écrire seul, `Q4`, en gras ou en citation. Un numéro que ne suit aucun texte ne répond pas à sa question.

Une réponse envoyée règle sa question, quel que soit son texte, et ne change plus, même après un nouvel avis.

La série en cours est la dernière série du thread, tant que l'une de ses questions n'a pas de réponse envoyée. Ses réponses peuvent partir en plusieurs messages de réponse.

L'humain répond à la série en cours au-dessus du composer ou, quand le panneau couvre le thread, dans l'onglet Grilling.

L'humain répond à une question par l'un de ses choix, par « Oui », qui accepte la recommandation d'une question sans choix, ou par une réponse libre. Une question n'a qu'une réponse non envoyée : la dernière donnée remplace la précédente, jusqu'à l'envoi.

Dès qu'une question reçoit sa réponse, le plugin présente la question sans réponse qui la suit dans la série. S'il n'y en a plus après elle, il présente la première que l'humain a laissée sans réponse.

La série part en un seul message ordinaire, une ligne par question sans réponse envoyée, dans l'ordre, au format `Qn : <réponse>` : `oui` pour la recommandation d'une question sans choix, l'étiquette pour un choix, le texte ramené sur une ligne pour une réponse libre. Elle ne peut partir qu'une fois que toutes ces questions ont une réponse.

Pendant l'envoi, aucune réponse ne change. Un envoi qui échoue garde les réponses, que l'humain peut changer avant de réessayer.

Les réponses non envoyées, et le texte d'une réponse libre pas encore validée, sont conservés pour le thread jusqu'à l'envoi de la série, rechargement, changement de thread et autre message de l'humain compris. Une question à laquelle l'humain répond par le composer perd sa réponse non envoyée.

Le composer reste disponible pendant toute la série en cours.

### Décisions

Toute question posée porte sur au moins une décision, nouvelle ou existante. Une décision naît « en discussion » avec la première question qui porte sur elle. Son texte est la recommandation de l'agent jusqu'à la première réponse qui permet d'en retenir quelque chose, puis ce que l'on en retient.

Une décision est « réglée » quand elle est tranchée et qu'il ne reste rien à demander à son sujet, sans autre confirmation de l'humain.

Une décision est « abandonnée » quand elle devient sans objet, ou quand l'humain arrête le grilling avant de la trancher ; son texte dit alors pourquoi. Une décision sur laquelle porte une question de la série en cours n'est abandonnée qu'après la réponse à cette question.

Un nouvel avis remet « en discussion » la décision réglée ou abandonnée qu'il vise, quand l'agent pose la question qu'il amène. Elle garde son texte jusqu'à la réponse, puis il est réécrit.

L'agent juge du statut des décisions et de la fin du grilling, qu'il ne signale qu'une fois qu'aucune décision n'est « en discussion ». Le plugin les montre tels que le fichier d'état les donne.

### Ligne du grilling

Dès la première série, la ligne du grilling dit où il en est : pendant une série en cours, combien de ses questions ont une réponse, envoyée ou non ; ensuite, combien de réponses la série a reçues ; à la fin du grilling, qu'il est terminé. Elle mène à la réponse pendant une série en cours, à l'onglet Grilling sinon.

Une nouvelle série n'ouvre rien d'elle-même : l'humain choisit quand il y répond.

Après la fin du grilling, la ligne disparaît au message suivant de l'humain. Une nouvelle série relance le grilling et la fait revenir.

### Onglet Grilling

L'onglet « Grilling » du panneau du thread apparaît avec la première série. Il montre, à jour à chaque message, les questions, les décisions, les termes et les ADR du grilling.

L'onglet est en lecture seule, sauf pour répondre à la série en cours quand le panneau couvre le thread.

Les questions y sont en cours, celles de la série en cours, à venir, avec ce que chacune attend, ou passées, avec leur réponse.

Une réponse passée se comprend seule : quand elle n'est que « oui » ou l'étiquette d'un choix, elle est suivie de la recommandation acceptée ou du texte du choix.

Chaque décision y a son sujet, son texte et son statut ; les décisions abandonnées viennent après les autres. Une décision mène à ses questions et à leurs réponses, dans l'ordre, et une question passée à ses décisions.

Quand le panneau couvre le thread, l'onglet montre aussi le texte que l'agent a écrit avant et après les questions de la série en cours.

Quand le panneau couvre le thread, il se ferme une fois la série envoyée depuis l'onglet.

Chaque terme y a sa définition, son statut, réglé ou en discussion, et ses mots à éviter ; chaque ADR proposée, son résumé.

### Fichier d'état

Le plugin demande à l'agent de tenir, quand il mène un grilling, un fichier d'état dans le stockage du thread : les décisions, chacune avec son sujet, son texte, son statut et les numéros de ses questions, les questions en attente et ce que chacune attend, les termes réglés ou en discussion, les ADR proposées, et la fin du grilling.

Le fichier d'état ne reprend ni les questions posées ni leurs réponses : le transcript seul en fait foi. Seul le plugin le lit : ni le framework ni `/to-spec` n'en dépendent.

## Revue guidée

### Éléments

Un élément est ce que l'agent présente au format de la revue guidée. Présenté en entier, il va de son en-tête `🔎 **E<n>** - **titre**`, ou `🔎 **V<n>** - **titre**` pour une vérification manuelle, à la fin de son verdict proposé `➡️ …`. Un élément trivial tient sur une ligne de liste, du même en-tête à la raison qui suit `➡️ ok :`. Un en-tête cité dans un bloc de code ne présente aucun élément.

Après le titre, l'en-tête donne ce que l'élément a parmi quatre choses, après un deux-points et séparées par ` · ` : la mention `réponse à ton commentaire`, la mention `choix de conception`, ses tickets en liens, puis le fichier et les lignes qu'il vise. Un ticket cité ailleurs dans l'élément n'est pas l'un des siens.

Un élément porte sur un choix de conception quand son en-tête en a la mention. Elle nomme ensuite, après des virgules, les ADR puis les choix validés que le choix applique : `choix de conception, ADR 0001, C3`.

Le premier élément ou la première soumission d'un thread y ouvre la revue guidée, quelle que soit la façon dont elle a été lancée. Les messages de l'agent s'y lisent une fois terminés, comme ceux du grilling.

Un élément ou une soumission que l'agent présente après une soumission postée ouvre une nouvelle revue guidée, qui ne garde rien de la précédente.

Un élément se lit même quand le reste du message ne se lit pas. Une mise en forme à l'intérieur de son titre ne le rend pas illisible.

Un élément dont seul le numéro se lit se montre en texte brut, sous ce numéro. Il est sans verdict proposé, et l'humain le juge comme les autres.

La dernière présentation d'un élément remplace les précédentes. Un élément présenté en entier après son dernier verdict envoyé attend de nouveau un verdict. Un élément trivial présenté en entier n'est plus trivial.

Une note se montre sous la dernière ligne qu'elle commente quand l'extrait donne les numéros de ses lignes, et sous l'extrait sinon.

Un élément montre ses tickets et, une fois ouvert, mène à chacun sur GitHub. Une réponse à un commentaire se montre comme telle.

Un élément qui porte sur un choix de conception montre les ADR et les choix validés que nomme son en-tête, en texte sans lien. Une fois ouvert, il se montre aussi comme choix de conception ; un trivial dont l'en-tête n'en nomme aucun le fait même replié.

Les éléments jugés sur le diff forment cinq paquets, montrés dans cet ordre : les choix de conception présentés en entier, les demandes proposées, les « ok » proposés, les choix de conception couverts et les autres triviaux. Un élément va dans le premier qui lui convient. Un élément sans verdict proposé rejoint les demandes proposées. Les vérifications manuelles forment une liste à part, montrée après les paquets.

### Verdicts

Un élément se juge ouvert, avec tout ce que l'agent en présente. Seuls les « ok » proposés d'un même paquet s'adoptent aussi ensemble, d'un geste qui ne touche à aucun autre paquet et ne change aucun verdict déjà donné.

Sur un élément jugé sur le diff, l'humain adopte le verdict proposé, répond « ok », ou écrit sa propre demande.

Sur une vérification manuelle, l'humain répond « OK », « Échec » avec ce qu'il a vu, ou la reporte, avec une raison facultative. Reporter sans raison une vérification que l'agent propose de reporter adopte sa raison.

Quand l'humain ouvre la revue, elle s'ouvre sur le premier élément qui attend un verdict parmi les choix de conception présentés en entier, puis les demandes proposées, puis les vérifications manuelles.

Les choix de conception présentés en entier et les demandes proposées s'enchaînent comme une seule liste, les vérifications manuelles comme une autre. Dès qu'un élément y reçoit son verdict, le plugin ouvre le suivant sans verdict de la même liste. S'il n'y en a plus après lui, il ouvre le premier laissé sans verdict.

Un élément n'a qu'un verdict non envoyé : le dernier donné remplace le précédent, jusqu'à l'envoi. Il est perdu quand l'humain juge l'élément par le composer, quand il y écrit `E<n> : en suspens`, ou quand l'agent présente de nouveau l'élément avec un autre verdict proposé.

Les verdicts non envoyés, et le texte pas encore validé d'une demande, d'un échec ou d'une raison, sont conservés pour le thread jusqu'à l'envoi, rechargement, changement de thread et autre message de l'humain compris.

Les verdicts partent en un seul message ordinaire, une ligne par élément, dans l'ordre où l'agent les a présentés, au format `E<n> : <verdict>` ou `V<n> : <verdict>` : `oui` pour le verdict proposé, `ok` pour un « ok » que l'agent ne proposait pas, `reportée`, suivi de sa raison ou de `sans raison donnée`, pour un report, et le texte ramené sur une ligne pour une demande ou un échec. Sur une vérification manuelle dont l'agent ne proposait pas la réussite, « OK » s'écrit `ok : la vérification passe`. Une demande dont le texte se lirait autrement, `ok`, `ok : …`, `oui` ou `en suspens`, s'écrit `Demander : « <texte> »`. Un échec dont le texte se lirait autrement, `reportée` compris, s'écrit de même `Échec : « <texte> »`. Ils ne partent qu'une fois que chaque élément qui attend un verdict, hors triviaux, en a un.

L'envoi des verdicts accepte les triviaux présentés, ni rouverts ni en suspens, choix de conception couverts compris. Avant l'envoi, le plugin dit combien il en accepte et combien d'entre eux portent sur un choix de conception. Quand il n'y a que des triviaux à envoyer, chacun a sa ligne, `E<n> : oui`.

Un verdict écrit par l'humain dans le composer compte comme un verdict envoyé quand une ligne commence par le numéro de l'élément, `E<n> : …`, ou par `Je reviens sur E<n> : …`. Une soumission montrée par l'agent clôt tous les éléments présentés avant elle, quelle que soit la façon dont l'humain les a jugés.

`en suspens`, écrit de même à la place du verdict, n'en est pas un. L'élément se montre « en suspens », sans le verdict envoyé avant, et n'attend plus de verdict jusqu'à ce que l'agent le présente de nouveau : il ne bloque pas l'envoi des autres verdicts, ceux des vérifications manuelles compris. L'humain peut tout de même le juger avant.

Pendant l'envoi, aucun verdict ne change. Un envoi qui échoue garde les verdicts, que l'humain peut changer avant de réessayer.

### Échanges sur un élément

L'humain demande des détails sur un élément présenté en entier, sans rien écrire. Le message part aussitôt, `Sur E<n>, pas encore un verdict : donne-moi plus de détails.`, avec `V<n>` pour une vérification manuelle, et l'élément attend toujours son verdict.

L'humain signale que l'environnement ne permet pas une vérification manuelle, avec une précision facultative. Le message part aussitôt, `Sur V<n>, pas encore un verdict : l'environnement ne permet pas de la faire.`, suivi de la précision, et la vérification attend toujours son verdict.

La dernière réponse de l'agent à un échange sur un élément, `Sur E<n>, pas encore un verdict : …` ou `Sur V<n>, …`, se montre sous cet élément. Elle est ce que l'agent écrit, hors éléments, avant le message suivant de l'humain. Une réouverture, `Je rouvre E<n>`, n'en montre pas.

Un élément trivial ouvert montre son fichier, ses lignes et la raison de l'agent. L'humain peut le rouvrir tant que les triviaux ne sont pas acceptés : `Je rouvre E<n>` part aussitôt, et les verdicts ne partent plus avant que l'agent l'ait présenté en entier. Rouvrir un trivial en suspens lève la suspension.

### Soumission

La soumission est ce que montre l'agent à partir de la ligne `📤 **Soumission** - **<événement>** : [PR #<n>](<lien>)` : le message de la review, puis une ligne par élément. Une soumission montrée de nouveau remplace la précédente.

Une soumission dont le lien vers la pull request ne se lit pas n'en est pas une : elle reste un message ordinaire du fil.

Le plugin montre la pull request que vise la soumission, le message de la review, et le texte entier de chaque demande, point refusé compris, de chaque échec et de chaque report. Il ne fait que compter les points résolus et les cases cochées.

L'humain choisit l'événement de la review, « Commenter », « Demander des changements » ou « Approuver », à partir de celui que propose l'agent. Une review qui porte une demande ou un échec ne peut pas être approuvée.

L'événement choisi est conservé jusqu'à l'envoi. Il est perdu quand l'agent montre de nouveau la soumission.

L'humain fait poster la review par un seul message ordinaire, `Poste la review : <événement>`. `Poste la review`, écrit dans le composer avec ou sans événement, compte de même. Le plugin ne poste rien lui-même.

Une fois que l'agent a fini de répondre à un message de l'humain qui suit la soumission, le plugin montre si la review est postée, avec son événement et son lien. C'est la première que le compte GitHub de l'humain a postée sur la pull request depuis que l'agent a montré la soumission.

Une review postée garde l'événement et le lien montrés, même si GitHub la révoque ensuite. Une review déjà révoquée quand le plugin la lit se montre postée, avec son lien et sans événement.

Quand GitHub ne se lit pas, le plugin le dit et renvoie au thread.

### Emplacement et ligne de la revue

L'humain juge les éléments et fait poster la soumission au-dessus du composer ou, quand le panneau couvre le thread, dans l'onglet Revue. L'onglet Revue n'existe que dans ce cas, dès que la revue guidée est ouverte.

Dès que la revue guidée est ouverte, la ligne de la revue dit où elle en est : combien d'éléments qui attendent un verdict en ont un, envoyé ou non ; puis l'événement de la review à poster ; puis que la review est postée, et sous quel événement. Elle mène à la revue.

Un nouvel élément ou une soumission n'ouvre rien de lui-même : l'humain choisit quand il y répond.

Une fois la review postée, la ligne de la revue disparaît au message suivant de l'humain. Une nouvelle revue guidée la fait revenir.

Quand le panneau couvre le thread, il se ferme une fois les verdicts envoyés depuis l'onglet Revue. Les autres envois le laissent ouvert.

Le composer reste disponible pendant toute la revue guidée.
