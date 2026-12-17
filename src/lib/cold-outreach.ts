// First emails to people who have never heard from us ("cold" outreach) go out in small groups.
// Mail providers mark a sender as spam when many strangers get the same email at once, and that
// would hurt every rep's mail from tudeladraws.com. Lorenzo's tool uses about 10 at a time.
export const COLD_BATCH = 15;

/** Never contacted and still a prospect: this email would be their first from us. */
export function isCold(c: { status?: string | null; last_contacted_at?: string | null }): boolean {
  return !c.last_contacted_at && (c.status == null || c.status === "prospect");
}

export function coldMessage(cold: number): { en: string; it: string } {
  return {
    en: `${cold} people on this list have never heard from us. First emails to new people go out ${COLD_BATCH} at a time, so tudeladraws.com isn't marked as spam. Narrow the list (for example one state or one tag) to ${COLD_BATCH} new people or fewer, send, and do the next group tomorrow.`,
    it: `${cold} personas de esta lista nunca han sabido de nosotros. Los primeros correos a personas nuevas salen de ${COLD_BATCH} en ${COLD_BATCH}, así tu dominio no termina en spam. Reduce la lista (por ejemplo un departamento o una etiqueta) a ${COLD_BATCH} personas nuevas o menos, envía y haz el siguiente grupo mañana.`,
  };
}
