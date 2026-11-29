import { describe, expect, it } from "vitest";

import { parseReports } from "./csp-report";

/** Un `reports+json` mínimo; `blockedURL` es lo que se quiere medir. */
function entrada(blockedURL: string, documentURL = "https://aitor.alienflow.space/hub") {
  return [
    {
      type: "csp-violation",
      body: { documentURL, blockedURL, effectiveDirective: "connect-src", disposition: "report" },
    },
  ];
}

function bloqueado(blockedURL: string): string | undefined {
  return parseReports(entrada(blockedURL))[0]?.blocked;
}

function documento(documentURL: string): string | undefined {
  return parseReports(entrada("https://cdn.example/x.js", documentURL))[0]?.document;
}

describe("los campos que acaban en el log no arrastran secretos", () => {
  it("una URL se queda en su origen: ni query ni userinfo", () => {
    // La query de una URL firmada lleva el JWT; el userinfo, la contraseña de
    // una URL copiada. En los dos casos desaparecen al formar el origen.
    expect(
      bloqueado("https://p.supabase.co/storage/v1/object/sign/b/f.pdf?token=eyJhbGciOiJIUzI1NiJ9"),
    ).toBe("https://p.supabase.co");
    expect(bloqueado("https://ana:s3creto@cdn.example/x.js")).toBe("https://cdn.example");
    // Sin host detrás de la `@` no hay origen que registrar: se queda vacío (y
    // la línea lo pinta como `-`) en vez de arrastrar la credencial que iba
    // delante, que es lo único que había en el valor.
    expect(bloqueado("https://ana:s3creto@/x.js")).toBe("");
  });

  it("el documento también pierde userinfo, ruta y query", () => {
    // Es el campo que trae la URL de la aplicación, y el que más se acerca a
    // llevar una sesión dentro: `/auth/callback/<codigo>`, `?token=`, `#access_token=`.
    expect(documento("https://ana:s3creto@aitor.alienflow.space/hub?token=x#y")).toBe(
      "https://aitor.alienflow.space",
    );
  });

  it("`inline` y `eval` se registran como el marcador que son", () => {
    // Ninguno tiene autoridad, y son justo lo que dice si falta 'unsafe-inline'
    // o 'unsafe-eval' en la política.
    expect(bloqueado("inline")).toBe("inline");
    expect(bloqueado("eval")).toBe("eval");
  });

  it("un `data:` se registra tal cual, con el tope de campo", () => {
    // El payload no es un secreto, pero tampoco puede llenar la línea: el tope
    // de `pick` lo corta a 512 caracteres.
    const corto = "data:image/png;base64,iVBORw0KGgo";

    expect(bloqueado(corto)).toBe(corto);
    expect(bloqueado("data:image/png;base64," + "A".repeat(1000))).toHaveLength(512);
  });

  it("un `blob:` se registra tal cual, con el origen que lo creó", () => {
    const valor = "blob:https://aitor.alienflow.space/9f0c1e02-1a2b";

    expect(bloqueado(valor)).toBe(valor);
  });

  it("lo que no es URL ni marcador se registra tal cual", () => {
    // Sin autoridad ni marcador no hay origen que recortar, y esconderlo
    // perdería la pista de qué está bloqueado.
    expect(bloqueado("cdn.example")).toBe("cdn.example");
  });
});
