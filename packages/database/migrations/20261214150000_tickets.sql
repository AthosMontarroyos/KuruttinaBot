-- Sistema de tickets (docs/decisions/tickets.md). Três tabelas em bot_private, mesmo isolamento das
-- anteriores: RLS forçada, uma policy por operação, grants explícitos por role.
--   ticket_types    tipos de ticket por servidor. O site grava; o bot só lê.
--   tickets         um registro por ticket. O BOT grava (primeira tabela em que isso acontece, aprovada no
--                   ADR); o site só lê e apaga o histórico ao remover um tipo.
--   ticket_counters último número usado por servidor, para a numeração sequencial não depender de linhas
--                   que podem ser apagadas. Só o bot usa.
SET LOCAL ROLE kuruttina_owner;

CREATE TABLE bot_private.ticket_types (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Nome mostrado no painel e nos botões. As funções de botão e menu apontam para o id, nunca para o nome.
  name text NOT NULL CHECK (btrim(name) = name AND length(name) BETWEEN 1 AND 50),
  -- Onde o ticket é criado: um canal novo numa categoria ou um tópico privado num canal de texto.
  mode text NOT NULL CHECK (mode IN ('channel', 'thread')),
  -- Categoria (modo canal) ou canal de texto pai (modo tópico). A aplicação confere o tipo do canal.
  destination_id text NOT NULL CHECK (destination_id ~ '^[1-9][0-9]{16,19}$' AND destination_id::numeric <= 18446744073709551615),
  -- Padrão do nome do canal ou tópico, com variáveis de ticket; a aplicação valida as variáveis.
  name_pattern text NOT NULL DEFAULT 'ticket-{ticket.number}' CHECK (length(name_pattern) BETWEEN 1 AND 100),
  -- Cargos que atendem o ticket e cargos mencionados ao abrir, na ordem escolhida. No máximo 25 cada.
  staff_role_ids text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(staff_role_ids) <= 25
    AND (cardinality(staff_role_ids) = 0 OR array_to_string(staff_role_ids, ',') ~ '^[1-9][0-9]{16,19}(,[1-9][0-9]{16,19}){0,24}$')
  ),
  ping_role_ids text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(ping_role_ids) <= 25
    AND (cardinality(ping_role_ids) = 0 OR array_to_string(ping_role_ids, ',') ~ '^[1-9][0-9]{16,19}(,[1-9][0-9]{16,19}){0,24}$')
  ),
  -- Tickets abertos ao mesmo tempo, por pessoa e por tipo.
  max_open_per_user smallint NOT NULL DEFAULT 1 CHECK (max_open_per_user BETWEEN 1 AND 10),
  -- Mensagens que o bot envia sozinho, por nome de modelo (mesmo formato de message_templates.name). Sem chave
  -- estrangeira: como nas funções de botão, um modelo apagado é tratado em tempo de execução. Nulo = ainda não escolhido.
  open_template text CHECK (open_template ~ '^[a-z0-9_-]{1,32}$'),
  closed_template text CHECK (closed_template ~ '^[a-z0-9_-]{1,32}$'),
  deleting_template text CHECK (deleting_template ~ '^[a-z0-9_-]{1,32}$'),
  -- Transcript da conversa, enviado como arquivo ao canal escolhido: texto simples ou página HTML.
  transcript_enabled boolean NOT NULL DEFAULT false,
  transcript_channel_id text CHECK (transcript_channel_id ~ '^[1-9][0-9]{16,19}$' AND transcript_channel_id::numeric <= 18446744073709551615),
  transcript_format text NOT NULL DEFAULT 'txt' CHECK (transcript_format IN ('txt', 'html')),
  -- Canal opcional de registro de aberturas, fechamentos e exclusões.
  log_channel_id text CHECK (log_channel_id ~ '^[1-9][0-9]{16,19}$' AND log_channel_id::numeric <= 18446744073709551615),
  -- Concorrência otimista: UPDATE exige a versão atual e incrementa (como em custom_buttons).
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL CHECK (created_by ~ '^[1-9][0-9]{16,19}$' AND created_by::numeric <= 18446744073709551615),
  updated_by text NOT NULL CHECK (updated_by ~ '^[1-9][0-9]{16,19}$' AND updated_by::numeric <= 18446744073709551615),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, name),
  -- Alvo da FK composta de tickets: o ticket fica no mesmo servidor do tipo.
  UNIQUE (id, guild_id),
  -- Transcript ligado exige o canal: o envio nunca fica habilitado sem destino.
  CONSTRAINT ticket_types_transcript_channel CHECK (NOT transcript_enabled OR transcript_channel_id IS NOT NULL)
);

CREATE TABLE bot_private.tickets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- RESTRICT: um tipo com tickets em andamento não é apagado. O histórico apagado sai junto na remoção do tipo.
  type_id bigint NOT NULL,
  -- Número sequencial por servidor, mostrado como #0042. Vem de ticket_counters e nunca se repete.
  number integer NOT NULL CHECK (number >= 1),
  -- Canal ou tópico do ticket. Nulo só enquanto o ticket está sendo aberto (state = 'opening').
  channel_id text CHECK (channel_id ~ '^[1-9][0-9]{16,19}$' AND channel_id::numeric <= 18446744073709551615),
  opener_id text NOT NULL CHECK (opener_id ~ '^[1-9][0-9]{16,19}$' AND opener_id::numeric <= 18446744073709551615),
  -- opening: vaga reservada, o canal ainda não existe (a chamada ao Discord fica fora da transação).
  -- open / closed / deleted: ciclo de vida. Transições valem só pelo UPDATE condicional do repositório.
  state text NOT NULL DEFAULT 'opening' CHECK (state IN ('opening', 'open', 'closed', 'deleted')),
  closed_by text CHECK (closed_by ~ '^[1-9][0-9]{16,19}$' AND closed_by::numeric <= 18446744073709551615),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, number),
  UNIQUE (guild_id, channel_id),
  FOREIGN KEY (type_id, guild_id) REFERENCES bot_private.ticket_types (id, guild_id) ON DELETE RESTRICT,
  CONSTRAINT tickets_open_has_channel CHECK (state = 'opening' OR channel_id IS NOT NULL),
  CONSTRAINT tickets_closed_has_closer CHECK (state <> 'closed' OR (closed_by IS NOT NULL AND closed_at IS NOT NULL))
);
-- Limite por pessoa e por tipo: conta os tickets em andamento de quem abre (consulta de reserve).
CREATE INDEX tickets_opener_active_idx ON bot_private.tickets (guild_id, opener_id, type_id) WHERE state IN ('opening', 'open');
-- Remover um tipo confere os tickets dele (FK sem índice faria varredura da tabela).
CREATE INDEX tickets_type_idx ON bot_private.tickets (guild_id, type_id);

CREATE TABLE bot_private.ticket_counters (
  guild_id text PRIMARY KEY CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0)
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
-- O bot lê os tipos do próprio servidor, mas nunca os altera.
CREATE POLICY ticket_types_bot_select ON bot_private.ticket_types FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));

ALTER TABLE bot_private.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tickets_admin ON bot_private.tickets TO kuruttina_owner USING (true) WITH CHECK (true);
-- O bot é o escritor dos tickets: lê, abre e muda de estado. Só apaga reservas ('opening') que não viraram canal.
CREATE POLICY tickets_bot_select ON bot_private.tickets FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_insert ON bot_private.tickets FOR INSERT TO kuruttina_bot
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_update ON bot_private.tickets FOR UPDATE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_bot_delete ON bot_private.tickets FOR DELETE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true) AND state = 'opening');
-- O site lê os tickets do servidor. Só apaga o histórico de tickets já apagados e reservas abandonadas há mais
-- de 2 minutos, que impediriam remover um tipo.
CREATE POLICY tickets_site_select ON bot_private.tickets FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY tickets_site_delete ON bot_private.tickets FOR DELETE TO kuruttina_site
  USING (
    guild_id = current_setting('app.guild_id', true)
    AND (state = 'deleted' OR (state = 'opening' AND created_at < now() - interval '2 minutes'))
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

-- Cota: no máximo 25 tipos por servidor (cabem todos num único menu de seleção). Mesmo padrão de enforce_custom_button_quota.
CREATE FUNCTION bot_private.enforce_ticket_type_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  type_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':ticket_types'));
  SELECT count(*) INTO type_count FROM bot_private.ticket_types WHERE guild_id = NEW.guild_id;
  IF type_count >= 25 THEN
    RAISE EXCEPTION 'ticket_types_quota_exceeded: guild % already has % ticket types', NEW.guild_id, type_count
      USING ERRCODE = 'KT009';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_ticket_type_quota() FROM PUBLIC;
CREATE TRIGGER ticket_types_quota BEFORE INSERT ON bot_private.ticket_types
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_ticket_type_quota();

-- updated_at automático; version fica a cargo da aplicação.
CREATE FUNCTION bot_private.touch_ticket() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.touch_ticket() FROM PUBLIC;
CREATE TRIGGER ticket_types_touch BEFORE UPDATE ON bot_private.ticket_types
  FOR EACH ROW EXECUTE FUNCTION bot_private.touch_ticket();
CREATE TRIGGER tickets_touch BEFORE UPDATE ON bot_private.tickets
  FOR EACH ROW EXECUTE FUNCTION bot_private.touch_ticket();

GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.ticket_types TO kuruttina_site;
GRANT SELECT ON bot_private.ticket_types TO kuruttina_bot;
GRANT SELECT, DELETE ON bot_private.tickets TO kuruttina_site;
GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.tickets TO kuruttina_bot;
GRANT SELECT, INSERT, UPDATE ON bot_private.ticket_counters TO kuruttina_bot;
GRANT USAGE ON SEQUENCE bot_private.ticket_types_id_seq TO kuruttina_site;
GRANT USAGE ON SEQUENCE bot_private.tickets_id_seq TO kuruttina_bot;
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.ticket_types, bot_private.tickets, bot_private.ticket_counters FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
