-- Cargos entregues automaticamente a quem entra no servidor, uma configuração por alvo
-- (membro ou bot) e por servidor. O site configura e grava; o bot apenas lê.
-- Mesmo padrão de isolamento de 20261101120000_member_event_messages.sql: RLS forçada, uma policy
-- por operação, grants explícitos por role e sem DELETE para o site.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.auto_roles (
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Quem recebe os cargos: pessoas ou bots. Com a PK (guild_id, target), há uma configuração por alvo e servidor.
  target text NOT NULL CHECK (target IN ('member', 'bot')),
  enabled boolean NOT NULL DEFAULT false,
  -- Cargos entregues, na ordem escolhida no painel. No máximo 25, todos snowflakes; a ausência de repetição é conferida pela API.
  role_ids text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(role_ids) <= 25
    AND (cardinality(role_ids) = 0 OR array_to_string(role_ids, ',') ~ '^[1-9][0-9]{16,19}(,[1-9][0-9]{16,19}){0,24}$')
  ),
  -- Só vale para membros: espera a aceitação das regras do servidor (triagem) antes de entregar os cargos.
  wait_for_rules boolean NOT NULL DEFAULT true,
  -- Concorrência otimista: UPDATE exige a versão atual e incrementa (como em member_event_messages).
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL CHECK (created_by ~ '^[1-9][0-9]{16,19}$' AND created_by::numeric <= 18446744073709551615),
  updated_by text NOT NULL CHECK (updated_by ~ '^[1-9][0-9]{16,19}$' AND updated_by::numeric <= 18446744073709551615),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, target),
  -- Ligado exige ao menos um cargo: a entrega nunca fica habilitada sem o que entregar.
  CONSTRAINT auto_roles_enabled_roles CHECK (NOT enabled OR cardinality(role_ids) > 0)
);

ALTER TABLE bot_private.auto_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.auto_roles FORCE ROW LEVEL SECURITY;
CREATE POLICY auto_roles_admin ON bot_private.auto_roles TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY auto_roles_select ON bot_private.auto_roles FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY auto_roles_insert ON bot_private.auto_roles FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY auto_roles_update ON bot_private.auto_roles FOR UPDATE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
-- Sem policy de DELETE: a configuração é editada, não apagada.
-- O bot lê a configuração do próprio servidor, mas nunca a altera.
CREATE POLICY auto_roles_bot_select ON bot_private.auto_roles FOR SELECT TO kuruttina_bot
  USING (guild_id = current_setting('app.guild_id', true));

-- updated_at automático; version fica a cargo da aplicação.
CREATE FUNCTION bot_private.touch_auto_role() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.touch_auto_role() FROM PUBLIC;
CREATE TRIGGER auto_roles_touch BEFORE UPDATE ON bot_private.auto_roles
  FOR EACH ROW EXECUTE FUNCTION bot_private.touch_auto_role();

GRANT SELECT, INSERT, UPDATE ON bot_private.auto_roles TO kuruttina_site;
GRANT SELECT ON bot_private.auto_roles TO kuruttina_bot;
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.auto_roles FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
