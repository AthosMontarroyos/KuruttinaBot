-- Servidores que ligaram algum dos eventos de log pedidos, com canal de destino. O bot lê o modelo do
-- servidor de tempos em tempos só onde esses logs estão ligados; antes fazia uma consulta por servidor
-- a cada leitura, agora faz uma só (revisão v0.2.0, parte 1).
-- SECURITY DEFINER de kuruttina_owner (NOLOGIN) porque a RLS do bot só deixa ler o próprio servidor.
-- Devolve só o ID do servidor: nada de canal, versão ou quem configurou. Só leitura.
SET LOCAL ROLE kuruttina_owner;
CREATE FUNCTION bot_private.guilds_with_log_events(p_event_keys text[]) RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT DISTINCT guild_id
    FROM bot_private.guild_log_events
   WHERE enabled AND channel_id IS NOT NULL AND event_key = ANY (p_event_keys)
   ORDER BY guild_id;
$$;
REVOKE ALL ON FUNCTION bot_private.guilds_with_log_events(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_private.guilds_with_log_events(text[]) TO kuruttina_bot;
RESET ROLE;

DO $migration$
DECLARE api_role text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION bot_private.guilds_with_log_events(text[]) FROM kuruttina_site';
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION bot_private.guilds_with_log_events(text[]) FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
