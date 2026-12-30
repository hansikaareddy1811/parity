import DecimalJS from "decimal.js";

// Isolate precision and rounding from other users of decimal.js in the process.
export const Decimal = DecimalJS.clone({ precision: 40, rounding: DecimalJS.ROUND_HALF_UP });
export type Decimal = DecimalJS;
export type Numeric = string | number | Decimal;
export type MoneyDTO = number | string;

export function dec(input: Numeric): Decimal {
  const value = new Decimal(input);
  if (!value.isFinite()) throw new RangeError("Expected a finite financial value");
  return value;
}

export function safeDiv(
  numerator: Numeric,
  denominator: Numeric,
  fallback: Numeric | null = null,
): Decimal | null {
  const divisor = dec(denominator);
  if (divisor.isZero()) return fallback === null ? null : dec(fallback);
  return dec(numerator).div(divisor);
}

/** Only use at the public DTO boundary. Avoid leaking negative zero to renderers. */
export function round(value: Decimal, places: 2 | 4 = 2): number {
  const result = value.toDecimalPlaces(places).toNumber();
  if (!Number.isFinite(result)) throw new RangeError("Value exceeds the DTO number range");
  return result === 0 ? 0 : result;
}

export function rounded(value: Decimal | null, places: 2 | 4 = 4): number | null {
  return value === null ? null : round(value, places);
}

/** Keep ordinary amounts numeric, but preserve cents across JSON when a number cannot round-trip. */
export function moneyAmount(value: Decimal): MoneyDTO {
  const amount = value.toDecimalPlaces(2);
  const numeric = round(amount);
  return amount.eq(numeric) ? numeric : amount.toFixed(2);
}
