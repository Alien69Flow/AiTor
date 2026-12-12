import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const publication = readFileSync(
  "drizzle/migrations/0000_skills_documents_explicit_publication.sql",
  "utf8",
);
const permissions = readFileSync(
  "drizzle/migrations/0001_skills_documents_client_read_only.sql",
  "utf8",
);

describe("knowledge document access", () => {
  it("keeps new documents private until explicitly published", () => {
    expect(publication).toMatch(/ADD COLUMN is_public boolean NOT NULL DEFAULT false;/);
  });

  it("replaces unrestricted reads with publication-scoped reads", () => {
    expect(publication).toContain('DROP POLICY IF EXISTS "Public can read skills_documents"');
    expect(publication).toMatch(/FOR SELECT\s+TO anon, authenticated\s+USING \(is_public = true\);/);
    expect(publication).not.toMatch(/USING\s*\(true\)/i);
  });

  it("prevents clients from publishing or changing documents", () => {
    expect(permissions).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER\s+ON TABLE public.skills_documents FROM anon, authenticated;/);
  });

  it("preserves trusted service management", () => {
    expect(publication).toContain("GRANT ALL ON public.skills_documents TO service_role;");
    expect(permissions).not.toMatch(/FROM[^;]*service_role/);
  });
});