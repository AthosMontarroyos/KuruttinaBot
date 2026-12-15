-- Correções da fila de importação de cargos pré-prontos (revisão de 14 de dezembro de 2026):
-- N3: contador de tentativas. Um pedido que caiu no meio volta para a fila no máximo 3 vezes
--     (packages/database/role-preset-imports.js); depois disso fecha com `retry_exhausted`.
-- N4: finish_role_preset_import trava o grupo antes de ler as posições e só usa posições livres,
--     então não colide com a edição do grupo pelo site nem com buracos na numeração.
-- N10: o site só insere as colunas do pedido; status, IDs de cargo, `grouped` e erros ficam com o bot
--     e com a função.
SET LOCAL ROLE kuruttina_owner;

ALTER TABLE bot_private.role_preset_imports
  ADD COLUMN attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100);
GRANT UPDATE (attempts) ON bot_private.role_preset_imports TO kuruttina_bot;

REVOKE INSERT ON bot_private.role_preset_imports FROM kuruttina_site;
REVOKE INSERT ON bot_private.role_preset_import_items FROM kuruttina_site;
GRANT INSERT (guild_id, category_key, category_name, requested_by) ON bot_private.role_preset_imports TO kuruttina_site;
GRANT INSERT (import_id, guild_id, position, role_key, family_key, family_name, name, color)
  ON bot_private.role_preset_import_items TO kuruttina_site;

-- Mesma função de 20261214150000_role_preset_imports.sql (dono, search_path e EXECUTE preservados pelo
-- CREATE OR REPLACE), com duas mudanças: o grupo é travado (FOR UPDATE) antes de ler as posições, e os cargos
-- entram nas posições livres de 0 a 24, em ordem. Um grupo de mesmo nome criado pelo site ao mesmo tempo é
-- reaproveitado em vez de derrubar o pedido.
CREATE OR REPLACE FUNCTION bot_private.finish_role_preset_import(p_import_id bigint) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog AS $$
DECLARE
  v_import bot_private.role_preset_imports%ROWTYPE;
  v_category_id bigint;
  v_family record;
  v_group_id bigint;
  v_existing boolean;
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
      -- Trava o grupo antes de ler os cargos dele, na mesma ordem da edição pelo site (grupo, depois cargos).
      SELECT grp.id INTO v_group_id FROM bot_private.role_groups AS grp
        WHERE grp.guild_id = v_import.guild_id AND grp.name = v_family.family_name FOR UPDATE;
      v_existing := v_group_id IS NOT NULL;
      IF NOT v_existing THEN
        BEGIN
          INSERT INTO bot_private.role_groups (guild_id, name, category_id, created_by, updated_by)
            VALUES (v_import.guild_id, v_family.family_name, v_category_id, v_import.requested_by, v_import.requested_by)
            RETURNING id INTO v_group_id;
          v_groups_created := v_groups_created + 1;
        EXCEPTION
          WHEN SQLSTATE 'KT006' THEN
            -- Servidor já no limite de grupos: os cargos ficam criados, só sem grupo.
            v_group_id := NULL;
          WHEN unique_violation THEN
            -- O site criou um grupo com esse nome agora há pouco: os cargos entram nele.
            SELECT grp.id INTO v_group_id FROM bot_private.role_groups AS grp
              WHERE grp.guild_id = v_import.guild_id AND grp.name = v_family.family_name FOR UPDATE;
            v_existing := v_group_id IS NOT NULL;
        END;
        IF v_group_id IS NULL THEN CONTINUE; END IF;
      END IF;

      -- Posições livres (0 a 24) em ordem: num grupo sem buracos, isso é acrescentar no fim.
      WITH open_slot AS (
        SELECT slot, row_number() OVER (ORDER BY slot) AS ordinal
          FROM generate_series(0, 24) AS slot
          WHERE NOT EXISTS (SELECT 1 FROM bot_private.role_group_roles AS taken
                              WHERE taken.group_id = v_group_id AND taken.position = slot)
      ), chosen AS (
        SELECT item.discord_role_id, row_number() OVER (ORDER BY item.position) AS ordinal
          FROM bot_private.role_preset_import_items AS item
          WHERE item.import_id = p_import_id AND item.family_name = v_family.family_name AND item.status = 'created'
            AND NOT EXISTS (SELECT 1 FROM bot_private.role_group_roles AS present
                              WHERE present.group_id = v_group_id AND present.role_id = item.discord_role_id)
      )
      INSERT INTO bot_private.role_group_roles (group_id, guild_id, role_id, position)
        SELECT v_group_id, v_import.guild_id, chosen.discord_role_id, open_slot.slot::smallint
          FROM chosen JOIN open_slot ON open_slot.ordinal = chosen.ordinal;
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
RESET ROLE;
