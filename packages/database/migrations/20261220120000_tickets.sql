-- Sistema de tickets (docs/decisions/tickets.md).
-- ticket_types: tipos configurados pelo site; o bot só lê.
-- ticket_panels: marca quais mensagens de Mensagens são painéis de ticket (aba Painel); só o site.
-- ticket_counters: numeração por tipo; só o bot.
-- tickets: tickets abertos e fechados; o bot escreve e o site só lê (aba Monitoramento).
-- Mesmo padrão de isolamento das migrations anteriores: RLS forçada, uma policy por operação, grants explícitos.
SET LOCAL ROLE kuruttina_owner;

CREATE TABLE bot_private.ticket_types (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 45 AND name !~ '[[:cntrl:]]' AND name = btrim(name)),
  enabled boolean NOT NULL DEFAULT true,
  -- channel: canal novo na categoria parent_id; thread: tópico privado no canal de texto parent_id.
  mode text NOT NULL CHECK (mode IN ('channel', 'thread')),
  parent_id text NOT NULL CHECK (parent_id ~ '^[1-9][0-9]{16,19}$' AND parent_id::numeric <= 18446744073709551615),
  staff_role_ids text[] NOT NULL CHECK (
    cardinality(staff_role_ids) BETWEEN 1 AND 10
    AND array_to_string(staff_role_ids, ',') ~ '^[1-9][0-9]{16,19}(,[1-9][0-9]{16,19}){0,9}$'
  ),
  -- Padrão do nome do canal; {numero} é obrigatório (nome único). O resto é validado pela aplicação.
  name_pattern text NOT NULL CHECK (char_length(name_pattern) BETWEEN 1 AND 90 AND strpos(name_pattern, '{numero}') > 0),
  max_open_per_user smallint NOT NULL DEFAULT 1 CHECK (max_open_per_user BETWEEN 1 AND 5),
  -- As cinco mensagens do tipo (modelo pronto, mensagem existente ou personalizada), validadas pela aplicação.
  messages jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(messages) = 'object' AND octet_length(messages::text) <= 98304),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL CHECK (created_by ~ '^[1-9][0-9]{16,19}$' AND created_by::numeric <= 18446744073709551615),
  updated_by text NOT NULL CHECK (updated_by ~ '^[1-9][0-9]{16,19}$' AND updated_by::numeric <= 18446744073709551615),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, name),
  UNIQUE (id, guild_id)
);

ALTER TABLE bot_private.ticket_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.ticket_types FORCE ROW LEVEL SECURITY;
CREATE POLICY ticket_types_admin ON bot_private.ticket_types TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY ticket_types_select ON bot_private.ticket_types FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_types_insert ON bot_private.ticket_types FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_types_update ON bot_private.ticket_types FOR UPDATE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_types_delete ON bot_private.ticket_types FOR DELETE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_types_bot_select ON bot_private.ticket_types FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));

-- Cota: no máximo 25 tipos por servidor (limite de opções de um menu de seleção).
CREATE FUNCTION bot_private.enforce_ticket_type_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  type_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':ticket_types'));
  SELECT count(*) INTO type_count FROM bot_private.ticket_types WHERE guild_id = NEW.guild_id;
  IF type_count >= 25 THEN
    RAISE EXCEPTION 'ticket_types_quota_exceeded: guild % already has % ticket types', NEW.guild_id, type_count
      USING ERRCODE = 'KT013';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_ticket_type_quota() FROM PUBLIC;
CREATE TRIGGER ticket_types_quota BEFORE INSERT ON bot_private.ticket_types
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_ticket_type_quota();

CREATE FUNCTION bot_private.touch_ticket_type() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.touch_ticket_type() FROM PUBLIC;
CREATE TRIGGER ticket_types_touch BEFORE UPDATE ON bot_private.ticket_types
  FOR EACH ROW EXECUTE FUNCTION bot_private.touch_ticket_type();

-- Painéis de ticket: mensagens normais de Mensagens marcadas para aparecer na aba Painel.
-- A chave estrangeira composta impede apontar para a mensagem de outro servidor; apagar a mensagem tira a marca.
ALTER TABLE bot_private.message_templates ADD CONSTRAINT message_templates_id_guild_id_key UNIQUE (id, guild_id);
CREATE TABLE bot_private.ticket_panels (
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  template_id bigint NOT NULL,
  created_by text NOT NULL CHECK (created_by ~ '^[1-9][0-9]{16,19}$' AND created_by::numeric <= 18446744073709551615),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, template_id),
  FOREIGN KEY (template_id, guild_id) REFERENCES bot_private.message_templates (id, guild_id) ON DELETE CASCADE
);

ALTER TABLE bot_private.ticket_panels ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.ticket_panels FORCE ROW LEVEL SECURITY;
CREATE POLICY ticket_panels_admin ON bot_private.ticket_panels TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY ticket_panels_select ON bot_private.ticket_panels FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_panels_insert ON bot_private.ticket_panels FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_panels_delete ON bot_private.ticket_panels FOR DELETE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));

-- Numeração por tipo: o bot incrementa com um UPSERT atômico. Número de abertura que falhou não volta.
CREATE TABLE bot_private.ticket_counters (
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  type_id bigint NOT NULL,
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number BETWEEN 0 AND 999999),
  PRIMARY KEY (guild_id, type_id),
  FOREIGN KEY (type_id, guild_id) REFERENCES bot_private.ticket_types (id, guild_id) ON DELETE CASCADE
);

ALTER TABLE bot_private.ticket_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.ticket_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY ticket_counters_admin ON bot_private.ticket_counters TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY ticket_counters_bot_select ON bot_private.ticket_counters FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_counters_bot_insert ON bot_private.ticket_counters FOR INSERT TO kuruttina_bot
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY ticket_counters_bot_update ON bot_private.ticket_counters FOR UPDATE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));

-- Tickets. O motivo do fechamento não é guardado: vai só no log e na mensagem do ticket.
CREATE TABLE bot_private.tickets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Vira nulo se o tipo for apagado; type_name guarda o nome para o monitoramento e os logs.
  type_id bigint NULL REFERENCES bot_private.ticket_types (id) ON DELETE SET NULL,
  type_name text NOT NULL CHECK (char_length(type_name) BETWEEN 1 AND 45),
  number integer NOT NULL CHECK (number BETWEEN 1 AND 999999),
  mode text NOT NULL CHECK (mode IN ('channel', 'thread')),
  -- Nulo só enquanto o canal está sendo criado (status opening).
  channel_id text NULL UNIQUE CHECK (channel_id IS NULL OR (channel_id ~ '^[1-9][0-9]{16,19}$' AND channel_id::numeric <= 18446744073709551615)),
  channel_name text NULL CHECK (channel_name IS NULL OR char_length(channel_name) BETWEEN 1 AND 100),
  opener_id text NOT NULL CHECK (opener_id ~ '^[1-9][0-9]{16,19}$' AND opener_id::numeric <= 18446744073709551615),
  claimed_by text NULL CHECK (claimed_by IS NULL OR (claimed_by ~ '^[1-9][0-9]{16,19}$' AND claimed_by::numeric <= 18446744073709551615)),
  status text NOT NULL CHECK (status IN ('opening', 'open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz NULL,
  closed_by text NULL CHECK (closed_by IS NULL OR (closed_by ~ '^[1-9][0-9]{16,19}$' AND closed_by::numeric <= 18446744073709551615)),
  CONSTRAINT tickets_open_has_channel CHECK (status = 'opening' OR channel_id IS NOT NULL),
  CONSTRAINT tickets_closed_fields CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE INDEX tickets_guild_opener_idx ON bot_private.tickets (guild_id, opener_id, type_id) WHERE status IN ('opening', 'open');
CREATE INDEX tickets_guild_created_idx ON bot_private.tickets (guild_id, created_at DESC, id DESC);

ALTER TABLE bot_private.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tickets_admin ON bot_private.tickets TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY tickets_bot_select ON bot_private.tickets FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_insert ON bot_private.tickets FOR INSERT TO kuruttina_bot
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_update ON bot_private.tickets FOR UPDATE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_delete ON bot_private.tickets FOR DELETE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));
-- O site só lê, para a aba Monitoramento.
CREATE POLICY tickets_site_select ON bot_private.tickets FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.ticket_types TO kuruttina_site;
GRANT SELECT ON bot_private.ticket_types TO kuruttina_bot;
GRANT SELECT, INSERT, DELETE ON bot_private.ticket_panels TO kuruttina_site;
GRANT SELECT, INSERT, UPDATE ON bot_private.ticket_counters TO kuruttina_bot;
GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.tickets TO kuruttina_bot;
GRANT SELECT ON bot_private.tickets TO kuruttina_site;
RESET ROLE;

DO $migration$
DECLARE api_role text;
DECLARE table_name text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      FOREACH table_name IN ARRAY ARRAY['ticket_types', 'ticket_panels', 'ticket_counters', 'tickets'] LOOP
        EXECUTE format('REVOKE ALL ON bot_private.%I FROM %I', table_name, api_role);
      END LOOP;
    END IF;
  END LOOP;
END
$migration$;
