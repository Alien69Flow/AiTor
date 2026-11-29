import { describe, expect, it } from "vitest";

import { parseReports } from "./csp-report";

/** Un `reports+json` mínimo con lo que se quiera en `blockedURL`. */
function entrada(blockedURL: string) {
  return [
    {
      type: "csp-violation",
      body: {
        documentURL: "https://aitor.alienflow.space/hub",
        blockedURL,
        effectiveDirective: "connect-src",
        disposition: "report",
      },
    },
  ];
}

/** El campo `blocked` que acaba en la línea de log. */
function bloqueado(blockedURL: string): string | undefined {
  const [primero] = parseReports(entrada(blockedURL));
  return primero?.blocked;
}

describe("blocked: lo que llega al log, sin arrastrar lo que no debe", () => {
  it("una URL firmada de Storage se queda en su origen, sin la firma", () => {
    // La query de una URL firmada es donde viaja el JWT: si se registra, el
    // secreto queda en la retención de logs de Vercel.
    const salida = bloqueado(
      "https://pnyigikagdxqaogbift.supabase.co/storage/v1/object/sign/bucket/f.pdf?token=eyJhbGciOiJIUzI1NiJ9.secreto",
    );

    expect(salida).toBe("https://pnyigikagdxqaogbift.supabase.co");
    expect(salida).not.toContain("token");
    expect(salida).not.toContain("eyJ");
  });

  it("una URL con userinfo no copia la contraseña", () => {
    expect(bloqueado("https://ana:s3creto@cdn.example/x.js")).toBe("https://cdn.example");
  });

  it("`inline` y `eval` se registran como el marcador que son", () => {
    // Ninguno de los dos tiene autoridad, y son justo lo que dice si falta
    // 'unsafe-inline' o 'unsafe-eval' en la política.
    expect(bloqueado("inline")).toBe("inline");
    expect(bloqueado("eval")).toBe("eval");
  });

  it("un `data:` se queda en el marcador, sin el payload", () => {
    // Antes se registraba hasta el tope de 512 caracteres: base64 en el log por
    // un solo aviso.
    const salida = bloqueado("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg" + "A".repeat(300));

    expect(salida).toBe("data:");
    expect(salida).not.toContain("base64");
  });

  it("un `blob:` se queda en el marcador, sin el origen que lo creó", () => {
    expect(bloqueado("blob:https://aitor.alienflow.space/9f0c1e02-3b5a")).toBe("blob:");
  });

  it("lo que no es URL ni marcador se sigue registrando tal cual", () => {
    // Sin autoridad ni marcador no hay origen que recortar, y esconderlo
    // perdería la pista de qué está bloqueado.
    expect(bloqueado("cdn.example")).toBe("cdn.example");
  });

  it("la línea de log completa no lleva la firma", () => {
    // La aserción que de verdad importa: no el campo aislado, el grupo entero.
    const grupos = parseReports(entrada("https://x.supabase.co/o/f.pdf?token=abc"));
    expect(JSON.stringify(grupos)).not.toContain("token=abc");
  });
});
