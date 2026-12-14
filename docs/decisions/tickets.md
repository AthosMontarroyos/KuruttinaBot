# Sistema de tickets

## Contexto

O bot ainda não tem tickets. O servidor precisa de vários tipos de ticket, abertos por botão ou menu de uma mensagem do próprio bot, em um canal novo ou em um tópico privado. O bot já tem templates de mensagem com embeds, botões e menus, e um catálogo de funções para botões e menus (`packages/message-templates/custom-functions.js`). A pesquisa de Ticket Tool e TicketsBot (documentação oficial) serviu só de referência de escopo: o que eles oferecem não define o que é necessário aqui.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026, ponto a ponto:

1. **Sem sistema paralelo.** Ticket entra como novas funções do catálogo existente: `ticket_open` (campo novo `ticket_type`, o nome do tipo), `ticket_close`, `ticket_reopen` e `ticket_delete`. Botões e menus de qualquer template podem chamá-las.
2. **Dois modos por tipo:** canal novo (em uma categoria) ou tópico privado (em um canal-pai).
3. **Mensagens são templates referenciados por nome.** O tipo guarda só as mensagens que o bot envia sozinho: abertura, fechado e apagando. Pedido e confirmação de fechar e de apagar são templates ligados por botões (`send_message` e as funções de ticket), o que dá textos próprios a cada tipo. O painel ganha "criar a partir do padrão", que gera os templates pelo `templateAdmin` existente.
4. **Banco.** `bot_private.ticket_types`: o site grava, o bot lê. `bot_private.tickets`: o **bot grava**, o site lê.
5. **Ping da equipe.** O bot marca os cargos configurados no tipo ao abrir o ticket.
6. **Transcript entra no escopo.** Cada tipo escolhe um canal de transcripts e o formato do arquivo: `txt` simples ou HTML completo. O bot só envia o arquivo ao canal; não guarda transcript no banco nem no R2.
7. **Segunda etapa:** formulário na abertura e motivo de fechamento. O roteador já deve prever o ponto onde o modal é a primeira resposta da interação.

### Exceções a fronteiras (decisões 4 e 5)

- **Bot grava em `tickets`.** Hoje o bot só lê as tabelas de configuração. Justificativa: o estado de um ticket (aberto, fechado, apagado) nasce de cliques no Discord, e passar por um endpoint do site para isso acrescentaria uma dependência sem ganho. Controles: grant de escrita só nessa tabela; RLS por `guild_id` com `app.guild_id`; abertura com `pg_advisory_xact_lock` e limite por pessoa conferido na mesma transação.
- **Ping de cargo.** A regra atual envia mensagens com `parse: []` e cargo nunca notifica. Justificativa: avisar a equipe é a função do ticket. Controles: `allowedMentions.roles` restrito aos ids de `ping_role_ids` do tipo, nunca ao texto do template; o ping vai no `content`, pois menção em embed não notifica.

## Impacto

- **Autorização no servidor.** As funções de ticket conferem, a cada clique, o ticket no banco, o estado e os cargos atuais de quem clicou. Fechar é do autor ou da equipe; apagar é só da equipe. Botão de mensagem antiga não age se o estado mudou. O `custom_id` não carrega segredo; o ticket é achado pelo id do canal ou tópico.
- **Roteador.** `runComponentFunctions` faz `deferUpdate` antes de tudo; um modal exige ser a primeira resposta. O roteador precisa de um desvio antes dele e de um ramo `isModalSubmit()` em `interactionCreate.ts`.
- **Variáveis.** `{ticket.*}` entram em `ACTION_VARIABLES` e aparecem no editor de qualquer template, vazias fora de ticket. Atualizar `docs/project/message-editor.md`.
- **Documentação.** Quando implementado, atualizar `message-editor.md` (regra de menção de cargo) e `docs/project/current-state.md`.
- **Cota.** Um tipo completo consome templates da cota de 100 por servidor; o painel avisa antes de gerar o padrão.
- **Permissões do bot.** Modo canal: Gerenciar canais. Modo tópico: Criar tópicos privados, Enviar mensagens em tópicos e Gerenciar tópicos. Transcript: Ler histórico de mensagens (MessageContent já está ligado). Conferir as permissões de instalação.

## Transcript: pontos a definir antes de implementar

O responsável aprovou o recurso e a escolha de formato por tipo. Ainda não foi decidido:

- Quando gerar: ao fechar, ao apagar sem ter fechado, ou ambos.
- Limite de mensagens por transcript e o que fazer ao passar dele.
- Se a falha do transcript (canal apagado, sem permissão, arquivo grande demais) bloqueia o apagar. Proposta: fechar segue com aviso à equipe; apagar com transcript configurado e não salvo é recusado.
- Anexos: o transcript listaria nome e link. Se os links do CDN do Discord expiram, isso precisa ser confirmado na documentação oficial; imagens do HTML não devem ser prometidas como permanentes.
- Tamanho máximo de upload do canal: confirmar na documentação oficial.
- **Segurança do HTML.** O arquivo mostra texto escrito por usuários e é aberto no navegador por quem lê. Todo conteúdo deve ser escapado, sem script e sem recurso externo. Seguir a referência de segurança local antes de implementar.
- Aviso ao autor do ticket de que a conversa pode ser registrada em transcript.

## Em aberto, a verificar em servidor de desenvolvimento

- Se mencionar um cargo adiciona seus membros a um tópico privado. A documentação do Discord não afirma isso; o plano adiciona a equipe explicitamente.
- Teto de tópicos ativos por servidor e o limite real de canais por servidor (a documentação do Discord só confirma 50 canais por categoria). O limite de renomear canal não está na documentação do Discord; o design não depende de renomear.
- Se o botão Cancelar de uma mensagem efêmera funciona com `delete_message` ou precisa de `edit_message`.
- Se renomear ou apagar um template referenciado por um tipo de ticket é tratado pelo desvínculo existente (`packages/message-templates/unlink.js`, ainda não lido).

## Condição de revisão

Reavaliar se tickets precisarem de transcript guardado no banco ou no R2, se o limite por pessoa pedir cooldown, ou se o bot passar a gravar em outras tabelas além de `tickets`.
