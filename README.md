# Tudela Draws CRM

CRM de Tudela Draws BTF (Lima, Perú). Basado en el mismo sistema que usamos para Maestri, adaptado a una marca que vende sobre todo **directo al consumidor (D2C)** y algunas cuentas **B2B** (colaboraciones, licencias, murales, regalos corporativos, tiendas).

Next.js 15 + Supabase (base de datos, login, archivos) + Netlify (hosting). Todo en planes gratuitos.

## Qué trae

- Contactos con tipo **Consumidor final** (por defecto) o **Empresa**, Instagram, WhatsApp (+51), departamento del Perú.
- **Compras por cliente** (web, Instagram, WhatsApp, feria, tienda): total gastado, última compra y aviso de reactivación a los 120 días.
- Negocios B2B: colaboración con marca, licencia de arte, mural, regalos corporativos, venta por mayor.
- Catálogo inicial Verano 2026-27 en soles (toallas, gorras, polos, mouse pads).
- Campañas de correo a consumidores, empresas o ambos (para reactivar a los ~500 compradores).
- Tareas, actividades, importación desde Excel, lector de tarjetas, asistente, reportes.
- Interfaz en español (con inglés opcional en Cuenta).

## Puesta en marcha (unos 30 minutos)

1. **Supabase**: crear cuenta gratis en supabase.com con el correo de Tudela Draws, nuevo proyecto, región *South America (São Paulo)*.
2. **Base de datos**: Supabase > SQL Editor > pegar y ejecutar `supabase/setup/all-migrations.sql` (son las migraciones de `supabase/migrations/` en orden). Si el editor lo rechaza por tamaño, ejecutar los archivos de `supabase/migrations/` uno por uno, en orden de nombre.
3. **Login**: Authentication > Sign In / Providers > Email activado. Authentication > URL Configuration > Site URL = la URL de Netlify.
4. **Primer usuario**: Authentication > Users > Add user (María Pía). El primer usuario queda como administrador; luego invita al equipo desde la app.
5. **Netlify**: Add new site > Import from GitHub > este repositorio. Variables de entorno: `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Supabase > Project Settings > API). Opcionales en `.env.example`.
6. **Datos**: Importar > subir el Excel de compradores (nombre, teléfono, correo, Instagram, qué compró). Quedan como consumidores.

## Desarrollo

```bash
npm ci
cp .env.example .env.local   # completar URL y anon key
npm run dev
npx vitest run               # pruebas
```

## Pendiente / ideas

- Mapa y territorios aún usan el mapa de EE. UU.; para Perú conviene ocultarlos o cambiar el mapa.
- Agente de WhatsApp (20-30 mensajes diarios): conectar WhatsApp Business API para registrar conversaciones y compras automáticamente.
- Conectar la tienda web cuando esté lista (los pedidos entran como compras).
