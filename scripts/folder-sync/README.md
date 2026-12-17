# Ventas desde una carpeta

Cada Excel o CSV de ventas que se guarde en una carpeta de la computadora (Google Drive, OneDrive o Dropbox) entra solo al CRM. Es la misma idea que usa el CRM de Maestri con sus reportes de ventas, adaptada a Tudela: sin ERP, las ventas vienen de la tienda web, del registro de WhatsApp / Instagram y de las ferias.

## Qué archivos entiende

Cualquier Excel (.xlsx) o CSV con una fila de títulos. Reconoce, en español o inglés:

| Dato | Títulos que entiende (ejemplos) |
|---|---|
| Fecha | Fecha, Fecha de venta, Created at |
| N° de pedido | Pedido, N° pedido, Boleta, Order, Name (#1001 en Shopify) |
| Cliente | Cliente, Nombre, Billing Name |
| Celular | Celular, WhatsApp, Teléfono, Phone |
| Correo | Correo, Email |
| Instagram | Instagram, Usuario IG |
| Productos | Producto(s), Descripción, Lineitem name |
| Cantidad / Precio / Total | Cantidad, Precio, Total, Monto |
| Canal | Canal (IG, WhatsApp, Web, Feria…) — si no hay, se deduce del nombre del archivo |
| Vendedor | Vendedor, Atendido por (Bruno, María Pía) |
| Ciudad / Departamento | Distrito, Ciudad, Departamento |

Para enseñarle un título nuevo: agregarlo en `src/lib/sales-import.ts` (lista `HEADERS`).

Cada venta se une al cliente por **celular** (últimos 9 dígitos), luego **correo**, luego **Instagram**. Si no existe, se crea como cliente consumidor. Una venta con el mismo N° de pedido (o mismo cliente, fecha, productos y total) nunca se cuenta dos veces.

## Instalar (una vez, unos 10 minutos)

1. Instalar **Node.js** (versión LTS) desde nodejs.org.
2. En el CRM: **Ventas › Conectar una carpeta › Crear clave** (solo administradores). Copiar la clave.
3. Copiar esta carpeta (`scripts/folder-sync`) a la computadora, por ejemplo en `Documentos\tudela-sync`.
4. Crear ahí un archivo `config.json`:

```json
{ "url": "https://tudela-draws-crm.fvanoordt3.workers.dev", "key": "LA-CLAVE", "folder": "C:\\Users\\Maria\\Google Drive\\Ventas" }
```

5. Probar: abrir una terminal en esa carpeta y ejecutar `node ventas-sync.mjs`. Muestra cuántas ventas subió de cada archivo.

## Que corra solo

- **Windows**: Programador de tareas › Crear tarea básica › Diariamente, repetir cada 1 hora › Acción: `node` con argumentos `ventas-sync.mjs` e "Iniciar en" la carpeta del script. O dejarlo abierto con `node ventas-sync.mjs --watch` (revisa cada minuto).
- **Mac**: `crontab -e` y agregar `0 * * * * cd ~/Documents/tudela-sync && /usr/local/bin/node ventas-sync.mjs`.

La clave queda solo en `config.json` de esa computadora (no subirla a GitHub). Si se pierde, crear otra en el CRM.
