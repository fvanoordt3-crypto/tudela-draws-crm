# WhatsApp Business → CRM

Cada mensaje que un cliente manda al WhatsApp de Tudela Draws entra solo al CRM:

- Si el número ya existe (celular o teléfono, se comparan los últimos 9 dígitos), el mensaje queda en la línea de tiempo del contacto como **"WhatsApp recibido"**.
- Si es un número nuevo, se crea un **contacto consumidor** (estado *Lead*, origen *whatsapp*, etiqueta `whatsapp`) con el nombre de su perfil de WhatsApp.
- Fotos, audios y stickers se registran como `[Foto]`, `[Audio]`, etc.

Lo que ya está hecho (en este repositorio):

| Pieza | Dónde |
|---|---|
| Webhook que recibe los mensajes de Meta | `src/app/api/whatsapp/route.ts` |
| Función de base de datos que busca o crea el contacto y registra el mensaje | `whatsapp_inbound()` en `supabase/migrations/20270203000000_tudela_services_loyalty.sql` |
| Seguridad | La URL lleva la clave de captura de leads (la misma de Equipo › Captura de leads). Opcional: firma de Meta con `WHATSAPP_APP_SECRET`. |

Lo que falta y necesita las cuentas de Tudela (unos 30-45 minutos):

1. **Meta Business**: en [business.facebook.com](https://business.facebook.com) crear (o usar) la cuenta de Tudela Draws y verificar el negocio.
2. **App de WhatsApp**: en [developers.facebook.com](https://developers.facebook.com) › Crear app › tipo *Business* › agregar el producto **WhatsApp**. Registrar el número de Tudela (+51 969 552 538).
   - Ojo: un número registrado en la API **deja de funcionar en la app WhatsApp Business del celular**. Si Bruno y María Pía quieren seguir contestando desde el celular, usar un número nuevo para la API, o un proveedor que permita "coexistencia" (por ejemplo la función *WhatsApp Business app coexistence* de Meta o un BSP como 360dialog / Twilio).
3. **Variables en el hosting** (Cloudflare › Workers › tudela-draws-crm › Settings › Variables):
   - `WHATSAPP_VERIFY_TOKEN` = cualquier texto secreto que inventen (ej. `tudela-olas-2027`).
   - `WHATSAPP_APP_SECRET` = App secret de la app de Meta (Configuración › Básica).
4. **Webhook** en la app de Meta › WhatsApp › Configuración:
   - Callback URL: `https://<dominio-del-crm>/api/whatsapp?key=<clave de captura de leads>`
   - Verify token: el mismo `WHATSAPP_VERIFY_TOKEN`.
   - Suscribirse al campo **messages**.
5. Probar: mandar un WhatsApp al número desde otro celular. En segundos aparece en Contactos.

Probar sin Meta (con la clave de captura de leads):

```bash
curl -X POST "https://<dominio>/api/whatsapp?key=<clave>" -H "Content-Type: application/json" \
  -d '{"entry":[{"changes":[{"value":{"contacts":[{"wa_id":"51999888777","profile":{"name":"Cliente Prueba"}}],"messages":[{"from":"51999888777","timestamp":"1766000000","type":"text","text":{"body":"Hola, ¿tienen la toalla INTI?"}}]}}]}]}'
```

Siguiente paso posible: responder desde el CRM (enviar mensajes) usando la misma app de Meta y un token de acceso permanente. Por ahora las respuestas se mandan desde WhatsApp con los botones del CRM (Fidelización, ficha del contacto), que abren el chat con el texto listo.

Costos: recibir mensajes y responder dentro de las 24 horas no tiene costo en la API de Meta; las plantillas de marketing que inicia la marca se cobran por mensaje (ver la tabla de precios de Meta para Perú).
