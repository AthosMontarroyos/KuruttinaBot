-- Apagar mensagem enviada (aba Enviadas): a fila `message_edits` passa a carregar também pedidos de apagar.
--   action = 'edit'   : edita a mensagem (como antes; exige `content`).
--   action = 'delete' : o bot apaga a mensagem no Discord e tira a entrega da aba Enviadas.
--   action = 'forget' : o site viu que a mensagem não existe mais (ao abrir a aba); o bot confere de novo e, se for
--                       verdade, tira a entrega da aba. Não conta na cota de 10 pendentes.
-- Tirar da aba = `tracked` falso e IDs/conteúdo zerados na própria entrega (o bot já pode UPDATE; nada de DELETE novo,
-- e a linha da fila continua existindo para o site acompanhar o resultado).
SET LOCAL ROLE kuruttina_owner;

ALTER TABLE bot_private.message_edits ADD COLUMN action text NOT NULL DEFAULT 'edit'
  CHECK (action IN ('edit', 'delete', 'forget'));
ALTER TABLE bot_private.message_edits ALTER COLUMN content DROP NOT NULL;
ALTER TABLE bot_private.message_edits ADD CONSTRAINT message_edits_content_by_action
  CHECK ((action = 'edit') = (content IS NOT NULL));
-- Um pedido de apagar ou esquecer por entrega de cada vez (clique duplo, duas abas abrindo a lista).
CREATE UNIQUE INDEX message_edits_one_removal_idx ON bot_private.message_edits (delivery_id)
  WHERE action <> 'edit' AND status IN ('pending', 'sending');

CREATE OR REPLACE FUNCTION bot_private.enforce_message_edit_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bot_private AS $$
DECLARE
  pending_count integer;
BEGIN
  IF NEW.action = 'forget' THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.guild_id || ':message_edits'));
  SELECT count(*) INTO pending_count FROM bot_private.message_edits
    WHERE guild_id = NEW.guild_id AND status IN ('pending', 'sending') AND action <> 'forget';
  IF pending_count >= 10 THEN
    RAISE EXCEPTION 'message_edits_quota_exceeded: guild % already has % pending', NEW.guild_id, pending_count
      USING ERRCODE = 'KT014';
  END IF;
  RETURN NEW;
END;
$$;
RESET ROLE;
