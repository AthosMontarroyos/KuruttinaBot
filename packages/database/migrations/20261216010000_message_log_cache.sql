-- Cópia das mensagens para o log de mensagem apagada (e editada) ter texto e autor depois de um reinício do bot
-- ou fora do cache de memória (decisão de 16 de dezembro de 2026, docs/decisions/server-logs.md).
-- Guarda o mínimo: servidor, canal, ID e horário da mensagem em claro (para achar, cortar e vencer a linha) e
-- um bloco cifrado pelo bot (AES-256-GCM, chave fora do banco) com autor, texto e a mensagem respondida.
-- Sem a chave, o banco e um dump não leem o conteúdo.
-- Retenção: 28 dias desde a mensagem e até 2000 por canal; o bot corta o canal a cada gravação e chama a
-- limpeza abaixo de hora em hora. A linha some também quando o log da exclusão sai.
-- Só o bot lê e grava (RLS forçada, por servidor); o site não recebe grant.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.message_log_cache (
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  channel_id text NOT NULL CHECK (channel_id ~ '^[1-9][0-9]{16,19}$' AND channel_id::numeric <= 18446744073709551615),
  message_id text NOT NULL CHECK (message_id ~ '^[1-9][0-9]{16,19}$' AND message_id::numeric <= 18446744073709551615),
  -- Horário da mensagem no Discord; a retenção conta a partir dele.
  created_at timestamptz NOT NULL,
  -- Versão (1 byte) + nonce (12) + tag (16) + texto cifrado. O teto cobre 4000 caracteres de 4 bytes e os IDs.
  payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 30 AND 20000),
  PRIMARY KEY (guild_id, message_id)
);
-- Corte de 2000 por canal (mais novas primeiro) e limpeza ao apagar o canal.
CREATE INDEX message_log_cache_channel ON bot_private.message_log_cache (guild_id, channel_id, created_at DESC);
-- Vencimento de 28 dias.
CREATE INDEX message_log_cache_created_at ON bot_private.message_log_cache (created_at);

ALTER TABLE bot_private.message_log_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.message_log_cache FORCE ROW LEVEL SECURITY;
CREATE POLICY message_log_cache_admin ON bot_private.message_log_cache TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY message_log_cache_bot_select ON bot_private.message_log_cache FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY message_log_cache_bot_insert ON bot_private.message_log_cache FOR INSERT TO kuruttina_bot
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY message_log_cache_bot_update ON bot_private.message_log_cache FOR UPDATE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY message_log_cache_bot_delete ON bot_private.message_log_cache FOR DELETE TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.message_log_cache TO kuruttina_bot;

-- Limpeza de todos os servidores numa chamada: apaga o que passou de 28 dias e, com a lista, o que é de servidor
-- fora dela (log de mensagem apagada desligado ou bot fora do servidor). Lista NULL: só o vencimento.
-- SECURITY DEFINER de kuruttina_owner (NOLOGIN) porque a RLS do bot só alcança um servidor por vez.
-- O prazo fica aqui, não vem de quem chama. Devolve só quantas linhas saíram.
CREATE FUNCTION bot_private.prune_message_log_cache(p_keep_guilds text[]) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog AS $$
DECLARE
  expired integer;
  dropped integer := 0;
BEGIN
  DELETE FROM bot_private.message_log_cache WHERE created_at < now() - interval '28 days';
  GET DIAGNOSTICS expired = ROW_COUNT;
  IF p_keep_guilds IS NOT NULL THEN
    DELETE FROM bot_private.message_log_cache WHERE NOT (guild_id = ANY (p_keep_guilds));
    GET DIAGNOSTICS dropped = ROW_COUNT;
  END IF;
  RETURN expired + dropped;
END;
$$;
REVOKE ALL ON FUNCTION bot_private.prune_message_log_cache(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_private.prune_message_log_cache(text[]) TO kuruttina_bot;
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  EXECUTE 'REVOKE ALL ON bot_private.message_log_cache FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON bot_private.message_log_cache FROM kuruttina_site';
  EXECUTE 'REVOKE ALL ON FUNCTION bot_private.prune_message_log_cache(text[]) FROM kuruttina_site';
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.message_log_cache FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON FUNCTION bot_private.prune_message_log_cache(text[]) FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
