-- Fila de importação de cargos pré-prontos (ver docs/decisions/role-presets.md): o site grava o pedido
-- com os cargos escolhidos; o bot, que tem permissão no Discord, cria os cargos e anota os IDs; por fim o
-- bot chama finish_role_preset_import, que cria a categoria e os grupos. O bot nunca recebe INSERT nas
-- tabelas de grupos: a única exceção ao "bot só lê" é essa função, de kuruttina_owner (NOLOGIN),
-- com search_path fixo e EXECUTE só para kuruttina_bot.
-- Mesmo padrão de isolamento de 20261028111604_message_deliveries.sql: RLS forçada, grants explícitos.
SET LOCAL ROLE kuruttina_owner;
CREATE TABLE bot_private.role_preset_imports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Categoria do catálogo (`cores`) e o nome com que ela vira categoria de grupos.
  category_key text NOT NULL CHECK (category_key ~ '^[a-z0-9-]{1,32}$'),
  category_name text NOT NULL CHECK (btrim(category_name) = category_name AND length(category_name) BETWEEN 1 AND 50),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'partial', 'failed')),
  requested_by text NOT NULL CHECK (requested_by ~ '^[1-9][0-9]{16,19}$' AND requested_by::numeric <= 18446744073709551615),
  -- Código estável, nunca a mensagem crua do Discord.
  error text CHECK (error IS NULL OR error ~ '^[a-z_]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (id, guild_id)
);
-- Consultas justificadoras: o bot varre os pedidos em aberto (status), o site lista os recentes do servidor.
CREATE INDEX role_preset_imports_open_idx ON bot_private.role_preset_imports (id) WHERE status IN ('pending', 'processing');
CREATE INDEX role_preset_imports_guild_idx ON bot_private.role_preset_imports (guild_id, id DESC);

CREATE TABLE bot_private.role_preset_import_items (
  import_id bigint NOT NULL,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  -- Ordem dentro do pedido (no máximo 100 cargos por pedido); também ordena os cargos dentro do grupo.
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 99),
  role_key text NOT NULL CHECK (role_key ~ '^[a-z0-9-]{3,64}$'),
  family_key text NOT NULL CHECK (family_key ~ '^[a-z0-9-]{1,32}$'),
  -- Nome da família = nome do grupo de cargos.
  family_name text NOT NULL CHECK (btrim(family_name) = family_name AND length(family_name) BETWEEN 1 AND 50),
  -- Nome e cor do cargo no Discord. Cor 0 é "sem cor" no Discord, por isso começa em 1.
  name text NOT NULL CHECK (btrim(name) = name AND length(name) BETWEEN 1 AND 100 AND left(name, 1) <> '@'),
  color integer NOT NULL CHECK (color BETWEEN 1 AND 16777215),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'created', 'failed')),
  discord_role_id text CHECK (discord_role_id IS NULL OR (discord_role_id ~ '^[1-9][0-9]{16,19}$' AND discord_role_id::numeric <= 18446744073709551615)),
  -- Já entrou em um grupo de cargos (preenchido por finish_role_preset_import).
  grouped boolean NOT NULL DEFAULT false,
  error text CHECK (error IS NULL OR error ~ '^[a-z_]{1,64}$'),
  PRIMARY KEY (import_id, role_key),
  UNIQUE (import_id, position),
  CHECK ((status = 'created') = (discord_role_id IS NOT NULL)),
  FOREIGN KEY (import_id, guild_id) REFERENCES bot_private.role_preset_imports (id, guild_id) ON DELETE CASCADE
);

ALTER TABLE bot_private.role_preset_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.role_preset_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY role_preset_imports_admin ON bot_private.role_preset_imports TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY role_preset_imports_site_select ON bot_private.role_preset_imports FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_preset_imports_site_insert ON bot_private.role_preset_imports FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
-- Bot: processo único e confiável, lê a fila inteira como em message_deliveries.
CREATE POLICY role_preset_imports_bot_select ON bot_private.role_preset_imports FOR SELECT TO kuruttina_bot USING (true);
CREATE POLICY role_preset_imports_bot_update ON bot_private.role_preset_imports FOR UPDATE TO kuruttina_bot
  USING (true) WITH CHECK (true);

ALTER TABLE bot_private.role_preset_import_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.role_preset_import_items FORCE ROW LEVEL SECURITY;
CREATE POLICY role_preset_import_items_admin ON bot_private.role_preset_import_items TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY role_preset_import_items_site_select ON bot_private.role_preset_import_items FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_preset_import_items_site_insert ON bot_private.role_preset_import_items FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
CREATE POLICY role_preset_import_items_bot_select ON bot_private.role_preset_import_items FOR SELECT TO kuruttina_bot USING (true);
CREATE POLICY role_preset_import_items_bot_update ON bot_private.role_preset_import_items FOR UPDATE TO kuruttina_bot
  USING (true) WITH CHECK (true);

-- Cota: no máximo 3 pedidos em aberto (pendentes ou em processamento) por servidor.
CREATE FUNCTION bot_private.enforce_role_preset_import_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  open_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':role_preset_imports'));
  SELECT count(*) INTO open_count FROM bot_private.role_preset_imports
    WHERE guild_id = NEW.guild_id AND status IN ('pending', 'processing');
  IF open_count >= 3 THEN
    RAISE EXCEPTION 'role_preset_imports_quota_exceeded: guild % already has % open', NEW.guild_id, open_count
      USING ERRCODE = 'KT011';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_role_preset_import_quota() FROM PUBLIC;
CREATE TRIGGER role_preset_imports_quota BEFORE INSERT ON bot_private.role_preset_imports
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_role_preset_import_quota();

-- Site: pede e acompanha. Bot: só muda o andamento (colunas listadas), nunca guild_id, nome, cor ou quem pediu.
GRANT SELECT, INSERT ON bot_private.role_preset_imports TO kuruttina_site;
GRANT SELECT, INSERT ON bot_private.role_preset_import_items TO kuruttina_site;
GRANT USAGE ON SEQUENCE bot_private.role_preset_imports_id_seq TO kuruttina_site;
GRANT SELECT ON bot_private.role_preset_imports TO kuruttina_bot;
GRANT SELECT ON bot_private.role_preset_import_items TO kuruttina_bot;
GRANT UPDATE (status, error, started_at, finished_at) ON bot_private.role_preset_imports TO kuruttina_bot;
GRANT UPDATE (status, discord_role_id, error) ON bot_private.role_preset_import_items TO kuruttina_bot;

-- Fecha o pedido: cria a categoria e os grupos com os cargos que o bot criou. SECURITY DEFINER de
-- kuruttina_owner (NOLOGIN); só toca o servidor do pedido e só lê os IDs gravados nele.
-- Idempotente: pode rodar de novo no mesmo pedido se o bot cair no meio (só acrescenta o que falta).
CREATE FUNCTION bot_private.finish_role_preset_import(p_import_id bigint) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog AS $$
DECLARE
  v_import bot_private.role_preset_imports%ROWTYPE;
  v_category_id bigint;
  v_family record;
  v_group_id bigint;
  v_existing boolean;
  v_count integer;
  v_added integer;
  v_created integer;
  v_failed integer;
  v_grouped integer;
  v_groups_created integer := 0;
  v_groups_updated integer := 0;
  v_status text;
BEGIN
  SELECT * INTO v_import FROM bot_private.role_preset_imports WHERE id = p_import_id AND status = 'processing' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role_preset_import_not_processing: %', p_import_id USING ERRCODE = 'KT012';
  END IF;

  -- O que o bot não chegou a tratar conta como falha, para o pedido não ficar aberto.
  UPDATE bot_private.role_preset_import_items SET status = 'failed', error = 'interrupted'
    WHERE import_id = p_import_id AND status = 'pending';

  IF EXISTS (SELECT 1 FROM bot_private.role_preset_import_items WHERE import_id = p_import_id AND status = 'created') THEN
    SELECT category.id INTO v_category_id FROM bot_private.role_group_categories AS category
      WHERE category.guild_id = v_import.guild_id AND category.name = v_import.category_name;
    IF v_category_id IS NULL THEN
      BEGIN
        INSERT INTO bot_private.role_group_categories (guild_id, name, position)
          VALUES (v_import.guild_id, v_import.category_name, 0) RETURNING id INTO v_category_id;
      EXCEPTION WHEN SQLSTATE 'KT009' THEN
        -- Servidor já no limite de categorias: os grupos ficam sem categoria.
        v_category_id := NULL;
      END;
    END IF;

    FOR v_family IN
      SELECT item.family_name, min(item.position) AS first_position
        FROM bot_private.role_preset_import_items AS item
        WHERE item.import_id = p_import_id AND item.status = 'created'
        GROUP BY item.family_name ORDER BY min(item.position)
    LOOP
      v_group_id := NULL;
      SELECT grp.id INTO v_group_id FROM bot_private.role_groups AS grp
        WHERE grp.guild_id = v_import.guild_id AND grp.name = v_family.family_name;
      v_existing := v_group_id IS NOT NULL;
      IF NOT v_existing THEN
        BEGIN
          INSERT INTO bot_private.role_groups (guild_id, name, category_id, created_by, updated_by)
            VALUES (v_import.guild_id, v_family.family_name, v_category_id, v_import.requested_by, v_import.requested_by)
            RETURNING id INTO v_group_id;
          v_groups_created := v_groups_created + 1;
        EXCEPTION WHEN SQLSTATE 'KT006' THEN
          -- Servidor já no limite de grupos: os cargos ficam criados, só sem grupo.
          v_group_id := NULL;
        END;
        IF v_group_id IS NULL THEN CONTINUE; END IF;
      END IF;

      SELECT count(*) INTO v_count FROM bot_private.role_group_roles WHERE group_id = v_group_id;
      WITH chosen AS (
        SELECT item.discord_role_id, row_number() OVER (ORDER BY item.position) AS ordinal
          FROM bot_private.role_preset_import_items AS item
          WHERE item.import_id = p_import_id AND item.family_name = v_family.family_name AND item.status = 'created'
            AND NOT EXISTS (SELECT 1 FROM bot_private.role_group_roles AS present
                              WHERE present.group_id = v_group_id AND present.role_id = item.discord_role_id)
          ORDER BY item.position
          LIMIT greatest(25 - v_count, 0)
      )
      INSERT INTO bot_private.role_group_roles (group_id, guild_id, role_id, position)
        SELECT v_group_id, v_import.guild_id, chosen.discord_role_id, (v_count + chosen.ordinal - 1)::smallint FROM chosen;
      GET DIAGNOSTICS v_added = ROW_COUNT;

      -- Grupo que já existia mudou: sobe a versão para quem está editando não sobrescrever em silêncio.
      IF v_added > 0 AND v_existing THEN
        UPDATE bot_private.role_groups SET version = version + 1, updated_by = v_import.requested_by WHERE id = v_group_id;
        v_groups_updated := v_groups_updated + 1;
      END IF;

      UPDATE bot_private.role_preset_import_items AS item SET grouped = true
        WHERE item.import_id = p_import_id AND item.family_name = v_family.family_name AND item.status = 'created'
          AND EXISTS (SELECT 1 FROM bot_private.role_group_roles AS present
                        WHERE present.group_id = v_group_id AND present.role_id = item.discord_role_id);
    END LOOP;
  END IF;

  SELECT count(*) FILTER (WHERE status = 'created'), count(*) FILTER (WHERE status = 'failed'), count(*) FILTER (WHERE grouped)
    INTO v_created, v_failed, v_grouped
    FROM bot_private.role_preset_import_items WHERE import_id = p_import_id;
  v_status := CASE WHEN v_created = 0 THEN 'failed' WHEN v_failed > 0 THEN 'partial' ELSE 'done' END;
  UPDATE bot_private.role_preset_imports SET status = v_status, finished_at = now() WHERE id = p_import_id;

  RETURN jsonb_build_object(
    'status', v_status, 'created', v_created, 'failed', v_failed, 'grouped', v_grouped,
    'groupsCreated', v_groups_created, 'groupsUpdated', v_groups_updated
  );
END;
$$;
REVOKE ALL ON FUNCTION bot_private.finish_role_preset_import(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_private.finish_role_preset_import(bigint) TO kuruttina_bot;
RESET ROLE;

DO $migration$
DECLARE api_role text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION bot_private.finish_role_preset_import(bigint) FROM kuruttina_site';
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION bot_private.finish_role_preset_import(bigint) FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON bot_private.role_preset_imports, bot_private.role_preset_import_items FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
