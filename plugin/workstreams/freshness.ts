// Les deux délais qui font la fraîcheur du dashboard. Sans dépendance : le serveur et l'app l'importent.
// Un changement attend au pire leur somme, plus les lectures qui se suivent jusqu'à lui : celle qui l'a manqué de peu, avec l'archivage qui
// la termine, celle qui le trouve, et une troisième pour un remote ajouté ou un sous-ticket fermé. Le tout doit tenir dans la minute que
// promet la spec : leur somme laisse 15 secondes à ces lectures, qui durent chacune environ une seconde.

/** La période à laquelle l'app redemande une vue affichée. */
export const ASK_PERIOD_MS = 15_000;
/** Une lecture plus récente sert à tous les écrans : plusieurs ne lisent pas GitHub plus souvent que ce délai. */
export const FRESH_MS = 30_000;
