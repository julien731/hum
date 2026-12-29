export const ITEM: string;
export function handCheckout(root: string, cwd: string): string;
export function standing(cwd: string): { head: string; changed: string };
export function answerLine(tag: string): string;
export function wrongInVerdicts(output: string, tag: string): string | undefined;
