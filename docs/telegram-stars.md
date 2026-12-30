# Telegram Stars AiTor

Flujo apagado por defecto, con entrega fail-closed si falta clave de servidor. Digital en @Alien69Bot: XTR, `sendInvoice` sin `provider_token`, pre-checkout validado, entrega solo tras `successful_payment`, libro idempotente por `telegram_payment_charge_id`.

## Precios aprobados por Aitor (2026-12-27)

| Oferta | Entrega | Precio |
| --- | ---: | ---: |
| Créditos IA AiTor | 100 créditos | 50 Stars (XTR) |
| Acceso premium AiTor | 30 días | 500 Stars (XTR) |

Variables locales y de ejemplo:

```dotenv
TELEGRAM_STARS_ENABLED=false
TELEGRAM_STARS_CREDITS_PRICE_XTR=50
TELEGRAM_STARS_CREDITS_AMOUNT=100
TELEGRAM_STARS_PREMIUM_PRICE_XTR=500
TELEGRAM_STARS_PREMIUM_DAYS=30
```

`TELEGRAM_STARS_ENABLED=false` se mantiene hasta completar la revisión, aplicar la migración y obtener el OK exacto de despliegue.

## Activación tras revisión

1. Aplicar la migración en el Supabase propio.
2. Configurar `SUPABASE_SERVICE_ROLE_KEY` y `AUTH_SUPABASE_URL` (proyecto de identidad/base de datos, distinto del proyecto de chat de `SUPABASE_URL`) solo en el servidor de Vercel, nunca con prefijo `VITE_` ni en chats. Si la entrega no se registra, el webhook responde 500 para que Telegram reintente; el `charge_id` hace el grant idempotente.
3. Configurar en Vercel las cinco variables Stars anteriores.
4. Revisar el diff y obtener el OK exacto de Aitor para push, PR, merge y despliegue.
5. Solo al final, poner `TELEGRAM_STARS_ENABLED=true` y re-registrar el webhook para recibir `pre_checkout_query`.
6. Hacer una compra de prueba y un reembolso, verificar libro/saldo/premium y comprobar `/terms` y `/paysupport`.
7. No activar el consumo de créditos hasta cuadrar libro, saldo y precios.
