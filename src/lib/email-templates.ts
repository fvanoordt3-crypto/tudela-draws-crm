// Ready-made follow-up emails. They open in the rep's own mail app (mailto:),
// so they send from the rep's real address and need no email service.
// {first} {company} {me} are filled in; anything else is left for the rep.

export interface EmailTemplate {
  id: string;
  en: { label: string; subject: string; body: string };
  it: { label: string; subject: string; body: string };
}

export const EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    id: "show",
    en: { label: "Nice to meet you", subject: "Great meeting you, {first}", body: "Hi {first},\n\nThank you for stopping by our booth. It was a pleasure to meet you.\n\nAs promised, I'm happy to send samples of the products you liked and our current price sheet. What's the best address for the samples?\n\nBest regards,\n{me}\nTudela Draws" },
    it: { label: "Un gusto conocerte", subject: "Un gusto conocerte, {first}", body: "Hola {first},\n\ngracias por pasar por nuestro stand. Fue un gusto conocerte.\n\nComo te prometí, te paso el catálogo con los diseños que te gustaron y los precios. ¿A qué dirección te enviamos tu pedido?\n\nSaludos,\n{me}\nTudela Draws" },
  },
  {
    id: "samples",
    en: { label: "Samples follow-up", subject: "How did the samples taste?", body: "Hi {first},\n\nI hope the samples arrived in good shape. What did you and the team think?\n\nIf any of them would work for {company}, I can put together pricing and next steps this week.\n\nBest,\n{me}" },
    it: { label: "Seguimiento de muestras", subject: "¿Qué tal tu pedido?", body: "Hola {first},\n\nespero que tu pedido haya llegado perfecto. ¿Qué te pareció?\n\nSi te gustó, nos ayudaría mucho una foto o una reseña en @tudeladraws.\n\nSaludos,\n{me}" },
  },
  {
    id: "pricelist",
    en: { label: "Price list", subject: "Tudela Draws price list and catalog", body: "Hi {first},\n\nPlease find our current catalog and price list attached.\n\nHappy to walk you through the best sellers for {company} whenever suits you.\n\nBest regards,\n{me}" },
    it: { label: "Lista de precios", subject: "Catálogo y precios Tudela Draws", body: "Hola {first},\n\nte adjunto el catálogo y los precios actualizados.\n\nCuando quieras te muestro los diseños más vendidos que van con {company}.\n\nSaludos,\n{me}" },
  },
  {
    id: "reorder",
    en: { label: "Reorder check-in", subject: "Time to restock?", body: "Hi {first},\n\nIt's been a few weeks since your last order, so I wanted to check how the Tudela Draws products are moving at {company}.\n\nShall I put in a reorder, or is there anything you'd like to change?\n\nThanks,\n{me}" },
    it: { label: "Recompra", subject: "¿Te animas a otro?", body: "Hola {first},\n\nya pasaron unas semanas desde tu última compra y quería saber qué tal te fue con tus productos Tudela Draws.\n\n¿Te separo algo de la nueva colección?\n\nGracias,\n{me}" },
  },
  {
    id: "recap",
    en: { label: "Meeting recap", subject: "Thank you for your time today", body: "Hi {first},\n\nThank you for meeting with me today. To recap:\n\n- \n- \n\nNext step: \n\nBest regards,\n{me}" },
    it: { label: "Resumen de la reunión", subject: "Gracias por tu tiempo hoy", body: "Hola {first},\n\ngracias por la reunión de hoy. Resumen:\n\n- \n- \n\nPróximo paso: \n\nSaludos,\n{me}" },
  },
];

export function fillTemplate(text: string, vars: { first?: string | null; company?: string | null; me?: string | null }): string {
  return text
    .replace(/\{first\}/g, vars.first?.trim() || "there")
    .replace(/\{company\}/g, vars.company?.trim() || "your team")
    .replace(/\{me\}/g, vars.me?.trim() || "");
}

export function mailtoFor(email: string, t: EmailTemplate, lang: "en" | "it", vars: Parameters<typeof fillTemplate>[1]): string {
  const v = lang === "it" ? { ...vars, first: vars.first || "a todos", company: vars.company || "ustedes" } : vars;
  const x = t[lang];
  return `mailto:${email}?subject=${encodeURIComponent(fillTemplate(x.subject, v))}&body=${encodeURIComponent(fillTemplate(x.body, v))}`;
}

// Short texts for SMS / iMessage and WhatsApp. They open in the phone's own app,
// so they send from the rep's own number, free.
export interface TextTemplate {
  id: string;
  en: { label: string; body: string };
  it: { label: string; body: string };
}

export const TEXT_TEMPLATES: TextTemplate[] = [
  { id: "running_late", en: { label: "Running late", body: "Hi {first}, it's {me} from Tudela Draws. I'm running about 15 minutes late, sorry. See you shortly." }, it: { label: "Atrasado", body: "Hola {first}, soy {me} de Tudela Draws. Llego unos 15 minutos tarde, disculpa. Nos vemos en un rato." } },
  { id: "on_my_way", en: { label: "On my way", body: "Hi {first}, it's {me} from Tudela Draws. I'm on my way, see you soon." }, it: { label: "Estoy llegando", body: "Hola {first}, soy {me} de Tudela Draws. Estoy llegando, nos vemos pronto." } },
  { id: "samples", en: { label: "Samples check", body: "Hi {first}, it's {me} from Tudela Draws. Did the samples arrive OK? Would love to hear what you think." }, it: { label: "Muestras", body: "Hola {first}, soy {me} de Tudela Draws. ¿Te llegó bien tu pedido? Cuéntame qué te pareció." } },
  { id: "call_me", en: { label: "Quick call?", body: "Hi {first}, it's {me} from Tudela Draws. Do you have 5 minutes for a quick call today or tomorrow?" }, it: { label: "¿Llamada rápida?", body: "Hola {first}, soy {me} de Tudela Draws. ¿Tienes 5 minutos para una llamada hoy o mañana?" } },
  { id: "reorder", en: { label: "Reorder", body: "Hi {first}, it's {me} from Tudela Draws. Checking in: do you need a reorder for {company} this week?" }, it: { label: "Recompra", body: "Hola {first}, soy {me} de Tudela Draws. ¿Te animas a un nuevo diseño esta semana? Tenemos colección nueva." } },
  { id: "thanks", en: { label: "Thank you", body: "Hi {first}, thanks again for your time today. Talk soon. {me}, Tudela Draws" }, it: { label: "Gracias", body: "Hola {first}, gracias de nuevo por tu tiempo hoy. Hablamos pronto. {me}, Tudela Draws" } },
];

/** Text with the placeholders filled; a missing first name drops cleanly ("Hi, it's…"). */
export function textBody(t: TextTemplate, lang: "en" | "it", vars: Parameters<typeof fillTemplate>[1]): string {
  const first = vars.first?.trim() ?? "";
  const body = t[lang].body.replace(/\{first\}/g, first).replace(/^(Hi|Ciao) ,/, "$1,");
  return fillTemplate(body, lang === "it" ? { ...vars, company: vars.company || "ustedes" } : vars);
}

/** sms: link with a prefilled message ("?&body=" works on both iPhone and Android). */
export const smsFor = (phone: string, body: string) => `sms:${phone.replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(body)}`;

/** WhatsApp click-to-chat link with a prefilled message. */
export const whatsappFor = (phone: string, body?: string) => `https://wa.me/${phone.replace(/\D/g, "")}${body ? `?text=${encodeURIComponent(body)}` : ""}`;
