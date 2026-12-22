-- Mensagens enviadas (docs/decisions/sent-messages.md).
-- 1. O webhook (nome e foto) passa a ficar salvo no próprio template; o envio usa o que está salvo.
-- 2. A fila de entrega passa a guardar o resultado do envio (ID da mensagem, do webhook e o conteúdo enviado)
--    para a aba Enviadas listar e editar. Só entram na aba os pedidos de template salvo feitos depois desta
--    migration (`tracked`); testes de Entrada e saída e pedidos antigos ficam de fora.
-- 3. Edição de mensagem enviada: o site pede (fila `message_edits`) e o bot aplica no Discord; o site não escreve
--    no Discord (docs/decisions/site-holds-bot-token.md).
-- Mesmo padrão de isolamento das migrations anteriores: RLS forçada, uma policy por operação, grants explícitos.
SET LOCAL ROLE kuruttina_owner;

-- Webhook salvo no template: as mesmas regras de 20261214140000_delivery_webhook_identity.sql.
ALTER TABLE bot_private.message_templates ADD COLUMN webhook_name text NULL
  CHECK (
    webhook_name IS NULL OR (
      char_length(webhook_name) BETWEEN 1 AND 80
      AND webhook_name = btrim(webhook_name)
      AND webhook_name !~ '[[:cntrl:]{}]'
      AND webhook_name !~* '(clyde|discord)'
    )
  );
ALTER TABLE bot_private.message_templates ADD COLUMN webhook_avatar_url text NULL
  CHECK (
    webhook_avatar_url IS NULL OR (
      char_length(webhook_avatar_url) <= 300
      AND webhook_avatar_url ~ '^https://[^/@:#?[:space:][:cntrl:]\\{}]+/[^#[:space:][:cntrl:]\\{}]*$'
    )
  );
ALTER TABLE bot_private.message_templates ADD CONSTRAINT message_templates_webhook_identity
  CHECK (webhook_avatar_url IS NULL OR webhook_name IS NOT NULL);

-- Resultado do envio. `webhook_id` identifica o webhook que enviou: só ele pode editar a mensagem (se o
-- webhook do canal for apagado e recriado, a edição falha em vez de usar outro). O token nunca é guardado.
ALTER TABLE bot_private.message_deliveries ADD COLUMN tracked boolean NOT NULL DEFAULT false;
ALTER TABLE bot_private.message_deliveries ADD COLUMN message_id text NULL
  CHECK (message_id IS NULL OR (message_id ~ '^[1-9][0-9]{16,19}$' AND message_id::numeric <= 18446744073709551615));
ALTER TABLE bot_private.message_deliveries ADD COLUMN webhook_id text NULL
  CHECK (webhook_id IS NULL OR (webhook_id ~ '^[1-9][0-9]{16,19}$' AND webhook_id::numeric <= 18446744073709551615));
-- O template como foi enviado (antes de trocar as variáveis); é o que o editor abre ao editar a mensagem.
ALTER TABLE bot_private.message_deliveries ADD COLUMN sent_content jsonb NULL
  CHECK (sent_content IS NULL OR (jsonb_typeof(sent_content) = 'object' AND octet_length(sent_content::text) <= 98304));
ALTER TABLE bot_private.message_deliveries ADD COLUMN edited_at timestamptz NULL;
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_sent_result
  CHECK (message_id IS NULL OR (status = 'sent' AND sent_content IS NOT NULL));
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_webhook_id_needs_name
  CHECK (webhook_id IS NULL OR webhook_name IS NOT NULL);
-- Chave alvo da fila de edições (impede apontar para a entrega de outro servidor).
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_id_guild_key UNIQUE (id, guild_id);
CREATE INDEX message_deliveries_tracked_idx ON bot_private.message_deliveries (guild_id, id DESC) WHERE tracked;

-- Fila de edições.
CREATE TABLE bot_private.message_edits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id text NOT NULL CHECK (guild_id ~ '^[1-9][0-9]{16,19}$' AND guild_id::numeric <= 18446744073709551615),
  delivery_id bigint NOT NULL,
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 98304),
  requested_by text NOT NULL CHECK (requested_by ~ '^[1-9][0-9]{16,19}$' AND requested_by::numeric <= 18446744073709551615),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'applied', 'failed')),
  -- Código estável, nunca a mensagem crua do Discord.
  error text CHECK (error IS NULL OR error ~ '^[a-z_]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz NULL,
  finished_at timestamptz NULL,
  CONSTRAINT message_edits_delivery_fk FOREIGN KEY (delivery_id, guild_id)
    REFERENCES bot_private.message_deliveries (id, guild_id) ON DELETE CASCADE,
  CONSTRAINT message_edits_claimed_at CHECK (status <> 'sending' OR claimed_at IS NOT NULL)
);
CREATE INDEX message_edits_pending_idx ON bot_private.message_edits (id) WHERE status IN ('pending', 'sending');
CREATE INDEX message_edits_delivery_idx ON bot_private.message_edits (delivery_id, id DESC);

ALTER TABLE bot_private.message_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE bot_private.message_edits FORCE ROW LEVEL SECURITY;
CREATE POLICY message_edits_admin ON bot_private.message_edits TO kuruttina_owner USING (true) WITH CHECK (true);
CREATE POLICY message_edits_site_select ON bot_private.message_edits FOR SELECT TO kuruttina_site
  USING (guild_id = current_setting('app.guild_id', true));
CREATE POLICY message_edits_site_insert ON bot_private.message_edits FOR INSERT TO kuruttina_site
  WITH CHECK (guild_id = current_setting('app.guild_id', true));
-- Bot: processo único e confiável, lê a fila inteira como o poller de entregas.
CREATE POLICY message_edits_bot_select ON bot_private.message_edits FOR SELECT TO kuruttina_bot USING (true);
CREATE POLICY message_edits_bot_update ON bot_private.message_edits FOR UPDATE TO kuruttina_bot
  USING (true) WITH CHECK (true);

GRANT SELECT, INSERT ON bot_private.message_edits TO kuruttina_site;
GRANT SELECT, UPDATE ON bot_private.message_edits TO kuruttina_bot;
GRANT USAGE ON SEQUENCE bot_private.message_edits_id_seq TO kuruttina_site;

-- Cota: no máximo 10 edições pendentes por servidor.
CREATE FUNCTION bot_private.enforce_message_edit_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  pending_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':message_edits'));
  SELECT count(*) INTO pending_count FROM bot_private.message_edits
    WHERE guild_id = NEW.guild_id AND status IN ('pending', 'sending');
  IF pending_count >= 10 THEN
    RAISE EXCEPTION 'message_edits_quota_exceeded: guild % already has % pending', NEW.guild_id, pending_count
      USING ERRCODE = 'KT014';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bot_private.enforce_message_edit_quota() FROM PUBLIC;
CREATE TRIGGER message_edits_quota BEFORE INSERT ON bot_private.message_edits
  FOR EACH ROW EXECUTE FUNCTION bot_private.enforce_message_edit_quota();
RESET ROLE;

DO $migration$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON bot_private.message_edits FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
