-- Envio por webhook: o pedido de entrega pode trazer nome e foto (URL) para a mensagem sair
-- com outra identidade. Valem só para aquele pedido; nada é guardado no modelo.
-- O token do webhook nunca vai para o banco: o bot cria ou reaproveita o webhook do canal em
-- memória. As regras abaixo repetem as de packages/message-templates/webhook.js como defesa extra.
SET LOCAL ROLE kuruttina_owner;
ALTER TABLE bot_private.message_deliveries ADD COLUMN webhook_name text NULL
  CHECK (
    webhook_name IS NULL OR (
      char_length(webhook_name) BETWEEN 1 AND 80
      AND webhook_name = btrim(webhook_name)
      AND webhook_name !~ '[[:cntrl:]{}]'
      AND webhook_name !~* '(clyde|discord)'
    )
  );
-- https://host/caminho: host sem porta, credencial ou fragmento, sem espaço, controle, barra invertida nem chave.
ALTER TABLE bot_private.message_deliveries ADD COLUMN webhook_avatar_url text NULL
  CHECK (
    webhook_avatar_url IS NULL OR (
      char_length(webhook_avatar_url) <= 300
      AND webhook_avatar_url ~ '^https://[^/@:#?[:space:][:cntrl:]\\{}]+/[^#[:space:][:cntrl:]\\{}]*$'
    )
  );
-- A foto só existe junto do nome.
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_webhook_identity
  CHECK (webhook_avatar_url IS NULL OR webhook_name IS NOT NULL);
RESET ROLE;
