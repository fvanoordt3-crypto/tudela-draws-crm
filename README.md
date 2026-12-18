# Tudela Draws CRM

CRM de Tudela Draws BTF (Lima, Perú): la marca de arte surf de Bruno Tudela. Vende sobre todo **directo al consumidor** (toallas, polos, gorras, mouse pads por web, WhatsApp, Instagram y ferias) y además **servicios** (murales, colaboraciones con marcas, licencias de arte).

Next.js 15 + Supabase (base de datos, login, archivos) + Cloudflare Workers (hosting). Todo en planes gratuitos. Todo el sistema (código, base de datos y datos de prueba) está en este repositorio: con él se puede reconstruir desde cero.

## Qué trae

Menú lateral plano, como el CRM de Maestri (pedido del cliente, 18 dic 2026). Para cambiarlo, edita `src/components/nav.tsx` (lista `items`; `more` solo aparece en el celular, en /mas).

| Pestaña | Para qué |
|---|---|
| **Hoy** | Tareas, seguimientos, cumpleaños y próximos eventos con sus contactos |
| **Contactos** | Clientes, consumidores, surf shops, hoteles; DNI, edad, dirección y origen de cada cliente |
| **Empresas** | Tiendas, marcas y proveedores (con botones a Negocios B2B, Murales y servicios, Colaboraciones) |
| **Mapa** | Clientes por departamento y distrito |
| **Ventas** | Todas las ventas, pedidos abiertos y ventas por origen. Subir el Excel cada semana sin duplicar |
| **Utilidad** | Utilidad del mes contra la meta de S/ 4,000, gastos (BD COSTOS) y qué productos dejan más |
| **Ferias** | Ferias con costo, ventas y utilidad; contactos que organizan o participan |
| **Catálogo y stock** | Precio, costo de producción, stock y mensaje de agotado |
| **Outreach** | Envíos por WhatsApp, Instagram, Facebook y correo |
| **Configuración** | Cuenta; Usuarios y permisos para el administrador |

Números del negocio que se pueden cambiar (meta mensual, aviso de eventos, stock bajo): `src/lib/business.ts`.

## Cómo entran los datos

| Fuente | Cómo | Código |
|---|---|---|
| Excel/CSV de ventas | Ventas › Subir archivo | `src/lib/sales-import.ts`, `src/app/(app)/ventas/` |
| Carpeta en una PC (Drive/OneDrive/Dropbox) | `scripts/folder-sync/` (ver su README) | `src/app/api/sales-import/route.ts` |
| Tienda web (Shopify/WooCommerce) | Webhook "pedido creado" → `/api/sales-import?key=...` | mismo |
| WhatsApp Business | Webhook de Meta → `/api/whatsapp?key=...` | `docs/whatsapp-business.md` |
| Formularios web / newsletter | `/api/leads/website?key=...` | `src/app/api/leads/` |
| A mano | Ficha del contacto › Compras › Registrar compra | `src/components/purchases-card.tsx` |

Cada venta se une al cliente por celular, correo, Instagram, DNI o nombre; si no existe, se crea. Nunca se cuenta dos veces la misma venta: volver a subir el mismo Excel actualiza el estado, el costo y el precio de las ventas que ya estaban.

El Excel del cliente (hoja "BD CLIENTES") se reconoce solo: Status, Origen (anuncio IG, IG orgánico, WhatsApp referidos…), Tipo de producto, Diseño, EGRESO × CANTIDAD como costo, DNI, distrito → departamento. Antes de guardar se muestran las filas raras (sin fecha, celular raro, venta sin costo). Para enseñarle un título de columna nuevo: `HEADERS` en `src/lib/sales-import.ts`.

**Feria, empresa o persona.** Cada comprador del Excel se clasifica solo (`public.buyer_kind` en `supabase/migrations/20270207000000_tudela_buyers_merge.sql`): si el nombre dice feria, bazar, expo o festival, o se vendió "en feria" sin datos de una persona, la venta va a esa **Feria**; si es una tienda, hotel o marca (o empieza como una empresa que ya existe), va a esa **Empresa**; si no, es un **Contacto**. Para enseñarle una palabra nueva, edita esa función.

**Duplicados.** En Calidad de datos, el botón **Combinar** junta dos fichas en una: se queda la más antigua, se completan los campos vacíos con los de la otra y se mueven sus compras, notas y tareas (`public.merge_contacts`).

**Mapa.** Arriba, Lima por distrito (`src/lib/lima-districts.ts` tiene las coordenadas; agrega distritos ahí). Las ventas fuera del Perú salen en "Fuera del Perú" por país (`public.country_of`).

**Delivery por zona.** Se envía desde Miraflores; cada zona de Lima suma un % del total de productos (Ventas › Delivery por zona, el administrador cambia el %). Los distritos de cada zona están en `src/lib/delivery.ts`. Provincias: costo real del courier. El delivery se guarda aparte (`purchases.delivery_fee`), así la utilidad no cambia.

**Stock en vivo desde su hoja.** En Catálogo y stock, el administrador pega el enlace de la hoja de inventario de Google Sheets (compartida: cualquiera con el enlace puede ver). Cada vez que se abre el catálogo (máximo cada 5 minutos) se lee la hoja y se actualiza el stock de cada producto por código o nombre. Código: `src/lib/stock-sheet.ts`.

Las órdenes de Shopify con un solo producto descuentan el stock (por SKU o nombre igual al de Productos).

## Dónde está cada cosa

| Qué | Dónde |
|---|---|
| Código | Este repositorio (GitHub, privado) |
| Estructura de la base de datos | `supabase/migrations/` (en orden) y todo junto en `supabase/setup/all-migrations.sql` |
| Datos de prueba (nombres falsos) | `supabase/seed/demo-consumers.sql`, `supabase/seed/demo-business.sql` (etiqueta `demo`). Ya no están cargados: la base tiene los datos reales |
| Datos reales | Supabase (proyecto "Tudela Draws CRM", São Paulo) |
| Copia de seguridad diaria | GitHub Actions › "Database backup" (cifrada, 30 días). Ver `.github/workflows/db-backup.yml` |
| Claves públicas (URL y anon key de Supabase) | `.env.production` (son públicas, van al navegador) |
| Claves secretas | **Nunca en GitHub.** Cloudflare › Workers › tudela-draws-crm › Settings › Variables: `SUPABASE_SERVICE_ROLE_KEY` (opcional), `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, claves de correo. GitHub › Settings › Secrets: `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE` (backup) |
| Claves de carpeta / tienda | Se crean en Ventas › Conectar una carpeta. En la base solo queda su huella (hash) |
| Textos de WhatsApp y reglas de fidelización | `src/lib/services.ts` |
| Etapas de servicios y estados de colaboraciones | `src/lib/services.ts` |
| Ferias del Perú | `src/lib/show-directory.ts` |

## Puesta en marcha desde cero (unos 30 minutos)

1. **Supabase**: crear cuenta gratis con el correo de Tudela Draws, nuevo proyecto, región *South America (São Paulo)*.
2. **Base de datos**: SQL Editor › ejecutar `supabase/setup/all-migrations.sql`. Si es muy grande para el editor, ejecutar los archivos de `supabase/migrations/` uno por uno, en orden.
3. **Login**: Authentication › Sign In / Providers › Email activado. URL Configuration › Site URL = la URL del CRM.
4. **Hosting (Cloudflare)**: Workers & Pages › Create › Import a repository › este repositorio. Comando de build `npx opennextjs-cloudflare build`, deploy `npx opennextjs-cloudflare deploy`. Variables: `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Supabase › Project Settings › API). Cada cambio en `main` se publica solo.
5. **Primer usuario**: crear cuenta en el CRM; el primero queda como administrador. Luego invitar desde Equipo.
6. **Datos**: Importar (contactos) y Ventas › Subir archivo (compras). Opcional: `supabase/seed/` para datos de prueba.
7. **Backup**: agregar los secretos `SUPABASE_DB_URL` y `BACKUP_PASSPHRASE` en GitHub (ver `.github/workflows/db-backup.yml`).

## Desarrollo

```bash
npm ci
cp .env.example .env.local   # completar URL y anon key
npm run dev
npx vitest run               # pruebas
```

Notas para quien edite el código: el idioma interno `"it"` significa **español** (herencia del sistema original). Los cambios de base de datos van siempre como un archivo nuevo en `supabase/migrations/` y se agregan a `supabase/setup/all-migrations.sql`.

## Pendiente / ideas

- Conectar WhatsApp Business con las cuentas de Tudela (`docs/whatsapp-business.md`).
- Mensajes directos de Instagram y Facebook al CRM (misma app de Meta que WhatsApp).
- Conectar la tienda web cuando esté lista (webhook de pedidos, ver arriba).
- Pasar Supabase, Cloudflare y GitHub a cuentas de Tudela Draws.
- Importar fechas de eventos desde fuentes como El Comercio (hoy se cargan uno por uno).
- Órdenes de Shopify con varios productos: descontar el stock de cada uno.
- QR distinto por producto en el handtag (hoy todos llevan a Instagram).

## Caja, tienda y boletas electrónicas (propio, sin Shopify)

- **/caja** (iPad, con sesión): elegir productos → el cliente llena nombre, email, DNI → Yape/Plin (QR con monto), tarjeta (lector o SumUp Tap to Pay), efectivo o transferencia → "Confirmar pago" registra la venta, crea el contacto, baja stock y emite la boleta.
- **/tienda** (pública) y **/pedido/<token>**: el cliente pide, paga y sube su voucher; en **/pedidos** se confirma el pago.
- **Boletas** (`src/lib/boleta.ts`, `src/lib/sunat.server.ts`, `src/lib/checkout.server.ts`): UBL 2.1 tipo 03, serie B001, firmadas y enviadas por Resumen diario (SEE-Del Contribuyente). Modo **beta** (pruebas SUNAT) por defecto.
- **Para producción**: RUC habido, Certificado Digital Tributario (.p12, gratis en SOL), alta como emisor SEE-Del Contribuyente, usuario SOL secundario. Se cargan en Pedidos → SUNAT. El certificado y la clave SOL se guardan solo en la tabla `sunat_config` (sin acceso por RLS; nunca en GitHub).
- Los emails de boleta salen del Gmail/Outlook conectado por quien confirma el pago.
