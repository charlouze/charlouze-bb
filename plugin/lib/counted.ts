/** Un compte et son nom, accordé : `1 verdict`, `2 verdicts`. */
export const counted = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;
