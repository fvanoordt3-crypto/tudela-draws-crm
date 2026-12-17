// The "?" help button and the first-login tour: short tips per page, in English and Italian.
// Plain data, no outside service. Keep each tip to one line a rep can read on a phone.

import type { Lang } from "./i18n";

type Two = { en: string; it: string };
type Role = "admin" | "manager" | "rep" | "viewer";

export interface PageHelp {
  /** First path segment the help belongs to ("/" is My day). */
  match: RegExp;
  title: Two;
  tips: Two[];
  /** Extra tips only managers and admins see. */
  managerTips?: Two[];
}

const t = (en: string, it: string): Two => ({ en, it });

export const PAGE_HELP: PageHelp[] = [
  {
    match: /^\/data-health/,
    title: t("Data health", "Calidad de datos"),
    tips: [
      t("Each line is a person with something to fix: a typo in the email or phone, a missing name, company or state, a card scan to check, or a possible duplicate.", "Cada fila es un contacto por corregir: error en el correo o el teléfono, falta nombre, empresa o departamento, tarjeta por revisar o posible duplicado."),
      t("Tap a problem to see only those people. Tap Fix, correct it on their page and Save: it drops off the list.", "Toca un problema para ver solo esos contactos. Toca Corregir, corrige en su página y guarda: desaparece de la lista."),
      t("Duplicates show who they match. Keep the better one and archive the other.", "Los duplicados muestran con quién coinciden. Quédate con el mejor y archiva el otro."),
    ],
  },
  {
    match: /^\/$/,
    title: t("My day", "Mi día"),
    tips: [
      t("Start here every morning: today's calls and follow-ups first, then anything overdue.", "Empieza aquí cada mañana: llamadas y seguimientos de hoy, luego los atrasados."),
      t("Keep in touch lists your accounts due a call: tier A every 30 days, B every 60, C every 90, D every 120 (no tier = 30).", "Por contactar lista las cuentas por llamar: nivel A cada 30 días, B cada 60, C cada 90, D cada 120 (sin nivel = 30)."),
      t("Samples sent? A \"How did the samples go?\" reminder appears 10 days later. Change its date or dismiss it.", "¿Enviaste muestras? A los 10 días aparece el recordatorio \"¿Cómo te fue con las muestras?\". Cambia la fecha o ciérralo."),
      t("Calendar: switch Day, Week, Month or List. Click an empty slot to book a call or visit.", "Calendario: elige Día, Semana, Mes o Lista. Haz clic en un espacio libre para agendar una llamada o visita."),
      t("Open a meeting or visit to see Before you walk in: last 3 touches, open deals, samples and who's who.", "Abre una reunión o visita para ver Antes de entrar: últimos 3 contactos, negocios abiertos, muestras y quién es quién."),
      t("Plan a day builds a visit route; visits are logged on the account when you tick them done.", "Planificar ruta crea una ruta de visitas; las visitas se registran en la cuenta cuando las marcas hechas."),
      t("Booking link: copy it and send it to clients; they pick a free time in your hours and it lands in your calendar and the CRM. Hours in Settings.", "Enlace de reservas: cópialo y envíalo a los clientes; eligen un horario libre y queda en tu calendario y en el CRM. Horarios en Configuración."),
    ],
    managerTips: [t("Use the Team / My day switch at the top to see the whole team's day.", "Usa el selector Equipo / Mi día de arriba para ver el día de todo el equipo.")],
  },
  {
    match: /^\/contacts\/[^/]+/,
    title: t("A contact", "Un contacto"),
    tips: [
      t("Call, Text, WhatsApp and Email log themselves when you tap them. Tap Undo if you didn't reach out.", "Llamar, SMS, WhatsApp y Correo se registran solos cuando los tocas. Toca Cancelar si no hubo contacto."),
      t("After a call, pick how it went in one tap (reached, voicemail, meeting set, order...) and a next step. Or skip.", "Después de una llamada elige cómo fue con un toque (contestó, buzón, reunión agendada, pedido...) y el próximo paso. O sáltalo."),
      t("You can edit any contact, even a colleague's. One Save at the bottom saves the details and the Log box together.", "Puedes editar cualquier contacto, incluso de un colega. Un solo Guardar al final guarda datos y registro juntos."),
      t("Samples sends a sample request with the products picked from the catalog, and sets a 10-day follow-up.", "Muestras envía la solicitud de muestras con los productos del catálogo y fija un seguimiento a 10 días."),
      t("Use the pencil on any activity line to fix the note or outcome.", "Usa el lápiz en cada actividad para corregir nota o resultado."),
    ],
  },
  {
    match: /^\/contacts$/,
    title: t("Contacts", "Contactos"),
    tips: [
      t("Search by name, company, phone or email. Filters start on your own territory; switch to see everyone.", "Busca por nombre, empresa, teléfono o correo. Los filtros empiezan en tu zona; cámbialos para ver todos."),
      t("The red + adds a contact in seconds; Scan a business card fills the form from your phone.", "El + agrega un contacto en segundos; Escanear una tarjeta lee una tarjeta de presentación con el celular."),
      t("Tick people to assign them to an Account Executive or email them together.", "Selecciona personas para asignarlas a un vendedor o escribirles a todas juntas."),
      t("Clear filters puts the list back to the start.", "Limpiar filtros devuelve la lista al inicio."),
    ],
  },
  {
    match: /^\/companies\/[^/]+/,
    title: t("An account", "Una cuenta"),
    tips: [
      t("Set the tier (A, B, C) at the top: it decides how often My day reminds you to get in touch.", "Pon el nivel (A, B, C) arriba: decide cada cuánto Mi día te recuerda contactarlos."),
      t("History shows every call, visit and email with this account and its people.", "El historial muestra cada llamada, visita y correo con esta cuenta y sus personas."),
      t("Add files (spec sheets, price lists, photos) and meeting notes; the mic button lets you dictate.", "Agrega archivos (fichas, listas de precios, fotos) y notas de reunión; el micrófono te deja dictar."),
      t("Log a call or visit right here, even when you don't know the buyer's name.", "Registra aquí una llamada o visita, aunque no sepas el nombre del comprador."),
    ],
  },
  {
    match: /^\/companies$/,
    title: t("Companies", "Empresas"),
    tips: [
      t("Customers, prospects, distributors and brokers, one row per account.", "Clientes empresa, prospectos, tiendas y marcas aliadas, una fila por cuenta."),
      t("Filter by type, state or Account Executive. Unassigned shows accounts nobody covers yet.", "Filtra por tipo, departamento o vendedor. Sin asignar muestra las cuentas que nadie sigue."),
      t("Open an account to set its tier, see its history and add files.", "Abre una cuenta para poner el nivel, ver el historial y agregar archivos."),
    ],
  },
  {
    match: /^\/(map|territories)/,
    title: t("Map & territories", "Mapa y zonas"),
    tips: [
      t("Each Account Executive has a color; shared states are striped.", "Cada vendedor tiene un color; los departamentos compartidos están a rayas."),
      t("Pick an Account Executive to see only their area. The By state table below always covers the whole team.", "Elige un vendedor para ver solo su zona. La tabla Por departamento de abajo cubre siempre a todo el equipo."),
      t("Click a state in the table to list everyone in it.", "Haz clic en un departamento de la tabla para ver a todos los que están ahí."),
    ],
  },
  {
    match: /^\/deals/,
    title: t("Deals", "Negocios"),
    tips: [
      t("Each column is a stage. Drag a deal to move it, and always give it a next step.", "Cada columna es una etapa. Arrastra un negocio para moverlo y ponle siempre un próximo paso."),
      t("Deal type: Private label, Tudela Draws brand or Mixed. Add the broker when one is involved.", "Tipo: Marca Tudela Draws, Colaboración (marca del cliente) o Mixto. Agrega al intermediario cuando lo haya."),
      t("The forecast shows what you expect to close each month. Download the pipeline as a PDF.", "El pronóstico muestra lo que crees que cerrarás cada mes. Descarga el pipeline en PDF."),
    ],
  },
  {
    match: /^\/catalog/,
    title: t("Catalog", "Catálogo"),
    tips: [
      t("Every product with four prices: Distributor FOB and delivered, Retail FOB and delivered.", "Cada producto con sus precios: público, mayorista y tienda."),
      t("Filter by brand line and format. The search forgives typos.", "Filtra por línea y tipo. La búsqueda perdona errores de tipeo."),
      t("Make a price list: tick products, pick one price, download the PDF or put it straight in an email.", "Crea una lista de precios: selecciona los productos, elige un precio, descarga el PDF o ponlo directo en un correo."),
    ],
  },
  {
    match: /^\/shows/,
    title: t("Shows", "Ferias"),
    tips: [
      t("Open a show to capture leads on the spot: scan a badge QR, photograph a card or a show-book page.", "Abre una feria para registrar leads en el momento: escanea el QR del gafete, fotografía una tarjeta o una página del cuaderno."),
      t("Nothing is guessed: check each lead before it goes into the CRM.", "Nada se adivina: revisa cada lead antes de que entre al CRM."),
      t("After the show, add all the new people to the CRM in one go and email them, targeted by show and year.", "Después de la feria, agrega a todas las personas nuevas al CRM de una vez y escríbeles, filtrando por feria y año."),
    ],
  },
  {
    match: /^\/campaigns/,
    title: t("Email", "Correo"),
    tips: [
      t("Emails go out from your own Gmail or Outlook once linked in Settings.", "Los correos salen desde tu Gmail u Outlook después de conectarlo en Configuración."),
      t("Pick recipients by list, show or tick; attach files or a price list from the catalog.", "Elige los destinatarios por lista, feria o selección; adjunta archivos o una lista de precios del catálogo."),
      t("Every email sent is logged on the contact.", "Cada correo enviado se registra en el contacto."),
    ],
  },
  {
    match: /^\/import/,
    title: t("Import", "Importar"),
    tips: [
      t("Upload an Excel or CSV, check the column matching and the preview, then confirm.", "Sube un Excel o CSV, revisa el emparejamiento de columnas y la vista previa, luego confirma."),
      t("Duplicates are found for you. You can undo an import for a week.", "Los duplicados se encuentran por ti. Puedes deshacer una importación dentro de una semana."),
    ],
  },
  {
    match: /^\/insights/,
    title: t("Dashboard", "Dashboard"),
    tips: [
      t("Pick the week, month or year at the top. Filter by Account Executive or deal type.", "Elige semana, mes o año arriba. Filtra por vendedor o tipo de negocio."),
      t("Every block has a Download button for Excel or PDF.", "Cada recuadro tiene el botón Descargar para Excel o PDF."),
    ],
  },
  {
    match: /^\/team/,
    title: t("Team", "Equipo"),
    tips: [
      t("Add to team creates a personal join link for a new Account Executive.", "Agregar al equipo crea un enlace personal para un nuevo vendedor."),
      t("IT help: the address where “? → Contact IT” questions go.", "Soporte técnico: la dirección donde llegan las preguntas “? → Contactar a soporte”."),
      t("To lock someone out, untick Active; their records stay and can be handed over.", "Para bloquear a alguien quita Activo; sus datos se quedan y se pueden pasar a otros."),
    ],
  },
  {
    match: /^\/account/,
    title: t("Settings", "Configuración"),
    tips: [
      t("Link your Google or Outlook calendar so meetings show on My day and emails go from your own mailbox.", "Conecta el calendario de Google u Outlook: las reuniones aparecen en Mi día y los correos salen desde tu bandeja."),
      t("My booking link: set the days and hours clients can book you, meeting length and gaps. Copy the link to share it.", "Mi enlace de reservas: elige días y horarios en que los clientes pueden reservarte, duración y pausas. Copia el enlace para compartirlo."),
      t("Turn on Face ID or Windows Hello for a one-tap sign-in.", "Activa Face ID o Windows Hello para entrar con un toque."),
      t("Language, password and two-step sign-in are here too.", "Aquí también están idioma, contraseña y acceso en dos pasos."),
    ],
  },
];

/** Tips shown on every page, after the page's own. */
export const ALWAYS_TIPS: Two[] = [
  t("Ask Tudela (top bar) answers questions from the CRM: \"who should I call today?\", \"price of ...\", \"where is ...?\".", "Pregúntale a Tudela (barra de arriba) responde con los datos del CRM: \"¿a quién llamo hoy?\", \"precio de ...\", \"¿dónde está ...?\"."),
];

export function helpFor(path: string, role: Role, lang: Lang): { title: string; tips: string[] } {
  const clean = (path.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  const page = PAGE_HELP.find((p) => p.match.test(clean));
  const manager = role === "admin" || role === "manager";
  const tips = [...(page?.tips ?? []), ...(manager ? page?.managerTips ?? [] : []), ...ALWAYS_TIPS].map((x) => x[lang]);
  return { title: page ? page.title[lang] : lang === "it" ? "Ayuda" : "Help", tips };
}

// ---- First-login tour (reps) ----

export interface TourStep {
  title: Two;
  body: Two;
  /** A menu item or header control to light up while the step is showing (data-tour or data-nav). */
  target?: string;
}

export const TOUR: TourStep[] = [
  {
    title: t("Welcome to Tudela Draws CRM", "Bienvenido a Tudela Draws CRM"),
    body: t(
      "My day is your home: today's calls and follow-ups, accounts to keep in touch with (tier A every 30 days, B 60, C 90) and samples to follow up 10 days after they go out.",
      "Mi día es tu inicio: llamadas y seguimientos de hoy, cuentas por contactar (nivel A cada 30 días, B 60, C 90) y clientes que deberían volver a comprar.",
    ),
    target: "/",
  },
  {
    title: t("Add someone in seconds", "Agrega a alguien en segundos"),
    body: t(
      "The red + adds a contact: a name and a phone or email is enough. On your phone, Scan a business card fills it in for you.",
      "El + agrega un contacto: bastan nombre y teléfono, Instagram o correo. En el celular, Escanear una tarjeta lee la tarjeta de presentación por ti.",
    ),
    target: "quick-add",
  },
  {
    title: t("Call, then one tap", "Escribe o llama, luego un toque"),
    body: t(
      "Tap Call on a contact and it is logged. When you hang up, pick how it went (reached, voicemail, meeting set, order...) and a next step. Skip it if you're busy.",
      "Toca Llamar o WhatsApp en un contacto y queda registrado. Al terminar, elige cómo fue (contestó, buzón, reunión, pedido...) y el próximo paso. Sáltalo si estás apurado.",
    ),
    target: "/contacts",
  },
  {
    title: t("Before you walk in", "Antes de entrar"),
    body: t(
      "Open a meeting or visit on your calendar: one card shows the last 3 touches, open deals, samples sent and who's who at the account.",
      "Abre una reunión o visita en el calendario: una ficha muestra los últimos 3 contactos, los negocios abiertos, las muestras enviadas y quién es quién en la cuenta.",
    ),
    target: "/",
  },
  {
    title: t("Help is one tap away", "La ayuda está a un toque"),
    body: t(
      "Press ? on any page for short tips, or ask Tudela Draws a question. Still stuck? ? → Contact IT emails the CRM admin. You can replay this tour from the ? button.",
      "Presiona ? en cualquier página para consejos breves, o hazle una pregunta a Tudela. ¿Sigues trabado? ? → Contactar a soporte escribe al administrador. Puedes volver a ver este recorrido desde el botón ?.",
    ),
    target: "help",
  },
];

/** Reps get the tour on their first sign-in; supervisors can open it from the ? button. */
export function shouldAutoTour(role: Role, doneOnServer: boolean, doneOnDevice: boolean): boolean {
  return role === "rep" && !doneOnServer && !doneOnDevice;
}

export const TOUR_KEY = "mc_tour_done_v1";
