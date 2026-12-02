export interface PricingCalculation {
  profitPerUnit: number | null;
  interestPercent: number | null;
  profitFormatted: string;
  interestFormatted: string;
  isPositive: boolean;
  isZeroOrNegative: boolean;
  isBelowCost: boolean;
}

export function calculatePricing(
  purchasePrice: number,
  sellingPrice: number
): PricingCalculation {
  const cost = Number(purchasePrice);
  const sell = Number(sellingPrice);

  if (!isFinite(cost) || !isFinite(sell) || cost <= 0 || sell <= 0) {
    return {
      profitPerUnit: null,
      interestPercent: null,
      profitFormatted: '—',
      interestFormatted: '—',
      isPositive: false,
      isZeroOrNegative: false,
      isBelowCost: cost > 0 && sell > 0 && sell < cost,
    };
  }

  const profitPerUnit = sell - cost;
  const interestPercent = (profitPerUnit / cost) * 100;

  return {
    profitPerUnit,
    interestPercent,
    profitFormatted: profitPerUnit.toFixed(2),
    interestFormatted: `${interestPercent >= 0 ? '+' : ''}${interestPercent.toFixed(2)}%`,
    isPositive: interestPercent > 0,
    isZeroOrNegative: interestPercent <= 0,
    isBelowCost: sell < cost,
  };
}
