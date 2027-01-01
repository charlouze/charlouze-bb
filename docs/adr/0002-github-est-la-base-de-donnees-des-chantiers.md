# GitHub est la base de données des chantiers

L'état durable d'un chantier est sur GitHub, dans ses labels, ses liens entre tickets, ses pull requests et leurs reviews. Son activité se déduit des threads de bb, par les commandes qu'ils ont reçues. Le plugin ne garde aucun état des chantiers dans un stockage à lui : il reconstruit le dashboard à chaque lecture, et ce qu'il tient en mémoire peut se perdre sans dommage. Le dashboard dit ainsi vrai d'un travail mené sans lui, dans Claude Code ou à la main sur GitHub, et rien ne peut se désaccorder.

Ce choix se paie : une information que ni GitHub ni les threads ne portent ne se montre pas, et GitHub se relit souvent, sur le quota de l'humain.

## Considered Options

- Un stockage du plugin, base ou métadonnées des threads : plus rapide à lire, mais faux dès que le travail avance hors du dashboard, et perdu avec le plugin.
- Des marques posées sur GitHub pour le dashboard, un label d'étape ou un commentaire qui relie un thread : le framework ou l'humain devrait les tenir, et le framework porterait un besoin propre à bb.
