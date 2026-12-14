-- Categorias para organizar os grupos de cargos no painel. Uma categoria é só uma pasta
-- (metadado do app): não altera o que o grupo contém nem o que o bot lê dos cargos.
-- Só o site administra; o bot não recebe grant, como em message_template_folders
-- (20261028115559_message_template_folders.sql). Mesmo padrão de isolamento de
-- 20261030120000_role_groups.sql: RLS forçada, uma policy por operação, grants explícitos.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.role_group_categories (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Nome de exibição: sem espaços nas pontas, 1 a 50 caracteres.
  name text NOT NULL CHECK (btrim(name) = name AND length(name) BETWEEN 1 AND 50),
  -- Ordem manual no painel (0 a 24, dentro do limite de 25 categorias). Empates desempatam por id.
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 24),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, name)
);
-- Consulta justificadora: listar as categorias de um servidor na ordem manual (UNIQUE guild_id,name não cobre a ordenação).
CREATE INDEX role_group_categories_guild_position_idx ON bot_private.role_group_categories (guild_id, position, id);

ALTER TABLE bot_private.role_group_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.role_group_categories FORCE ROW LEVEL SECURITY;
CREATE POLICY role_group_categories_admin ON bot_private.role_group_categories TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY role_group_categories_select ON bot_private.role_group_categories FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_group_categories_insert ON bot_private.role_group_categories FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_group_categories_update ON bot_private.role_group_categories FOR UPDATE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true)) WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_group_categories_delete ON bot_private.role_group_categories FOR DELETE TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));

-- Cota: no máximo 25 categorias por servidor. A categoria nova entra no fim da ordem manual
-- (position = quantidade atual); a aplicação recompacta as posições ao apagar.
CREATE FUNCTION bot_private.enforce_role_group_category_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  category_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':role_group_categories'));
  SELECT count(*) INTO category_count FROM bot_private.role_group_categories WHERE guild_id = NEW.guild_id;
  IF category_count >= 25 THEN
    RAISE EXCEPTION 'role_group_categories_quota_exceeded: guild % already has % categories', NEW.guild_id, category_count
      USING ERRCODE = 'KT009';
  END IF;
  NEW.position := category_count;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_role_group_category_quota() FROM PUBLIC;
CREATE TRIGGER role_group_categories_quota BEFORE INSERT ON bot_private.role_group_categories
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_role_group_category_quota();

GRANT SELECT, INSERT, UPDATE, DELETE ON bot_private.role_group_categories TO kuruttina_site;
GRANT USAGE ON SEQUENCE bot_private.role_group_categories_id_seq TO kuruttina_site;

-- Cada grupo pode pertencer a uma categoria do MESMO servidor. Apagar a categoria só solta os grupos (nunca os apaga).
ALTER TABLE bot_private.role_groups
  ADD COLUMN category_id bigint REFERENCES bot_private.role_group_categories(id) ON DELETE SET NULL;
-- Índice da FK: o ON DELETE SET NULL e a listagem por categoria filtram por category_id.
CREATE INDEX role_groups_category_id_idx ON bot_private.role_groups (category_id);

-- A FK sozinha não garante que a categoria é do mesmo servidor do grupo (RLS não cruza tabelas).
-- Trigger fecha a brecha no banco, como enforce_template_folder_guild.
CREATE FUNCTION bot_private.enforce_role_group_category_guild() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  category_guild_id text;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT guild_id INTO category_guild_id FROM bot_private.role_group_categories WHERE id = NEW.category_id;
  IF category_guild_id IS NULL OR category_guild_id != NEW.guild_id THEN
    RAISE EXCEPTION 'role_group_category_guild_mismatch: category % does not belong to guild %', NEW.category_id, NEW.guild_id
      USING ERRCODE = 'KT010';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_role_group_category_guild() FROM PUBLIC;
CREATE TRIGGER role_groups_category_guild BEFORE INSERT OR UPDATE OF category_id ON bot_private.role_groups
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_role_group_category_guild();
RESET ROLE;

-- Supabase pode instalar grants padrão para roles de API; revoga explicitamente, como nas migrations anteriores.
DO $migration$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.role_group_categories FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
