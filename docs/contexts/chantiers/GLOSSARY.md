# Chantiers

Les chantiers de tous les projets, de l'idée à la fusion, et le dashboard qui les montre et lance leurs étapes.

## Language

**Chantier** :
Un travail suivi de l'idée à la fusion : son ticket principal, ses sous-tickets, sa pull request et ses threads.
_Avoid_: tâche, carte
_Code_: `workstream`, « Chantiers » dans l'interface

**Change spec** :
Un ticket principal qui décrit un changement entier, à découper en sous-tickets puis à développer.
_Avoid_: spec, spécification
_Code_: `changeSpec`, « Change spec » dans l'interface

**Lot** :
Un ticket principal qui réunit des sous-tickets d'un même thème, à livrer ensemble. À ne pas confondre avec la série de Séances.
_Code_: `batch`, « Lot » dans l'interface

**Carte wayfinder** :
Un ticket principal qui rassemble les questions à trancher avant d'écrire une ou plusieurs change specs.
_Avoid_: carte seule, qui se confond avec ce que montre l'écran
_Code_: `wayfinderMap`, « carte wayfinder » dans l'interface

**Étape** :
Où en est un chantier dans le flux : le travail à faire, lu sur GitHub, et si un thread s'en occupe. Il y en a sept : tri, précision, cadrage, développement, revue, reprise et fusion.
_Avoid_: statut, état
_Code_: `step` ; `triage`, `clarification`, `framing`, `development`, `review`, `rework`, `merge`

**Dashboard** :
La page du plugin qui montre les chantiers de tous les projets et lance leurs étapes.
_Avoid_: kanban, accueil, qui n'en sont que des vues
_Code_: `dashboard`, « Chantiers » dans l'interface

**Backlog** :
Les chantiers ouverts pas encore commencés.
_Avoid_: file
_Code_: `backlog`, « Backlog » dans l'interface

**File** :
Les chantiers d'un projet dont l'humain a lancé le développement ou la reprise, et qui attendent la fin de celui en cours, dans l'ordre où ils partiront.
_Avoid_: queue, backlog
_Code_: `launchQueue`, « En file » dans l'interface

**Échec** :
Une étape dont le thread s'est arrêté sans être allé au bout.
_Avoid_: arrêté, qui se dit aussi d'un thread qui a fini
_Code_: `brokenOff`, « Échec » dans l'interface

**Commande suivante** :
La commande de l'étape du chantier que donne le dernier message d'un thread arrêté.
_Code_: `nextCommand`

**Chantier fini** :
Un chantier dont le ticket principal est fermé ou, s'il n'a pas de ticket, dont la pull request est fermée.
_Avoid_: terminé, qui se dit d'un grilling
_Code_: `finishedWorkstream`, « Finis » dans l'interface

## Borrowed

**Série en cours** (appartient à [Séances](../seances/GLOSSARY.md)) :
Une série qui attend des réponses de l'humain. Chantiers sait seulement si un thread en a une, et combien de questions restent sans réponse.
_Code_: `currentSeries`

**Revue guidée** (appartient à [Séances](../seances/GLOSSARY.md)) :
La séance où l'humain juge une pull request. Chantiers sait seulement si un thread en a une, combien d'éléments restent à juger, et si la review est postée.
_Code_: `guidedReview`
