# Mensagens enviadas (aba Enviadas) e webhook salvo no modelo

Decisão de 22 de dezembro de 2026, a pedido do responsável (v0.6.0). Reverte a decisão de 14 de dezembro em [message-templates.md](message-templates.md) de que nome e foto do webhook valiam só para um envio e de que o bot não gerenciava a mensagem.

## O que muda

- **Aba Enviadas** em Mensagens: lista os painéis e mensagens enviados pela aba **Enviar** de um modelo salvo, como bot ou por webhook (inclui o painel de tickets, que é um modelo comum). Filtros por modelo, canal e tipo; paginação por cursor (25 por página).
- **Fora da lista:** mensagens de Entrada e saída (e o Testar delas), respostas de botão e respostas só para quem clicou (ephemeral). Entregas anteriores à migration também não aparecem. Nada poda `message_deliveries`; o registro cresce sem limite por servidor, por pedido do responsável.
- **Edição:** toda mensagem enviada com sucesso pode ser editada, por bot ou por webhook. Botões e menus também são editáveis (v0.7.1) e a mudança vale só para aquela mensagem, sem tocar no modelo; nome e foto do webhook não mudam numa mensagem já enviada.
- **Webhook salvo no modelo:** `webhook_name` e `webhook_avatar_url` em `message_templates` (não no JSON do template), salvos junto com ele. O envio usa o que está salvo: o pedido de entrega aceita só `{ channelId }` e o site lê a identidade do modelo.

## Como funciona

- **Registro do envio:** `message_deliveries.tracked` é verdadeiro só quando o pedido veio de um modelo salvo (`template_name` preenchido). O bot grava `message_id`, `webhook_id` e `sent_content` (o template antes de trocar as variáveis, que é o que o editor abre) ao concluir. Migration `20261222120000_sent_messages.sql`.
- **Edição por fila:** o site não escreve no Discord ([decisão do token](site-holds-bot-token.md)). `POST .../sent-messages/:id/edits` grava em `bot_private.message_edits` (RLS forçada, cota de 10 pendentes por servidor, `KT014`) e o bot aplica em `deliveryPoller.ts` (`editCycle`), renderizando com `actionValuesFor(guild, client.user)`. Depois de aplicada, `sent_content` passa a ser o conteúdo editado. O site acompanha por `GET .../edits/:editId`.
- **Quem pode:** o bot confere de novo que quem pediu ainda vê o canal e pode escrever nele (a mesma regra N1 do envio).
- **Webhook sem token no banco:** o banco guarda só os IDs. Para editar, o bot busca os webhooks do canal e exige o mesmo `webhook_id`, criado pelo bot e com token disponível; senão a edição falha com `webhook_gone`. O token continua só em memória, nunca em banco, log ou resposta.
- **Privacidade da API:** a lista não expõe ID de pessoa nem de mensagem como campo; o link do Discord (só quando o envio deu certo) já leva o ID da mensagem, por desenho. Nome de quem pediu vem do cache de membros e some se não for conhecido.
- **Códigos de falha do envio** (já existentes, mostrados na lista): `wrong_guild`, `channel_not_found`, `not_text_channel`, `requester_not_found`, `requester_missing_permission`, `webhook_missing_permission`, `webhook_unsupported_channel`, `webhook_failed`, `unknown_outcome`.
- **Códigos de falha da edição:** `webhook_gone`, `message_not_found`, `requester_missing_permission`, `missing_permission`, `not_editable`, `invalid_template`, `render_failed`, `unknown_outcome` (edição reivindicada há mais de 5 minutos sem resultado: não é reaplicada).

- **Sem trava de linha no site:** `requestEdit` não usa `FOR SHARE`/`FOR UPDATE`; o papel do site só tem SELECT e INSERT em `message_deliveries` e travar linha exige UPDATE. A FK composta de `message_edits` basta.

- **Sincronizar (v0.7.0):** na edição de uma mensagem enviada, o botão "Sincronizar com o modelo" busca o modelo de mesmo nome como está salvo agora e o coloca no editor. Nada vai ao Discord até a pessoa salvar. O botão substitui tudo, inclusive botões e menus editados à mão na mensagem; se o modelo foi apagado, o botão avisa.

## Limites conhecidos

- Salvar o modelo e salvar o webhook são duas chamadas; se só a do webhook falhar, a tela avisa que o modelo foi salvo.
- **Componentes na edição (v0.7.1):** o pedido traz as linhas de botões e menus. Cada botão ou menu aponta para um Component do servidor (`component`, o mesmo do editor de modelos), que não fica preso ao modelo, por isso não foi preciso tabela nova nem migration. O site recusa (`invalid_component`, 422) referência a Component inexistente e botão ou menu sem `component` (formato antigo `kt:b:`) cujo `customId` não estava na mensagem enviada nem no modelo salvo, porque ficaria sem ação. O conteúdo editado vira o novo `sent_content`.
