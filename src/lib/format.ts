type Amount = string | number | null;

export function num(value: Amount, digits = 2) {
  if (value === null) return "—";
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(value as number | `${number}`).replace("-", "−");
}

export function money(value: Amount) {
  if (value === null) return "—";
  return ("₹" + num(value)).replace("₹−", "−₹");
}

export function pct(value: Amount) {
  return value === null ? "—" : num(value) + "%";
}

// Preserve the engine's four decimals when a covenant would appear to
// equal its limit. An actual tie after rounding still uses the engine's verdict.
export function covenantStyle(value: number | null, threshold = value, breachedOperator?: "GTE" | "LTE") {
  if (value === null || threshold === null || num(value) !== num(threshold)) return;
  if (value === threshold && breachedOperator) {
    return { digits: 4, prefix: breachedOperator === "GTE" ? "<" : ">" };
  }
  if (num(value, 4) !== num(value) + "00") return { digits: 4, prefix: "" };
}

export function multiple(value: Amount, style?: ReturnType<typeof covenantStyle>) {
  return value === null ? "—" : (style?.prefix ?? "") + num(value, style?.digits) + "×";
}

export function covenantMultiple(value: number | null, threshold = value, breachedOperator?: "GTE" | "LTE") {
  return multiple(value, covenantStyle(value, threshold, breachedOperator));
}
