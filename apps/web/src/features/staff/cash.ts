/** Digits typed in the cash field, as VND (`"200.000"` → 200000). */
export const cashOf = (text: string): number => Number(text.replace(/\D/g, '')) || 0;
