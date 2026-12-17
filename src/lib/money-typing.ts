/** A money box's text while typing, with thousands separators: "10000" -> "10,000", "1234.5" -> "1,234.5". */
export function moneyTyping(raw: string): string {
  const clean = raw.replace(/[^\d.]/g, "");
  const [whole, ...rest] = clean.split(".");
  const dec = rest.length ? "." + rest.join("").slice(0, 2) : "";
  const w = whole.replace(/^0+(?=\d)/, "");
  return (w ? w.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : dec ? "0" : "") + dec;
}
