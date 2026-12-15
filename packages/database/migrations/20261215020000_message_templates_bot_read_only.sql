-- Revisão de 14 de dezembro de 2026, Parte 2 (privilégios mínimos, persistence.md): só o site administra
-- templates desde 20261027230812_site_template_role.sql, mas `kuruttina_bot` manteve INSERT, UPDATE e DELETE
-- de 20261027221916_message_templates.sql. O bot só lê o conteúdo (entregas, botões e eventos de membros).
SET LOCAL ROLE kuruttina_owner;

REVOKE INSERT, UPDATE, DELETE ON bot_private.message_templates FROM kuruttina_bot;
REVOKE USAGE ON SEQUENCE bot_private.message_templates_id_seq FROM kuruttina_bot;

-- As policies de escrita passam a valer só para o site; a de leitura continua para os dois.
ALTER POLICY message_templates_insert ON bot_private.message_templates TO kuruttina_site;
ALTER POLICY message_templates_update ON bot_private.message_templates TO kuruttina_site;
ALTER POLICY message_templates_delete ON bot_private.message_templates TO kuruttina_site;

RESET ROLE;
