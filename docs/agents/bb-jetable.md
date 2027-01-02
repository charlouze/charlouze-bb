# Essayer le plugin dans un bb jetable

L'agent vérifie lui-même tout ce qu'il peut voir à l'écran : l'aspect face à la maquette, les gestes, le mobile, le thème sombre. Il ne laisse à l'humain que ce qui demande un appareil qu'il n'a pas, un vrai téléphone ou un lecteur d'écran par exemple, et dit pourquoi.

Il le fait dans un second bb, avec ses propres données et ses propres ports, jamais dans le bb en service.

## Dérouler un essai

`scripts/bb-jetable/bb-jetable.sh` fait le travail. `BB_JETABLE_DIR` est un dossier neuf, à toi seul ; `BB_JETABLE_PORT` (39886 par défaut) change si le port est pris.

1. `cd plugin && npm ci`, si ce n'est pas fait.
2. Lance le bb en tâche de fond, puis attends « verrou pris » et que le port réponde. Un seul bb jetable tourne à la fois sur la machine, dont la mémoire est juste : groupe tes essais et rends la place vite.

   ```bash
   export BB_JETABLE_DIR=/tmp/grilling-97
   scripts/bb-jetable/bb-jetable.sh serve
   ```

3. Installe le plugin et pose une série. Un modèle peu coûteux recopie `serie.md`, ou le prompt donné en argument. Relance la commande après chaque changement du code : elle reconstruit le plugin et ouvre un nouveau thread.

   ```bash
   scripts/bb-jetable/bb-jetable.sh serie
   ```

4. Ouvre un navigateur sans écran (skill `browser-automation`), passe l'accueil de bb, une seule fois, puis prends les captures : desktop (1440 × 900), mobile (390 × 844), mobile en thème sombre.

   ```bash
   bb browser-automation open --backend local --headless --machine <id de la machine> --json
   scripts/bb-jetable/bb-jetable.sh page <session> accueil
   scripts/bb-jetable/bb-jetable.sh page <session> captures
   ```

5. Compare les captures aux écrans de la maquette que nomme le ticket, puis essaie ses gestes avec tes propres scripts `browser-automation run`.

Toute autre commande est passée au `bb` jetable : `bb-jetable.sh thread show <id>`, `bb-jetable.sh plugin logs charlouze`.

`serie`, `page` et ces commandes refusent d'agir tant que le bb de ton `BB_JETABLE_DIR` n'écoute pas sur ton `BB_JETABLE_PORT` : garde les deux mêmes que pour `serve`.

## À savoir

- `accueil.js` décoche les projets que bb propose d'importer : ne les importe pas.
- La recommandation s'écrit `➡️ A. …`, et une ligne vide sépare deux choix, sinon le fil les affiche à la suite.
- Un faux `gh` mis dans le `PATH` n'est pas pris par le bb jetable : l'agent d'essai lance le vrai. Vise une pull request qui n'existe pas, et interdis-lui toute commande dans son prompt : rien ne doit être posté.
- La fenêtre d'un navigateur ne remplace pas le clavier d'un téléphone : iOS ne la réduit pas comme Android.

## Finir

Ferme la session du navigateur, arrête le bb, puis supprime ton dossier par son chemin complet, jamais par un motif.

```bash
bb browser-automation close <session>
scripts/bb-jetable/bb-jetable.sh stop
rm -rf /tmp/grilling-97
```
