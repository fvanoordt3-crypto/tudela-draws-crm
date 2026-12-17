// Ready-made campaign emails, grouped so a rep can find one in seconds. Fields: see merge.ts.
export interface CampaignTemplate { id: string; category: string; en: { name: string; subject: string; body: string }; it: { name: string; subject: string; body: string } }

export const TEMPLATE_CATEGORIES: { value: string; en: string; it: string }[] = [
  { value: "intro", en: "Introduction", it: "Presentación" },
  { value: "show", en: "After a show", it: "Después de la feria" },
  { value: "samples", en: "Samples", it: "Muestras" },
  { value: "product", en: "New products & prices", it: "Novedades y precios" },
  { value: "seasonal", en: "Seasonal & holidays", it: "Temporadas y fiestas" },
  { value: "reorder", en: "Reorders & win-back", it: "Recompras y reactivación" },
  { value: "general", en: "My templates", it: "Mis plantillas" },
];

export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = [
  {
    id: "intro", category: "intro",
    en: { name: "Introduce Tudela Draws", subject: "Italian charcuterie for {company}", body: "Hi {first|there},\n\nI'm {me} from Tudela Draws, an Italian maker of cured meats. We work with distributors and retailers across the US, and I thought our range could be a good fit for {company}.\n\nIf it's useful, I can send samples and our price sheet. Would that be helpful?\n\nBest regards,\n{me}\nTudela Draws" },
    it: { name: "Presentar Tudela Draws", subject: "Arte surf original para {company}", body: "Hola {first|a todos},\n\nsoy {me} de Tudela Draws, marca de surf art de Lima. Creamos arte original para polos, toallas, gorras y colecciones cápsula, y hemos colaborado con marcas como Billabong.\n\nCreo que podríamos hacer algo especial con {company}. ¿Te mando nuestro brochure y algunas ideas?\n\nSaludos,\n{me}\nTudela Draws" },
  },
  {
    id: "show_thanks", category: "show",
    en: { name: "Thanks for visiting our booth", subject: "Great meeting you at the show, {first|friend}", body: "Hi {first|there},\n\nThank you for stopping by our booth. It was a pleasure to meet you and talk about {company}.\n\nAs promised, I'd be happy to send samples of what you liked and our current price sheet. What is the best address to ship them to?\n\nBest regards,\n{me}\nTudela Draws" },
    it: { name: "Gracias por visitarnos", subject: "Un gusto conocerte en la feria, {first|amigo}", body: "Hola {first|a todos},\n\ngracias por pasar por nuestro stand. Fue un gusto conversar sobre {company}.\n\nComo te prometí, te paso el catálogo y los precios actualizados. ¿A qué dirección te enviamos tu pedido?\n\nSaludos,\n{me}\nTudela Draws" },
  },
  {
    id: "samples_followup", category: "samples",
    en: { name: "How were the samples?", subject: "How did the samples taste, {first|there}?", body: "Hi {first|there},\n\nI hope the samples arrived in good shape. What did you and the team think?\n\nIf any of them would work for {company}, I can put together pricing and next steps this week.\n\nBest,\n{me}" },
    it: { name: "¿Qué tal tu pedido?", subject: "¿Qué tal tu pedido, {first|hola}?", body: "Hola {first|a todos},\n\nespero que tu pedido haya llegado perfecto. ¿Qué te pareció?\n\nSi te gustó, nos ayudaría muchísimo una foto o una reseña en @tudeladraws.\n\nSaludos,\n{me}" },
  },
  {
    id: "new_product", category: "product",
    en: { name: "New product announcement", subject: "New from Tudela Draws: [product name]", body: "Hi {first|there},\n\nWe just added [product name] to our line. [One sentence: what it is and why it sells.]\n\nI can send a sample and pricing for {company}. Just reply to this email and I'll set it up.\n\nBest regards,\n{me}\nTudela Draws" },
    it: { name: "Nuevo diseño", subject: "Nuevo en Tudela Draws: [nombre del diseño]", body: "Hola {first|a todos},\n\nacabamos de lanzar [nombre del diseño]. [Una frase: qué es y en qué productos viene.]\n\nResponde este correo y te separo el tuyo antes de que se agote.\n\nSaludos,\n{me}\nTudela Draws" },
  },
  {
    id: "price_update", category: "product",
    en: { name: "Updated price list", subject: "Tudela Draws price list, effective [date]", body: "Hi {first|there},\n\nOur updated price list is ready, effective [date]. The main changes: [one line].\n\nReply and I'll send it over, or let me know if you'd like to go through it together for {company}.\n\nThanks,\n{me}" },
    it: { name: "Catálogo actualizado", subject: "Catálogo Tudela Draws, válido desde el [fecha]", body: "Hola {first|a todos},\n\nel nuevo catálogo está listo, válido desde el [fecha]. Lo nuevo: [una línea].\n\nResponde y te lo envío, o lo vemos juntos para {company}.\n\nGracias,\n{me}" },
  },
  {
    id: "holiday", category: "seasonal",
    en: { name: "Holiday season", subject: "Holiday boards and gift-ready charcuterie", body: "Hi {first|there},\n\nThe holiday season is the busiest time for charcuterie boards and gifting. If {company} wants to be stocked before the rush, now is the time to plan the order.\n\nI can put together a recommended assortment and delivery dates for {state|your area}. Want me to send it?\n\nBest regards,\n{me}\nTudela Draws" },
    it: { name: "Temporada de regalos", subject: "Regalos con arte surf para estas fiestas", body: "Hola {first|a todos},\n\nse vienen las fiestas y nuestras toallas, polos y gorras son el regalo perfecto. Si quieres asegurar tus diseños favoritos antes de que se agoten, es el momento.\n\n¿Te mando el catálogo con las ofertas de temporada?\n\nSaludos,\n{me}\nTudela Draws" },
  },
  {
    id: "reorder", category: "reorder",
    en: { name: "Time to restock?", subject: "Time to restock, {first|there}?", body: "Hi {first|there},\n\nIt's been a few weeks since your last order, so I wanted to check how the Tudela Draws products are moving at {company}.\n\nShall I put in a reorder, or is there anything you'd like to change?\n\nThanks,\n{me}" },
    it: { name: "¿Te animas a otro?", subject: "¿Te animas a otro diseño, {first|hola}?", body: "Hola {first|a todos},\n\nya pasaron unas semanas desde tu última compra y quería saber qué tal te fue con tus productos Tudela Draws.\n\nTenemos diseños nuevos. ¿Te mando el catálogo?\n\nGracias,\n{me}" },
  },
  {
    id: "winback", category: "reorder",
    en: { name: "We haven't talked in a while", subject: "Checking in, {first|there}", body: "Hi {first|there},\n\nIt's been a while since we last spoke, and I wanted to say hello and see how things are at {company}.\n\nWe have a few new products since then. If it makes sense, I'd love to send samples or catch up for ten minutes.\n\nBest,\n{me}\nTudela Draws" },
    it: { name: "Volvamos a conectar", subject: "¿Cómo va todo, {first|hola}?", body: "Hola {first|a todos},\n\nhace un tiempo que no hablamos y quería saludarte y saber cómo va todo.\n\nDesde entonces tenemos varias novedades. Si te interesa, te mando el nuevo catálogo o conversamos diez minutos.\n\nSaludos,\n{me}\nTudela Draws" },
  },
];

/** One template as a picker shows it (already in the rep's language). */
export interface TemplateChoice { id: string; category: string; name: string; subject: string; body: string }

/**
 * Every template a rep can start from: the ready-made ones plus the team's saved ones ("My templates").
 * The Email tab and the contact page's email both use this list, so they always offer the same choices.
 * B2B only: consumer (e-commerce) templates are left out unless asked for.
 */
export function templateChoices(lang: "en" | "it", mine: { id: string; name: string; subject: string; body: string }[], opts: { consumer?: boolean } = {}): TemplateChoice[] {
  return [
    ...CAMPAIGN_TEMPLATES.filter((t) => opts.consumer || t.category !== "consumer").map((t) => ({ id: t.id, category: t.category, name: t[lang].name, subject: t[lang].subject, body: t[lang].body })),
    ...mine.map((t) => ({ id: t.id, category: "general", name: t.name, subject: t.subject, body: t.body })),
  ];
}
