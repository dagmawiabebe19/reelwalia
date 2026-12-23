-- ---------------------------------------------------------------------------
-- 042: Security hardening.  APPLY MANUALLY in the Platform SQL Editor.
-- Deploy the matching app code FIRST (submit form, chat and series page), or
-- those pages will break. Safe to run more than once.
-- ---------------------------------------------------------------------------
BEGIN;

-- 1. series.caption_glossary holds plot spoilers. Hide it from public keys.
REVOKE SELECT ON public.series FROM anon, authenticated;
DO $$
DECLARE cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'series'
     AND column_name <> 'caption_glossary';
  EXECUTE format('GRANT SELECT (%s) ON public.series TO anon, authenticated', cols);
END $$;

-- 2. Character and world bibles are read by the server only.
DROP POLICY IF EXISTS character_bible_select_authenticated ON public.character_bible;
DROP POLICY IF EXISTS world_bible_select_authenticated ON public.world_bible;
REVOKE ALL ON public.character_bible, public.world_bible FROM anon, authenticated;

-- 3. Submissions go through the site's form, which validates and rate limits.
DROP POLICY IF EXISTS "public can submit" ON public.creator_submissions;
DROP POLICY IF EXISTS "anyone can submit" ON public.submissions;
REVOKE ALL ON public.creator_submissions, public.submissions, public."ReelWalia Users",
  public.episode_captions FROM anon, authenticated;

-- 4. Give public keys only what the app uses. Row rules already block the rest;
--    this is the second lock if a rule is ever written wrongly.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.series, public.episodes, public.subscriptions FROM anon, authenticated;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.watch_history, public.watchlist, public.commercial_inquiries FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER
  ON public.watch_history, public.watchlist, public.commercial_inquiries, public.commercials
  FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.commercials FROM anon;

-- 5. Trigger functions are not meant to be called directly.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.set_updated_at() SET search_path = '';

-- 6. New tables and functions start private. A migration that needs browser
--    access must now GRANT it explicitly.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

COMMIT;
