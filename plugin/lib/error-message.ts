/** Ce que dit une erreur, quoi qu'on ait lancé. */
export const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
