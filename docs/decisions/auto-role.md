# Auto role: cargos entregues a quem entra

## Contexto

O servidor quer que quem entra, pessoa ou bot, receba cargos sem ação manual. É uma configuração do painel, no mesmo modelo de [entrada e saída](site-owns-template-config.md): o site grava, o bot só lê.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026, com o desenho da página **Auto role** (seção de Comunidade, abas Membros e Bots).

- **Persistência:** `bot_private.auto_roles`, uma linha por servidor e alvo (`member` ou `bot`), com interruptor, até 25 cargos (`role_ids`), `wait_for_rules` e versão otimista. RLS por servidor; o site tem `SELECT`, `INSERT` e `UPDATE`, o bot só `SELECT`. Ligar exige ao menos um cargo (constraint).
- **Entrega:** o bot trata `GuildMemberAdd` (`events/members/autoRole.ts`): bots recebem a lista de bots, pessoas a de membros. Com `wait_for_rules` ligado (padrão), quem está na triagem de regras (`pending`) recebe quando `GuildMemberUpdate` mostra `pending` indo de `true` para `false`. Desligado, recebe na entrada.
- **Segurança:** o bot entrega só cargos que existem, não são gerenciados, estão abaixo do cargo mais alto dele e não têm Administrador, Expulsar, Banir, Gerenciar canais, servidor, cargos ou webhooks, nem Castigar membros (`DANGEROUS_ROLE_PERMISSIONS`; o site tem a mesma lista em `server/discord.ts` e um teste exige que sejam iguais). O site recusa cargo inexistente, gerenciado ou perigoso ao salvar. Hierarquia só o bot confere, porque o site não sabe o cargo mais alto dele.
- **Falhas:** falta de Gerenciar cargos, cargo pulado e erro do Discord viram log (`auto_role_missing_permission`, `auto_role_roles_skipped`, `auto_role_failed`), sem nome de usuário, e nunca atrapalham a entrada.

## Fora desta versão

Atraso na entrega, filtro por idade da conta e aviso no painel de cargo acima do bot ou sem a permissão Gerenciar cargos.

## Condição de revisão

Reavaliar quando o painel puder mostrar a hierarquia do bot, ou se um módulo anti-raid precisar segurar a entrega.
