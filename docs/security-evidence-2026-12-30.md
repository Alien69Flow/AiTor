# Evidencia de seguridad — integración Muse (30 dic 2026)

Escaneo y validación focalizada de las superficies sensibles de esta PR
(operador, Telegram Stars, voz ElevenLabs, webhooks):

- Code scanning: la alerta CodeQL de `api/_shared/operator/auth.ts`
  (SHA-256 sobre la clave del operador) se corrigió con HMAC-SHA256 y
  comparación en tiempo constante; la clave es un secreto aleatorio de alta
  entropía, no una contraseña de usuario, y no se almacena ningún hash.
- Secret scanning local del diff completo contra main: sin claves, tokens ni
  bloques de clave privada en los ficheros cambiados. Los secretos viven solo
  en variables de servidor de Vercel/Supabase por flujo seguro.
- Regresiones de seguridad: tests del operador (auth fail-closed, rate limit,
  idempotencia con on_conflict), de Stars (entrega solo tras
  successful_payment, términos fijados en la factura v2, grant idempotente
  por charge_id, 500 para reintento si el grant no se registra) y de voz
  (401 sin sesión verificada, límite 5/hora por usuario fail-closed).
- Verificación local 30 dic: typecheck frontend 0 errores con tsconfig
  estricto restaurado, typecheck API 0 errores, 1484/1484 tests, build verde.
- Dependencias: override es-toolkit 1.54.0 (CVE-2026-144776) incluido.
