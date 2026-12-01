/** Dinheiro em centavos inteiros ↔ texto em reais. */

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: number): string {
  return BRL.format(cents / 100);
}

/**
 * Converte o que a pessoa digitou em centavos.
 * Aceita "1.234,56", "1234,56", "1234.56", "R$ 50", "50".
 * Retorna null se não for um valor válido e positivo.
 */
export function parseBRL(input: string): number | null {
  let s = input.replace(/[R$\s]/g, '').trim();
  if (!s) return null;
  if (s.includes(',')) {
    // formato brasileiro: ponto é milhar, vírgula é decimal
    s = s.replace(/\./g, '').replace(',', '.');
  } else if ((s.match(/\./g) ?? []).length > 1 || /\.\d{3}$/.test(s)) {
    // "1.234" ou "1.234.567" → pontos são separadores de milhar
    s = s.replace(/\./g, '');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}

/** Valor em centavos para preencher um campo de edição: 1250 → "12,50". */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}
