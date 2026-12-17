import type { PickOption } from "@/lib/picklists";

/**
 * Services pipeline (murals, brand collabs, art licensing, commissions).
 * To rename a stage, change "it" (Spanish) here. To add one, also add its value
 * to the check constraint in supabase/migrations/20270203000000_tudela_services_loyalty.sql.
 */
export const SERVICE_STAGES: (PickOption & { hint: string })[] = [
  { value: "brief", it: "Brief", en: "Brief", hint: "Qué quiere el cliente, medidas, fechas" },
  { value: "proposal", it: "Propuesta", en: "Proposal", hint: "Boceto y precio enviados" },
  { value: "deposit", it: "Adelanto", en: "Deposit", hint: "Aprobado, esperando o recibido el adelanto" },
  { value: "production", it: "Producción", en: "Production", hint: "Bruno pintando / produciendo" },
  { value: "delivered", it: "Entregado", en: "Delivered", hint: "Terminado y cobrado" },
];
export const LOST_STAGE: PickOption = { value: "lost", it: "Perdido", en: "Lost" };

export const SERVICE_KINDS: PickOption[] = [
  { value: "mural", it: "Mural", en: "Mural" },
  { value: "brand_collab", it: "Colaboración con marca", en: "Brand collab" },
  { value: "licensing", it: "Licencia de arte", en: "Art licensing" },
  { value: "custom_art", it: "Arte por encargo", en: "Commission" },
  { value: "corporate_gift", it: "Regalos corporativos", en: "Corporate gifts" },
  { value: "other", it: "Otro", en: "Other" },
];

export const COLLAB_STATUSES: (PickOption & { tone: "green" | "brand" | "amber" | "blue" | "neutral" })[] = [
  { value: "active", it: "En curso", en: "Active", tone: "brand" },
  { value: "talking", it: "Conversando", en: "Talking", tone: "amber" },
  { value: "prospect", it: "Por proponer", en: "To pitch", tone: "blue" },
  { value: "done", it: "Realizada", en: "Done", tone: "green" },
  { value: "paused", it: "En pausa", en: "Paused", tone: "neutral" },
];

export const soles = (n: number | null | undefined) =>
  n == null ? "—" : `S/ ${Number(n).toLocaleString("es-PE", { maximumFractionDigits: 0 })}`;

/** Loyalty rules: change the numbers here. */
export const LOYALTY = {
  /** Days since the last purchase after which a buyer should get a reactivation WhatsApp. */
  reactivateAfterDays: 90,
  /** How many days ahead birthdays are shown. */
  birthdayWindowDays: 14,
  /** Total spent (S/) from which a buyer is a VIP. */
  vipFrom: 300,
};

/** Message templates. {nombre} is replaced by the first name. Edit freely. */
export const WHATSAPP_TEMPLATES = {
  reactivate:
    "¡Hola {nombre}! Soy Bruno de Tudela Draws 🌊 Ya salió la colección Verano 2026-27 con arte nuevo en toallas, polos y gorras. Como ya eres parte de la familia, te guardo un 10% con el código FAMILIA10. ¿Te mando el catálogo?",
  birthday:
    "¡Feliz cumpleaños, {nombre}! 🎉 De parte de Bruno y María Pía de Tudela Draws, te regalamos un 15% en tu próxima compra con el código CUMPLE15, válido todo este mes. ¡Que tengas olas buenas!",
  vip:
    "¡Hola {nombre}! Gracias por ser de nuestros clientes más fieles 🙌 Antes de publicarla, te quería mostrar la nueva colección de Tudela Draws. ¿Te mando las fotos?",
};

export const fillTemplate = (tpl: string, firstName: string) => tpl.replace(/\{nombre\}/g, firstName || "");
export const waLink = (phone: string | null | undefined, text: string) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const full = digits.length === 9 ? `51${digits}` : digits; // 9-digit Peruvian mobile without +51
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
};
