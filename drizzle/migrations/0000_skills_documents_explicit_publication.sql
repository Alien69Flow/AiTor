ALTER TABLE public.skills_documents
  ADD COLUMN is_public boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.skills_documents.is_public IS
  'Explicit publication flag: documents are private unless a trusted service publishes them.';

GRANT SELECT ON public.skills_documents TO anon, authenticated;
GRANT ALL ON public.skills_documents TO service_role;
ALTER TABLE public.skills_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read skills_documents" ON public.skills_documents;
CREATE POLICY "Read explicitly published skills documents"
  ON public.skills_documents
  FOR SELECT
  TO anon, authenticated
  USING (is_public = true);