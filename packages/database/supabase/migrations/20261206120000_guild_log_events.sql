-- Configuração dos logs do servidor: um registro por evento de log e por servidor.
-- O site configura (ligar e desligar, canal de destino) e grava; o bot apenas lê.
-- A chave do evento (`member.join`, `voice.forced_leave`...) é definida no código do bot;
-- o banco só garante o formato, para a lista de eventos poder crescer sem migration.
-- Não guarda o histórico dos eventos: o log é postado no Discord e não persiste aqui.
-- Mesmo padrão de isolamento de 20261101120000_member_event_messages.sql: RLS forçada,
-- uma policy por operação, grants explícitos por role e sem DELETE para o site.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.guild_log_events (
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Categoria e evento em minúsculas, separados por ponto: `message.delete_by_moderator`.
  event_key text NOT NULL CHECK (event_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' AND char_length(event_key) <= 64),
  enabled boolean NOT NULL DEFAULT false,
  -- Canal de destino. Ligado exige canal: o log nunca fica habilitado sem destino.
  channel_id text NULL CHECK (channel_id IS NULL OR (channel_id ~ '^[1-9][0-9]{16,19}$' AND channel_id::numeric <= 18446744073709551615)),
  -- Concorrência otimista: UPDATE exige a versão atual e incrementa (como em member_event_messages).
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL CHECK (created_by ~ '^[1-9][0-9]{16,19}$' AND created_by::numeric <= 18446744073709551615),
  updated_by text NOT NULL CHECK (updated_by ~ '^[1-9][0-9]{16,19}$' AND updated_by::numeric <= 18446744073709551615),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, event_key),
  CONSTRAINT guild_log_events_enabled_channel CHECK (NOT enabled OR channel_id IS NOT NULL)
);

ALTER TABLE bot_private.guild_log_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.guild_log_events FORCE ROW LEVEL SECURITY;
CREATE POLICY guild_log_events_admin ON bot_private.guild_log_events TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY guild_log_events_select ON bot_private.guild_log_events FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY guild_log_events_insert ON bot_private.guild_log_events FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY guild_log_events_update ON bot_private.guild_log_events FOR UPDATE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
-- Sem policy de DELETE: a configuração é editada, não apagada.
-- O bot lê a configuração do próprio servidor, mas nunca a altera.
CREATE POLICY guild_log_events_bot_select ON bot_private.guild_log_events FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));

-- updated_at automático; version fica a cargo da aplicação.
CREATE FUNCTION bot_private.touch_guild_log_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.touch_guild_log_event() FROM PUBLIC;
CREATE TRIGGER guild_log_events_touch BEFORE UPDATE ON bot_private.guild_log_events
  FOR EACH ROW EXECUTE FUNCTION bot_private.touch_guild_log_event();

GRANT SELECT, INSERT, UPDATE ON bot_private.guild_log_events TO kuruttina_site;
GRANT SELECT ON bot_private.guild_log_events TO kuruttina_bot;
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.guild_log_events FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
