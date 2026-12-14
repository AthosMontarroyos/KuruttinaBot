-- Sessões de login do site, para o login sobreviver a deploy e reinício do contêiner.
-- Antes ficavam só na memória do processo (production) ou num arquivo dentro do contêiner (development).
-- Guarda só o hash SHA-256 do token do cookie, nunca o token nem o access token do Discord.
-- Só o site lê e grava; o bot não recebe grant. Não há contexto de servidor: a sessão é do usuário,
-- e o site a acha pelo hash. RLS forçada mesmo assim, com uma policy por operação, como nas outras tabelas.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.site_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id text NOT NULL CHECK (user_id ~ '^[1-9][0-9]{16,19}$' AND user_id::numeric <= 18446744073709551615),
  user_label text NOT NULL CHECK (char_length(user_label) BETWEEN 1 AND 64),
  avatar_url text NULL CHECK (avatar_url IS NULL OR (avatar_url LIKE 'https://cdn.discordapp.com/%' AND char_length(avatar_url) <= 256)),
  -- Servidores que o usuário administra, como o site os mostra (id, nome, ícone, banner, membros); até 200.
  guilds jsonb NOT NULL CHECK (jsonb_typeof(guilds) = 'array' AND jsonb_array_length(guilds) <= 200),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  -- Mesmo teto do código: no máximo 14 dias desde o login.
  CONSTRAINT site_sessions_lifetime CHECK (expires_at > created_at AND expires_at <= created_at + interval '14 days')
);
CREATE INDEX site_sessions_expires_at ON bot_private.site_sessions (expires_at);

ALTER TABLE bot_private.site_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.site_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY site_sessions_admin ON bot_private.site_sessions TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY site_sessions_select ON bot_private.site_sessions FOR SELECT TO kuruttina_site USING (true);
CREATE POLICY site_sessions_insert ON bot_private.site_sessions FOR INSERT TO kuruttina_site WITH CHECK (true);
CREATE POLICY site_sessions_update ON bot_private.site_sessions FOR UPDATE TO kuruttina_site USING (true) WITH CHECK (true);
CREATE POLICY site_sessions_delete ON bot_private.site_sessions FOR DELETE TO kuruttina_site USING (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.site_sessions TO kuruttina_site;
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  EXECUTE 'REVOKE ALL ON bot_private.site_sessions FROM PUBLIC';
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.site_sessions FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
