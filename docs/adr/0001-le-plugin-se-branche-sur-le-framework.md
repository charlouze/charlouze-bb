# Le plugin se branche sur le framework par ses instructions et un fichier d'état interne

Le plugin bb met en lumière le flux du framework (charlouze-skills et mattpocock-skills) sans enregistrer d'outil et sans changer le framework. Pour une séance, il lit dans le transcript ce que les skills y écrivent dans un format qu'elles imposent. Une seule information vient d'ailleurs : l'état des reviews postées, que le framework ne donne qu'en texte libre et que le plugin lit sur GitHub, par `gh`, sur la machine du thread. Pour le reste, il injecte une consigne qui fait tenir à l'agent un fichier d'état dans le stockage du thread. L'état des chantiers, lui, se lit sur GitHub, comme le dit l'ADR « GitHub est la base de données des chantiers ». Le dashboard lit aussi la commande suivante dans le dernier message d'un thread arrêté, sans qu'aucun format l'impose : il ne fait que la proposer à l'humain, et s'en passe quand il ne la reconnaît pas. Il parle à l'agent par des messages ordinaires. Le framework reste ainsi utilisable tel quel dans Claude Code natif, et ne porte aucun besoin propre à bb.

## Considered Options

- Des outils du plugin que les skills appelleraient : ils imposent de changer le framework, et le fichier d'état comme les messages ordinaires les rendent inutiles.
- L'observation passive du journal du thread seule : fragile, et elle ne donne ni l'attente, ni les termes, ni la présentation riche que le texte ne contient pas.
- Un fichier d'état porté par le framework : le framework resterait chargé d'un besoin propre à bb.
- Une ligne au format fixe du framework pour chaque review postée : elle redirait en texte ce que GitHub sait, sans prouver que la review y est.
