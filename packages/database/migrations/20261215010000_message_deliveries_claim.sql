-- Fila de entrega sem reenvio (revisão de 14 de dezembro de 2026, item A2): antes o bot só lia os
-- pedidos pendentes, e um pedido enviado cujo markSent falhasse (ou o bot reiniciando no meio) voltava
-- a ser enviado a cada ciclo. Agora a reivindicação muda o status para `sending` na mesma operação; um
-- `sending` antigo vira falha `unknown_outcome`, sem reenvio, porque não dá para saber se saiu.
SET LOCAL ROLE kuruttina_owner;
ALTER TABLE bot_private.message_deliveries DROP CONSTRAINT message_deliveries_status_check;
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_status_check
  CHECK (status IN ('pending', 'sending', 'sent', 'failed'));
ALTER TABLE bot_private.message_deliveries ADD COLUMN claimed_at timestamptz NULL;
ALTER TABLE bot_private.message_deliveries ADD CONSTRAINT message_deliveries_claimed_at
  CHECK (status <> 'sending' OR claimed_at IS NOT NULL);
RESET ROLE;
