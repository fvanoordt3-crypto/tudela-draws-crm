// What Ask Tudela says when you ask where something is or how to do it: the page it lives on,
// where to tap on a laptop and on a phone, and the steps. Plain data, no outside AI.

export interface Bilingual { en: string; it: string }

export interface Topic {
  id: string;
  /** Matches the folded (lowercase, no accents) question. */
  re: RegExp;
  title: Bilingual;
  /** The page to open, if there is one. It is also what gets highlighted in the menu. */
  href?: string;
  managerOnly?: boolean;
  laptop: Bilingual; // where to click on a laptop
  phone: Bilingual; // where to tap on a phone
  steps?: { en: string[]; it: string[] };
}

const T = (id: string, re: RegExp, title: Bilingual, laptop: Bilingual, phone: Bilingual, extra: Partial<Topic> = {}): Topic => ({ id, re, title, laptop, phone, ...extra });

export const TOPICS: Topic[] = [
  // ---- Pages ----
  T("myday", /\b(my day|la mia giornata|home ?page|home|today'?s? (list|page|view)|daily (list|view))\b/, { en: "My day", it: "Mi día" },
    { en: "It is the first item in the menu on the left, called My day.", it: "Es la primera opción del menú de la izquierda, Mi día." },
    { en: "It is the first icon in the bar at the bottom, My day.", it: "Es el primer ícono de la barra de abajo, Mi día." },
    { href: "/", steps: { en: ["Today's calls and follow-ups, then anything overdue.", "Deals that need a push, clients due to reorder, samples to follow up.", "Your calendar events for today, once you link your calendar (Account)."], it: ["Llamadas y seguimientos de hoy, luego los atrasados.", "Negocios por impulsar, clientes por recomprar, muestras por seguir.", "Los eventos de hoy de tu calendario, después de conectar el calendario (Cuenta)."] } }),
  T("contacts", /\b(contacts?|contatti|people list|my people|address book|rubrica)\b/, { en: "Contacts", it: "Contactos" },
    { en: "In the menu on the left, click Contacts.", it: "En el menú de la izquierda, haz clic en Contactos." },
    { en: "In the bottom bar, tap Contacts (second icon).", it: "En la barra de abajo, toca Contactos (segundo ícono)." },
    { href: "/contacts", steps: { en: ["Search by name, company or email, and filter by owner, status, state, next step or date added.", "Tap a person to call, text, WhatsApp or email them and log it."], it: ["Busca por nombre, empresa o correo y filtra por responsable, estado, departamento, próximo paso o fecha de ingreso.", "Toca una persona para llamar, escribir o mandar WhatsApp y registrar."] } }),
  T("map", /\b(map|maps|mappa|territory|territories|territorio|where (are|is) my (clients?|contacts?|customers?)|density|opportunit(y|ies) map|areas? of opportunity)\b/, { en: "Territory map", it: "Mapa de zonas" },
    { en: "In the menu on the left, under Contacts, click Map.", it: "En el menú de la izquierda, bajo Contactos, haz clic en Mapa." },
    { en: "In the bottom bar, tap Map (third icon).", it: "En la barra de abajo, toca Mapa (tercer ícono)." },
    { href: "/map", steps: { en: ["Cities shows one dot per city, colored by client, lead or prospect. Density shows where you are thickest.", "Push next lists places with interest but no client; Big markets with nobody yet lists the openings.", "Managers: use the menu at the top to pick one Account Executive or the whole team."], it: ["Ciudades muestra un punto por ciudad, coloreado por cliente, lead o prospecto. Densidad muestra dónde tienes más presencia.", "Por impulsar lista los lugares con interés pero sin cliente; Mercados grandes sin nadie muestra las oportunidades.", "Encargados: usen el menú de arriba para elegir un vendedor o todo el equipo."] } }),
  T("deals", /\b(deals?|pipeline|trattativ\w*|opportunit(y|ies)|kanban|board)\b/, { en: "Deals", it: "Negocios" },
    { en: "In the menu on the left, click Deals.", it: "En el menú de la izquierda, haz clic en Negocios." },
    { en: "In the bottom bar, tap Deals.", it: "En la barra de abajo, toca Negocios." },
    { href: "/deals", steps: { en: ["Each column is a stage. Drag a deal to move it, and always set a next step.", "Pick the period at the top to see what was won or lost in a month or a year."], it: ["Cada columna es una etapa. Arrastra un negocio para moverlo y pon siempre un próximo paso.", "Elige el periodo arriba para ver ganados y perdidos de un mes o un año."] } }),
  T("companies", /\b(companies|company list|accounts|aziende|account list)\b/, { en: "Companies", it: "Empresas" },
    { en: "In the menu on the left, click Companies.", it: "En el menú de la izquierda, haz clic en Empresas." },
    { en: "Companies is not in the bottom bar. Open a contact and tap its company name, or use the search bar at the top.", it: "Empresas no está en la barra de abajo. Abre un contacto y toca el nombre de la empresa, o usa la búsqueda de arriba." },
    { href: "/companies" }),
  T("catalog", /\b(catalog(ue)?|catalogo|price ?list|listino|products? list|spec sheets?)\b/, { en: "Catalog", it: "Catálogo" },
    { en: "In the menu on the left, click Catalog.", it: "En el menú de la izquierda, haz clic en Catálogo." },
    { en: "In the bottom bar, tap Catalog.", it: "En la barra de abajo, toca Catálogo." },
    { href: "/catalog", steps: { en: ["Every product with its four prices: Distributor FOB, Distributor delivered, Retail FOB and Retail delivered.", "Filter by brand (Charcuterie Masters, Fresh Slice, Italian Heritage), format (Bulk, Pre-sliced, Chubs, Strips) and price list.", "Make a price list: tick products, pick one price, download the PDF and attach it to your email.", "Only admins can change products and prices."], it: ["Cada producto con sus precios: público, mayorista y tienda.", "Filtra por línea (Toallas, Polos, Gorras, Accesorios), tipo y lista de precios.", "Crea una lista de precios: selecciona los productos, elige un precio, descarga el PDF y adjúntalo a tu correo.", "Solo los administradores pueden editar productos y precios."] } }),
  T("shows", /\b(shows?|trade ?shows?|fiere?|fairs?|expo|events? list|food shows?)\b/, { en: "Shows", it: "Ferias" },
    { en: "In the menu on the left, click Shows.", it: "En el menú de la izquierda, haz clic en Ferias." },
    { en: "In the bottom bar, tap Shows.", it: "En la barra de abajo, toca Ferias." },
    { href: "/shows", steps: { en: ["Press New show, then pick the show from the list of US food shows to fill in the dates and city.", "Open a show to capture leads on the spot and track cost per lead."], it: ["Presiona Nueva feria y escribe el nombre, fechas y ciudad.", "Abre una feria para registrar leads en el momento y ver el costo por lead."] } }),
  T("log", /\b(weekly log|activity log|my log|log page|report|weekly report|report settimanale)\b/, { en: "Weekly log", it: "Reporte semanal" },
    { en: "In the menu on the left, click Weekly log.", it: "En el menú de la izquierda, haz clic en Reportes." },
    { en: "In the bottom bar, tap Log.", it: "En la barra de abajo, toca Reportes." },
    { href: "/log", steps: { en: ["Your activity week by week, with an Excel export."], it: ["Tu actividad semana a semana, con exportación a Excel."] } }),
  T("import", /\b(import|importing|upload (a |my )?(spreadsheet|excel|csv|contacts)|importa|spreadsheet)\b/, { en: "Import", it: "Importar" },
    { en: "In the menu on the left, click Import.", it: "En el menú de la izquierda, haz clic en Importar." },
    { en: "Import is not in the bottom bar and works best on a laptop. Open the CRM on a laptop and click Import in the left menu.", it: "Importar no está en la barra de abajo y funciona mejor desde la computadora. Abre el CRM en una computadora y haz clic en Importar en el menú de la izquierda." },
    { href: "/import", steps: { en: ["Upload the Excel or CSV file, check the column matching, review the preview, then confirm.", "Duplicates are found for you. You can undo an import for a week."], it: ["Sube el archivo Excel o CSV, revisa el emparejamiento de columnas, revisa la vista previa y confirma.", "Los duplicados se encuentran por ti. Puedes deshacer una importación dentro de una semana."] } }),
  T("dashboard", /\b(dashboard|insights?|team performance|performance|year by year|kpis?|reports? for (the )?team|scorecard|cruscotto)\b/, { en: "Team dashboard", it: "Dashboard del equipo" },
    { en: "In the menu on the left, click Dashboard (second item).", it: "En el menú de la izquierda, haz clic en Dashboard (segunda opción)." },
    { en: "Dashboard is not in the bottom bar. Open it from a laptop, or type /insights after the CRM address in your browser.", it: "El Dashboard no está en la barra de abajo. Ábrelo desde una computadora, o escribe /insights después de la dirección del CRM." },
    { href: "/insights", managerOnly: true, steps: { en: ["Pick 7 days, 4 weeks, 90 days, a year or a month at the top.", "Year by year compares each year; Account Executive scorecard compares Account Executives."], it: ["Elige 7 días, 4 semanas, 90 días, un año o un mes arriba.", "Año por año compara los años; la Ficha vendedor compara a los vendedores."] } }),
  T("team", /\b(team page|team members?|manage (the )?team|users?|invite|invit\w*|add a rep|new rep|add (a )?(sales ?)?rep|who can (sign|create)|allow ?list|roles?|deactivate|approve (a )?(user|rep)|utenti|invita\w*)\b/, { en: "Team", it: "Equipo" },
    { en: "In the menu on the left, click Team (last item).", it: "En el menú de la izquierda, haz clic en Equipo (última opción)." },
    { en: "Team is not in the bottom bar. Open it from a laptop, or type /team after the CRM address.", it: "Equipo no está en la barra de abajo. Ábrelo desde una computadora, o escribe /team después de la dirección del CRM." },
    { href: "/team", managerOnly: true, steps: { en: ["To invite an Account Executive: under Who can create an account, type their exact email and press Add.", "They open the CRM link, tap Create account, and use that email. If email confirmation is on, they also click the email we send.", "To change a role, or to lock someone out, use their row: change Role, or untick Active."], it: ["Para invitar a un vendedor: en Quién puede crear una cuenta escribe su correo exacto y presiona Agregar.", "Abre el enlace del CRM, toca Crear cuenta y usa ese correo. Si la confirmación de correo está activa, también hace clic en el correo que recibe.", "Para cambiar el rol o bloquear a alguien usa su fila: cambia el Rol o quita el check de Activo."] } }),
  T("account", /\b(account|my profile|profile|my settings|settings|impostazioni|profilo)\b/, { en: "Account", it: "Cuenta" },
    { en: "Click your name at the bottom of the menu on the left.", it: "Haz clic en tu nombre al final del menú de la izquierda." },
    { en: "Tap your initials in the top right corner.", it: "Toca tus iniciales arriba a la derecha." },
    { href: "/account", steps: { en: ["Calendar link, Face ID sign-in, two-step sign-in, password, language and sign out are all here."], it: ["Conexión del calendario, acceso con Face ID, acceso en dos pasos, contraseña, idioma y salir están todos aquí."] } }),
  T("alerts", /\b(alerts?|notifications?|bell|avvisi|notifiche|campanella|job changes?)\b/, { en: "Alerts", it: "Avisos" },
    { en: "Click the bell at the top of the page.", it: "Haz clic en la campanita de arriba." },
    { en: "Tap the bell at the top of the screen.", it: "Toca la campanita de arriba." },
    { href: "/alerts", steps: { en: ["Overdue follow-ups, reorders due, deals that need a push, job changes, and samples to follow up."], it: ["Seguimientos atrasados, recompras esperadas, negocios por impulsar, cambios de trabajo y muestras por seguir."] } }),

  // ---- Doing things ----
  T("add-contact", /\b(add|create|new|enter|put in|register|aggiung\w*|crea\w*|nuovo|inserisc\w*)\b.*\b(contacts?|person|people|lead|prospect|client|customer|contatto|persona|cliente)\b|\b(contact|contatto)\b.*\b(add|create|new|aggiung\w*|crea\w*)\b|\bquick add\b/, { en: "Add a contact", it: "Agregar un contacto" },
    { en: "Click the red + button at the top right.", it: "Haz clic en el botón + de arriba a la derecha." },
    { en: "Tap the red + button at the top right.", it: "Toca el botón + de arriba a la derecha." },
    { steps: { en: ["Press the red + button at the top right.", "Type the name and a phone or email. Pick the company from the list, or type a new one.", "Or press Scan card and hold a business card in the frame: it fills the form for you.", "Press Save. If the person already exists, the CRM warns you before it makes a duplicate."], it: ["Presiona el botón + de arriba a la derecha.", "Escribe nombre y teléfono, Instagram o correo. Si es un cliente empresa, elige la empresa de la lista o escribe una nueva.", "O presiona Escanear tarjeta y encuadra la tarjeta de presentación: llena el formulario por ti.", "Presiona Guardar. Si la persona ya existe, el CRM te avisa antes de crear un duplicado."] } }),
  T("scan-card", /\b(scan\w*|business cards?|card scan\w*|biglietto|biglietti|scansion\w*)\b/, { en: "Scan a business card", it: "Escanear una tarjeta de presentación" },
    { en: "Click the red + button at the top right, then Scan card.", it: "Haz clic en el botón + de arriba a la derecha, luego Escanear tarjeta." },
    { en: "Tap the red + button at the top right, then Scan card.", it: "Toca el botón + de arriba a la derecha, luego Escanear tarjeta." },
    { steps: { en: ["Press + then Scan card and allow the camera.", "Hold the card flat inside the frame, about 15 cm away, until it says Hold still. It shoots by itself.", "Turn the card over when asked, to capture the back.", "Check the form it fills in, and press Save."], it: ["Presiona + luego Escanear tarjeta y permite la cámara.", "Mantén la tarjeta plana en el recuadro, a unos 15 cm, hasta que diga Quieto. Toma la foto sola.", "Voltea la tarjeta cuando te lo pida, para el reverso.", "Revisa el formulario completado y presiona Guardar."] } }),
  T("log-call", /\b(log|record|register|track|registr\w*|segn\w*|trace|tracked|tracciat\w*)\b.*\b(calls?|phone calls?|chiamat\w*)\b|\b(calls?|chiamat\w*)\b.*\b(logged|tracked|recorded|registrat\w*)\b/, { en: "Log a call", it: "Registrar una llamada" },
    { en: "Open the person in Contacts and press Call.", it: "Abre la persona en Contactos y presiona Llamar." },
    { en: "Open the person and tap Call.", it: "Abre la persona y toca Llamar." },
    { steps: { en: ["Open the contact and tap Call. Your phone dials.", "When you come back to the CRM it asks how it went: Reached, No answer, Meeting set or Order.", "One tap logs it with the date and time, and the next step is easy to set."], it: ["Abre el contacto y toca Llamar. El celular marca el número.", "Cuando vuelves al CRM te pregunta cómo fue: Contestó, No contesta, Reunión o Pedido.", "Un toque la registra con fecha y hora, y puedes poner el próximo paso."] } }),
  T("log-text", /\b(log|record|register|track|tracked|tracking|logged|registr\w*|tracciat\w*)\b.*\b(texts?|sms|whatsapp|whats app|messages?|imessage|emails?|mail|messagg\w*)\b|\b(texts?|sms|whatsapp|messages?|imessage|messagg\w*)\b.*\b(logged|tracked|recorded|tracking|registrat\w*|tracciat\w*)\b/, { en: "How texts and WhatsApp are tracked", it: "Cómo se registran SMS y WhatsApp" },
    { en: "Open the person in Contacts and press Text or WhatsApp.", it: "Abre la persona en Contactos y presiona SMS o WhatsApp." },
    { en: "Open the person and tap Text or WhatsApp.", it: "Abre la persona y toca SMS o WhatsApp." },
    { steps: { en: ["Open the contact and tap Text or WhatsApp (templates fill in the message for you). Your messaging app opens.", "Send the message, come back to the CRM, and tap Log it. That one tap records the touch with date and time.", "The CRM cannot read your phone's messages by itself: no app is allowed to read Messages or WhatsApp. Sending from the contact page is what keeps it to one tap."], it: ["Abre el contacto y toca SMS o WhatsApp (las plantillas llenan el mensaje). Se abre tu app de mensajes.", "Envía el mensaje, vuelve al CRM y toca Registrar. Ese toque registra el contacto con fecha y hora.", "El CRM no puede leer los mensajes del celular solo: ninguna app puede leer Mensajes o WhatsApp. Enviar desde la ficha del contacto lo reduce a un toque."] } }),
  T("next-step", /\b(next steps?|follow ?-?ups?|remind\w*|prossimo passo|promemoria|schedule (a )?(call|follow))\b/, { en: "Set a next step", it: "Poner el próximo paso" },
    { en: "Open the person in Contacts and fill in Next step and its date.", it: "Abre la persona en Contactos y llena Próximo paso y la fecha." },
    { en: "Open the person and fill in Next step and its date.", it: "Abre la persona y llena Próximo paso y la fecha." },
    { steps: { en: ["Open the contact, write what happens next and pick the date.", "It shows on My day on that date, and in your calendar if you subscribed (Account).", "Press Add the follow-up to your calendar to put it in Google, Apple or Outlook calendar."], it: ["Abre el contacto, escribe qué pasa después y elige la fecha.", "Aparece en Mi día ese día, y en el calendario si te suscribiste (Cuenta).", "Presiona Agregar el seguimiento al calendario para ponerlo en Google, Apple u Outlook."] } }),
  T("calendar", /\b(calendar|calendars|google calendar|outlook|icloud|agenda link|calendario|appointments?|meetings? (in|on) (my )?calendar)\b/, { en: "Link your calendar", it: "Conectar el calendario" },
    { en: "Click your name at the bottom of the left menu, then find the Calendar cards.", it: "Haz clic en tu nombre al final del menú de la izquierda, luego busca las pestañas de Calendario." },
    { en: "Tap your initials at the top right, then find the Calendar cards.", it: "Toca tus iniciales arriba a la derecha, luego busca las pestañas de Calendario." },
    { href: "/account", steps: { en: ["Easiest: just tell me, for example \"schedule a call with Tom tomorrow at 3\". It goes on your My day list and I show Add to Google Calendar to put it in your calendar at once.", "CRM to calendar: on the Account page, press Google Calendar or iPhone / Outlook under CRM in your calendar. Your follow-ups then appear in your calendar.", "Calendar to CRM: on the Account page, under Link my calendar, paste your calendar's secret iCal address (Google Calendar: Settings, your calendar, Integrate calendar, Secret address in iCal format).", "Your events then show on My day. If an event has a contact's email or full name in it, it links to that contact and you can log it in one tap."], it: ["La forma más fácil: dime, por ejemplo «agenda una llamada con Lucía mañana a las 15». Va a tu día y te muestro Agregar a Google Calendar para ponerla ya en el calendario.", "CRM hacia calendario: en la página Cuenta presiona Google Calendar o iPhone / Outlook bajo El CRM en tu calendario. Los seguimientos aparecen en el calendario.", "Calendario hacia CRM: en la página Cuenta, bajo Conectar mi calendario, pega la dirección secreta iCal (Google Calendar: Configuración, tu calendario, Integrar el calendario, Dirección secreta en formato iCal).", "Los eventos aparecen en Mi día. Si un evento contiene el correo o el nombre completo de un contacto, se vincula a él y lo registras con un toque."] } }),
  T("add-deal", /\b(add|create|new|start|open|aggiung\w*|crea\w*|nuova)\b.*\b(deal|opportunity|trattativa)\b/, { en: "Add a deal", it: "Agregar un negocio" },
    { en: "Go to Deals and press New deal.", it: "Ve a Negocios y presiona Nuevo negocio." },
    { en: "Tap Deals, then New deal.", it: "Toca Negocios, luego Nuevo negocio." },
    { href: "/deals", steps: { en: ["Press New deal, pick the contact and company, set the value and stage.", "Always write a next step and date so it never gets stuck."], it: ["Presiona Nuevo negocio, elige contacto y empresa, pon valor y etapa.", "Escribe siempre un próximo paso y una fecha para que no se trabe."] } }),
  T("price-upload", /\b(upload|add|import|load|carica\w*)\b.*\b(price ?list|prices?|catalog|products?|listino|prezzi)\b/, { en: "Upload the price list", it: "Subir la lista de precios" },
    { en: "Go to Catalog and press Upload price list (admins only).", it: "Ve a Catálogo y presiona Subir lista de precios (solo administradores)." },
    { en: "Easiest on a laptop: Catalog, then Upload price list (admins only).", it: "Más fácil desde la computadora: Catálogo, luego Subir lista de precios (solo administradores)." },
    { href: "/catalog", managerOnly: true, steps: { en: ["Press Upload price list and choose your Excel or CSV file.", "Columns named Distributor FOB, Distributor delivered, Retail FOB, Retail delivered and SRP are matched to the right prices for you.", "Check the preview and confirm."], it: ["Presiona Subir lista de precios y elige el archivo Excel o CSV.", "Las columnas de precio público, mayorista y tienda se emparejan con los precios correctos.", "Revisa la vista previa y confirma."] } }),
  T("export", /\b(export|download|excel|csv|esporta\w*|scarica\w*)\b/, { en: "Export to Excel", it: "Exportar a Excel" },
    { en: "Go to Contacts and press Export to Excel.", it: "Ve a Contactos y presiona Exportar a Excel." },
    { en: "Tap Contacts, then Export to Excel.", it: "Toca Contactos, luego Exportar a Excel." },
    { href: "/contacts", steps: { en: ["Set the filters you want first (owner, status, state, date added). The export follows them."], it: ["Pon primero los filtros que quieras (responsable, estado, fecha de ingreso). La exportación los respeta."] } }),
  T("period", /\b(by month|per month|monthly|by year|yearly|per year|month and year|date range|time ?frame|period|mese|anno|periodo)\b/, { en: "Filter by month or year", it: "Filtrar por mes o año" },
    { en: "On the Dashboard, Deals or Contacts page, use the picker at the top: 7 days, 4 weeks, 90 days, a year, then a month.", it: "En Dashboard, Negocios o Contactos, usa el selector de arriba: 7 días, 4 semanas, 90 días, un año, luego un mes." },
    { en: "On Deals or Contacts, use the picker at the top (swipe it sideways). The Dashboard has it too, on a laptop.", it: "En Negocios o Contactos usa el selector de arriba (deslízalo de lado). El Dashboard también lo tiene, desde la computadora." },
    { href: "/insights", steps: { en: ["Dashboard and Deals: 7 days, 4 weeks, 90 days, then a year, then a month of that year.", "Contacts: press Filter by date added to see who was added in a month or year."], it: ["Dashboard y Negocios: 7 días, 4 semanas, 90 días, luego un año, luego un mes.", "Contactos: presiona Filtrar por fecha de ingreso para ver quién se agregó en un mes o año."] } }),
  T("add-show", /\b(add|create|new|aggiung\w*|crea\w*|nuova)\b.*\b(show|fiera|trade ?show)\b/, { en: "Add a trade show", it: "Agregar una feria" },
    { en: "Go to Shows and press New show.", it: "Ve a Ferias y presiona Nueva feria." },
    { en: "Tap Shows, then New show.", it: "Toca Ferias, luego Nueva feria." },
    { href: "/shows", steps: { en: ["Press New show and pick it from the US food shows list: name, dates and city fill in.", "Open the show to capture leads on the spot."], it: ["Presiona Nueva feria y escribe nombre, fechas y ciudad.", "Abre la feria para registrar los leads en el momento."] } }),
  T("show-attendees", /\b(who('?s| is| are)? (going|attending|coming)|attendees?|exhibitors?|partecipanti|chi partecipa|chi va)\b/, { en: "See who is going to a show", it: "Ver quién asiste a una feria" },
    { en: "Go to Shows, open the show and scroll to Who is going.", it: "Ve a Ferias, abre la feria y baja hasta Quién asiste." },
    { en: "Tap Shows, open the show and scroll to Who is going.", it: "Toca Ferias, abre la feria y baja hasta Quién asiste." },
    { href: "/shows", steps: { en: ["Open the show and under Who is going upload the organizer's Excel (any columns).", "Check which column is what, then Import. People you already know come first, with how long since you last talked.", "Filter by My contacts, Team's contacts, Known companies or New."], it: ["Abre la feria y bajo Quién asiste sube el Excel del organizador (cualquier columna).", "Revisa qué contiene cada columna, luego Importar. A quien ya conoces aparece primero, con los días desde el último contacto.", "Filtra por Mis contactos, Contactos del equipo, Empresas conocidas o Nuevos."] } }),
  T("two-step", /\b(two[- ]?step|2[- ]?step|2fa|authenticator|two factor|verification code|due passaggi)\b/, { en: "Two-step sign-in", it: "Acceso en dos pasos" },
    { en: "Click your name at the bottom of the left menu, then Two-step sign-in.", it: "Haz clic en tu nombre al final del menú de la izquierda, luego Acceso en dos pasos." },
    { en: "Tap your initials at the top right, then Two-step sign-in.", it: "Toca tus iniciales arriba a la derecha, luego Acceso en dos pasos." },
    { href: "/account", steps: { en: ["Scan the QR code with Google Authenticator, Microsoft Authenticator or Apple Passwords.", "Type the 6-digit code to finish. From then on you also need the code to sign in."], it: ["Escanea el código QR con Google Authenticator, Microsoft Authenticator o Apple Contraseñas.", "Escribe el código de 6 dígitos para terminar. Desde entonces también se necesita el código para entrar."] } }),
  T("face-id", /\b(face ?id|fingerprint|touch ?id|passkey|quick sign[- ]?in|biometric|impronta)\b/, { en: "Face ID sign-in", it: "Acceso con Face ID" },
    { en: "Click your name at the bottom of the left menu, then Quick sign-in.", it: "Haz clic en tu nombre al final del menú de la izquierda, luego Acceso rápido." },
    { en: "Tap your initials at the top right, then Quick sign-in with Face ID or fingerprint.", it: "Toca tus iniciales arriba a la derecha, luego Acceso rápido con Face ID o huella." },
    { href: "/account" }),
  T("install", /\b(install|home screen|add to home|app on (my )?phone|installa\w*|schermata home)\b/, { en: "Install the app on your phone", it: "Instalar la app en el celular" },
    { en: "On a laptop you can use the website as it is. The app install is for phones.", it: "En la computadora puedes usar el sitio tal cual. La instalación sirve para los celulares." },
    { en: "iPhone: open the CRM in Safari, tap Share, then Add to Home Screen. Android: in Chrome tap the three dots, then Install app.", it: "iPhone: abre el CRM en Safari, toca Compartir, luego Agregar a inicio. Android: en Chrome toca los tres puntos, luego Instalar app." },
    { href: "/account" }),
  T("language", /\b(language|lingua|italian|english|italiano|inglese|switch to (it|en))\b/, { en: "Change the language", it: "Cambiar el idioma" },
    { en: "At the bottom of the left menu, click EN or IT.", it: "Al final del menú de la izquierda, haz clic en EN o ES." },
    { en: "Tap your initials at the top right, then EN or IT.", it: "Toca tus iniciales arriba a la derecha, luego EN o ES." },
    { href: "/account" }),
  T("password", /\b(password|forgot|reset|passwords?|cambia password|dimenticat\w*)\b/, { en: "Change or reset your password", it: "Cambiar o restablecer la contraseña" },
    { en: "Signed in: click your name at the bottom of the left menu, then Change password. Signed out: on the sign-in page press Forgot password.", it: "Con acceso: haz clic en tu nombre al final del menú, luego Cambiar contraseña. Sin acceso: en la página de inicio de sesión presiona ¿Olvidaste tu contraseña?" },
    { en: "Signed in: tap your initials at the top right, then Change password. Signed out: on the sign-in page press Forgot password.", it: "Con acceso: toca tus iniciales arriba a la derecha, luego Cambiar contraseña. Sin acceso: en la página de inicio de sesión presiona ¿Olvidaste tu contraseña?" },
    { href: "/account" }),
  T("sign-out", /\b(sign ?out|log ?out|logout|esci|disconnett\w*)\b/, { en: "Sign out", it: "Salir" },
    { en: "Click Sign out at the bottom left of the menu.", it: "Haz clic en Salir abajo a la izquierda en el menú." },
    { en: "Tap your initials at the top right, then Sign out.", it: "Toca tus iniciales arriba a la derecha, luego Salir." },
    { href: "/account" }),
  T("voice", /\b(hands[- ]?free|voice|microphone|mic|speak|talk to (you|maestri)|vocale|microfono|mani libere)\b/, { en: "Talk to Ask Tudela", it: "Hablar con Pregúntale a Tudela" },
    { en: "Click Ask at the top, then the red microphone, and speak.", it: "Haz clic en Preguntar arriba, luego el micrófono, y habla." },
    { en: "Tap the sparkle icon at the top, then the red microphone, and speak. Turn on Hands-free to keep it listening in the car.", it: "Toca el ícono de chispa arriba, luego el micrófono, y habla. Activa Manos libres para que escuche en el auto." },
    { steps: { en: ["Tap the microphone and speak. It waits for a short pause before answering.", "Hear: EN or IT sets the language the microphone listens for.", "Allow the microphone for this site if the browser asks."], it: ["Toca el micrófono y habla. Espera una pausa breve antes de responder.", "Escuchando: EN o ES configura el idioma que escucha el micrófono.", "Permite el micrófono para este sitio si el navegador lo pide."] } }),
];

/** The tour: every page, in menu order. */
export const TOUR: { href: string; en: string; it: string; managerOnly?: boolean }[] = [
  { href: "/", en: "My day: today's calls, overdue follow-ups, reorders", it: "Mi día: llamadas de hoy, seguimientos atrasados, recompras" },
  { href: "/insights", en: "Dashboard: team activity and pipeline by month and year", it: "Dashboard: actividad y pipeline del equipo por mes y año", managerOnly: true },
  { href: "/contacts", en: "Contacts: search, filter, call, text, log", it: "Contactos: busca, filtra, llama, escribe, registra" },
  { href: "/map", en: "Map: where your contacts are and where the openings are", it: "Mapa: dónde están tus contactos y dónde están las oportunidades" },
  { href: "/deals", en: "Deals: your pipeline by stage", it: "Negocios: tu pipeline por etapa" },
  { href: "/companies", en: "Companies: every account", it: "Empresas: todos los clientes empresa" },
  { href: "/catalog", en: "Catalog: products and the four prices", it: "Catálogo: productos y precios" },
  { href: "/shows", en: "Shows: trade shows and leads captured", it: "Ferias: ferias y leads registrados" },
  { href: "/log", en: "Weekly log: your activity by week", it: "Reportes: tu actividad por semana" },
  { href: "/import", en: "Import: bring in a spreadsheet", it: "Importar: trae una hoja de Excel" },
  { href: "/team", en: "Team: invite Account Executives, roles, approvals", it: "Equipo: invita vendedores, roles, aprobaciones", managerOnly: true },
  { href: "/account", en: "Account: calendar, Face ID, two-step, password, language", it: "Cuenta: calendario, Face ID, dos pasos, contraseña, idioma" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[?!.,;:"]/g, " ").replace(/'s\b/g, "").replace(/\s+/g, " ").trim();

// Asking where something is or how to do it, or asking to be taken there.
const ASK = /^(?:(?:hey |hi |ok |okay |please |can you |could you |maestri )+)?(where(?:'?s| is| are| can i find| do i find| do i see| do i go| can i see| can i)?|how (?:do|can|should|would) (?:i|we|you)|how to|how'?s|what'?s the (?:way|best way)|show me (?:where|how)|walk me through|guide me|teach me|help me (?:with|find|to|do|navigate)|explain how|i need to find|i want to (?:find|see|know how)|dov'?e(?: si trova| sono)?|dove trovo|come (?:faccio|posso|si)|come si|mostrami (?:dove|come)|guidami|aiutami a)\b/;
const GO = /^(?:(?:hey |hi |ok |okay |please |can you |could you |maestri )+)?(take me to|take me|bring me to|bring me|go to|navigate to|open|open up|launch|jump to|switch to|portami|porta mi|vai a|vai|apri|aprimi|andiamo)\b/;
const TOUR_RE = /\b(tour|help me navigate|how (?:do i|to) (?:use|navigate)|what(?:'s| is) in the menu|where do i start|show me around|how does (?:this|the crm) work|guide me|everything (?:you|this) (?:can|does)|what can i do (?:here|in)|cosa c'e nel menu|come si usa|come funziona)\b/;

export interface GuideRequest { mode: "go" | "ask" | "tour"; topic: Topic | null }

/** Is this a "where is / how do I / take me to" question, and about which topic? */
export function guideRequest(input: string): GuideRequest | null {
  const raw = fold(input);
  if (!raw) return null;
  if (TOUR_RE.test(raw) && !GO.test(raw)) return { mode: "tour", topic: null };
  const go = GO.test(raw);
  const ask = ASK.test(raw);
  if (!go && !ask) return null;
  const rest = raw.replace(go ? GO : ASK, " ").trim();
  // "go to" is only about pages; "how do i" is about pages and tasks. Tasks win when they match first.
  // Tasks are checked before pages: "add a contact" is the task, not the Contacts page.
  const pool = go ? TOPICS.filter((t) => PAGE_IDS.has(t.id)) : [...TOPICS.filter((t) => !PAGE_IDS.has(t.id)), ...TOPICS.filter((t) => PAGE_IDS.has(t.id))];
  const topic = pool.find((t) => t.re.test(rest)) ?? null;
  if (topic) {
    // "where is the Eataly deal" is a lookup, not a menu question: anything left over that looks like a
    // name means the person is asking about a record. "How do I ..." tasks may carry extra words.
    const leftover = rest.replace(new RegExp(topic.re.source, "g"), " ").split(" ")
      .filter((w) => w && !PAGE_WORDS.has(w));
    const how = /^(how|come|guide|walk|teach|explain|help|aiutami|guidami)/.test(raw);
    if (leftover.length && !how) return null;
  }
  if (!topic) return ask && /^(how|come|guide|walk|teach|explain)/.test(raw) && /\b(this|the (app|crm|system)|it)\b/.test(raw) ? { mode: "tour", topic: null } : null;
  return { mode: go ? "go" : "ask", topic };
}

const PAGE_IDS = new Set(["myday", "contacts", "map", "deals", "companies", "catalog", "shows", "log", "import", "dashboard", "team", "account", "alerts"]);
const PAGE_WORDS = new Set("the a an my our your page pages section menu button link tab list view screen please i find see can do go is are on in this that it me to for of at from where show up app crm system il lo la le i gli un una mio mia miei mie pagina sezione voce pulsante per di a da su in dove trovo".split(" "));
