// Sequences: timed series of emails, calls and tasks for one person, stopping as
// soon as there is a real conversation. Pure rules here; actions/sequences.ts runs them.
import { addDays } from "./dates";
import { whenToIso } from "./when";

export type StepType = "email" | "call" | "task";
export interface SeqStep { type: StepType; day: number; subject: string; body: string }

export const MAX_STEPS = 10;

/** Keep only well-formed steps, days in order, at most MAX_STEPS. */
export function cleanSteps(raw: unknown): SeqStep[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: SeqStep[] = [];
  for (const r of list) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = r as any;
    const type: StepType = x?.type === "call" || x?.type === "task" ? x.type : "email";
    const day = Math.max(0, Math.min(365, Math.round(Number(x?.day) || 0)));
    const subject = String(x?.subject ?? "").trim().slice(0, 200);
    const body = String(x?.body ?? "").trim().slice(0, 8000);
    if (type === "email" && !body) continue;
    out.push({ type, day, subject, body });
  }
  out.sort((a, b) => a.day - b.day);
  return out.slice(0, MAX_STEPS);
}

/** When step `i` is due: that many days after the start, 9:00 in the rep's zone; never in the past. */
export function dueAt(startDay: string, steps: SeqStep[], i: number, tz: string | undefined, now = new Date()): string | null {
  const s = steps[i];
  if (!s) return null;
  const iso = whenToIso(addDays(startDay, s.day), "09:00", tz);
  return iso < now.toISOString() ? now.toISOString() : iso;
}

/** Outcomes that mean "we are talking": the sequence has done its job. */
export const CONVERSATION_OUTCOMES = ["reached", "meeting_set", "order", "not_interested", "callback"];

export interface StopFacts {
  doNotContact: boolean;
  emailStatus: string | null;
  optedOut: boolean;
  /** outcomes logged for this person since the sequence started */
  outcomesSince: (string | null)[];
}

/** Why the sequence should stop for this person now, or null to carry on. */
export function stopReason(f: StopFacts): { status: "replied" | "bounced" | "stopped"; reason: string } | null {
  if (f.outcomesSince.some((o) => o && CONVERSATION_OUTCOMES.includes(o))) return { status: "replied", reason: "conversation logged" };
  if (f.emailStatus === "bounced" || f.emailStatus === "invalid") return { status: "bounced", reason: "email bounced" };
  if (f.optedOut) return { status: "stopped", reason: "unsubscribed" };
  if (f.doNotContact) return { status: "stopped", reason: "do not contact" };
  return null;
}

/** "Re: <first subject>" for follow-up emails without their own subject keeps them in one thread for the buyer. */
export function stepSubject(steps: SeqStep[], i: number): string {
  const s = steps[i];
  if (s.subject) return s.subject;
  const first = steps.find((x) => x.type === "email" && x.subject);
  return first ? `Re: ${first.subject}` : "Follow-up";
}

/** A ready-made 4-step sequence to start from, in English and Italian. */
export const STARTER_STEPS: Record<"en" | "it", SeqStep[]> = {
  en: [
    { type: "email", day: 0, subject: "Italian specialties for {company}", body: "Hi {first},\n\nI'm {me} from Tudela Draws. We bring authentic Italian charcuterie (prosciutto, salami, mortadella and pre-sliced trays) to stores and distributors across the US.\n\nWould a short call next week make sense to see if a few items fit {company}?\n\nBest,\n{me}" },
    { type: "call", day: 3, subject: "", body: "Call to follow up on the first email" },
    { type: "email", day: 7, subject: "", body: "Hi {first},\n\nJust following up on my note. Happy to send samples of our best sellers if that helps.\n\n{me}" },
    { type: "email", day: 14, subject: "", body: "Hi {first},\n\nI don't want to fill your inbox, so this is my last note for now. If Italian specialties come up for {company}, just reply here.\n\n{me}" },
  ],
  it: [
    { type: "email", day: 0, subject: "Arte surf original para {company}", body: "Hola {first},\n\nsoy {me} de Tudela Draws. Creamos arte surf original de Lima aplicado a polos, toallas, gorras y colecciones cápsula, y hemos trabajado con marcas como Billabong y Mis Olas.\n\n¿Podemos conversar la próxima semana para ver si una colaboración tiene sentido para {company}?\n\nSaludos cordiales,\n{me}" },
    { type: "call", day: 3, subject: "", body: "Llamada de seguimiento al primer correo" },
    { type: "email", day: 7, subject: "", body: "Hola {first},\n\nretomo mi mensaje. Si te sirve, te envío nuestro brochure con colaboraciones anteriores.\n\n{me}" },
    { type: "email", day: 14, subject: "", body: "Hola {first},\n\nno quiero llenar tu bandeja: este es mi último mensaje por ahora. Si en algún momento {company} busca arte original, solo responde aquí.\n\n{me}" },
  ],
};

/**
 * Ready-made sequences the team starts from (joe, 10 Dec 2026). Shared with everyone and editable;
 * "Add starter sequences" on the Sequences page creates the ones missing, by name.
 */
export const STARTER_SEQUENCES: Record<"en" | "it", { name: string; steps: SeqStep[] }[]> = {
  en: [
    { name: "New prospect intro", steps: STARTER_STEPS.en },
    {
      name: "After a trade show",
      steps: [
        { type: "email", day: 0, subject: "Great meeting you at the show, {first}", body: "Hi {first},\n\nThank you for stopping by the Tudela Draws booth. It was a pleasure to meet you.\n\nAs promised, I'm happy to send samples of the products you liked and our current price sheet. What's the best address for the samples?\n\nBest regards,\n{me}\nTudela Draws" },
        { type: "task", day: 2, subject: "", body: "Send the samples and price sheet promised at the show" },
        { type: "call", day: 7, subject: "", body: "Call: did the samples arrive, what did they think?" },
        { type: "email", day: 14, subject: "", body: "Hi {first},\n\nI hope the samples arrived in good shape. If any of them would work for {company}, I can put together pricing and next steps this week.\n\nBest,\n{me}" },
        { type: "email", day: 30, subject: "", body: "Hi {first},\n\nA quick last note from me after the show. Whenever Italian specialties come up for {company}, just reply here and I'll take care of it.\n\n{me}" },
      ],
    },
    {
      name: "Samples follow-up",
      steps: [
        { type: "call", day: 3, subject: "", body: "Call: did the samples arrive in good shape?" },
        { type: "email", day: 7, subject: "How did the samples taste?", body: "Hi {first},\n\nWhat did you and the team think of the samples?\n\nIf any of them would work for {company}, I can send pricing and a first-order proposal this week.\n\nBest,\n{me}" },
        { type: "call", day: 12, subject: "", body: "Call: feedback on samples, ask for the first order" },
        { type: "email", day: 21, subject: "", body: "Hi {first},\n\nJust closing the loop on the samples. Happy to answer any questions or adjust the selection for {company}.\n\n{me}" },
      ],
    },
  ],
  it: [
    { name: "Nuevo prospecto: presentación", steps: STARTER_STEPS.it },
    {
      name: "Después de una feria",
      steps: [
        { type: "email", day: 0, subject: "Un gusto conocerte en la feria, {first}", body: "Hola {first},\n\ngracias por pasar por el stand de Tudela Draws. Fue un gusto conocerte.\n\nComo te prometí, te paso el catálogo con los diseños que te gustaron y los precios. ¿A qué dirección te enviamos tu pedido?\n\nSaludos,\n{me}\nTudela Draws" },
        { type: "task", day: 2, subject: "", body: "Enviar el catálogo y precios prometidos en la feria" },
        { type: "call", day: 7, subject: "", body: "Llamada: ¿le llegó el pedido, qué le pareció?" },
        { type: "email", day: 14, subject: "", body: "Hola {first},\n\nespero que te haya llegado todo bien. Si quieres más diseños para {company}, te preparo precios esta semana.\n\nSaludos,\n{me}" },
        { type: "email", day: 30, subject: "", body: "Hola {first},\n\nun último mensaje después de la feria. Cuando quieras nuevos diseños Tudela Draws, solo responde aquí.\n\n{me}" },
      ],
    },
    {
      name: "Seguimiento de muestras",
      steps: [
        { type: "call", day: 3, subject: "", body: "Llamada: ¿las muestras llegaron bien?" },
        { type: "email", day: 7, subject: "¿Qué tal tu pedido?", body: "Hola {first},\n\n¿qué te parecieron las muestras a ti y al equipo?\n\nSi algo va con {company}, te mando precios y una propuesta de primer pedido esta semana.\n\nSaludos,\n{me}" },
        { type: "call", day: 12, subject: "", body: "Llamada: opinión sobre las muestras, pedir el primer pedido" },
        { type: "email", day: 21, subject: "", body: "Hola {first},\n\ncierro el tema de las muestras. Quedo atento por si tienes preguntas o quieres cambiar la selección para {company}.\n\n{me}" },
      ],
    },
  ],
};
