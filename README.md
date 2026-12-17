# Tudela Draws CRM

CRM de Tudela Draws BTF (Lima, Perú): la marca de arte surf de Bruno Tudela. Vende sobre todo **directo al consumidor** (toallas, polos, gorras, mouse pads por web, WhatsApp, Instagram y ferias) y además **servicios** (murales, colaboraciones con marcas, licencias de arte).

Next.js 15 + Supabase (base de datos, login, archivos) + Cloudflare Workers (hosting). Todo en planes gratuitos. Todo el sistema (código, base de datos y datos de prueba) está en este repositorio: con él se puede reconstruir desde cero.

## Qué trae

| Pantalla | Para qué |
|---|---|
| Mi día | Tareas, seguimientos y cumpleaños del día |
| Contactos / Empresas | Clientes finales y empresas, con celular, Instagram, Facebook, cumpleaños, departamento |
| Mapa | Perú coloreado por dónde están los clientes |
| **Ventas** | Todas las ventas: tienda web, WhatsApp, Instagram, ferias. Subir un Excel/CSV, conectar una carpeta o la tienda web |
| **Fidelización** | A quién escribir hoy por WhatsApp: cumpleaños, compradores para reactivar, VIP |
| **Servicios** | Murales, colaboraciones y licencias: Brief → Propuesta → Adelanto → Producción → Entregado |
| **Colaboraciones** | Marcas con las que se trabajó o a las que proponer (Billabong, Volcom, Mis Olas…) |
| Negocios B2B | Tiendas de surf, hoteles, regalos corporativos, venta por mayor |
| Catálogo | Productos Verano 2026-27 con fotos y precios en soles |
| Ferias | Ferias del Perú para elegir, y a quién conocieron en cada una |
| Outreach | WhatsApp, Instagram, Facebook y correo a grupos de clientes |
| Importar | Contactos desde Excel (consumidores o empresas) |

## Cómo entran los datos

| Fuente | Cómo | Código |
|---|---|---|
| Excel/CSV de ventas | Ventas › Subir archivo | `src/lib/sales-import.ts`, `src/app/(app)/ventas/` |
| Carpeta en una PC (Drive/OneDrive/Dropbox) | `scripts/folder-sync/` (ver su README) | `src/app/api/sales-import/route.ts` |
| Tienda web (Shopify/WooCommerce) | Webhook "pedido creado" → `/api/sales-import?key=...` | mismo |
| WhatsApp Business | Webhook de Meta → `/api/whatsapp?key=...` | `docs/whatsapp-business.md` |
| Formularios web / newsletter | `/api/leads/website?key=...` | `src/app/api/leads/` |
| A mano | Ficha del contacto › Compras › Registrar compra | `src/components/purchases-card.tsx` |

Cada venta se une al cliente por celular, correo o Instagram; si no existe, se crea. Nunca se cuenta dos veces la misma venta.

## Dónde está cada cosa

| Qué | Dónde |
|---|---|
| Código | Este repositorio (GitHub, privado) |
| Estructura de la base de datos | `supabase/migrations/` (en orden) y todo junto en `supabase/setup/all-migrations.sql` |
| Datos de prueba (nombres falsos) | `supabase/seed/demo-consumers.sql`, `supabase/seed/demo-business.sql` (etiqueta `demo`) |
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
