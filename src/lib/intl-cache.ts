// Shared date and number formatters.
//
// Why: building a formatter (new Intl.DateTimeFormat / NumberFormat, or toLocaleString with options)
// costs ~60 microseconds; using a ready one costs <1. Pages format hundreds of dates and prices, and the
// Cloudflare free plan allows ~10 ms of server time per page (Error 1102), so formatters are built once
// per set of options and reused.
const dates = new Map<string, Intl.DateTimeFormat>();
const numbers = new Map<string, Intl.NumberFormat>();

export function dtf(locale: string | undefined, options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let f = dates.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options);
    if (dates.size > 500) dates.clear();
    dates.set(key, f);
  }
  return f;
}

export function nf(locale: string | undefined, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let f = numbers.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, options);
    if (numbers.size > 200) numbers.clear();
    numbers.set(key, f);
  }
  return f;
}
