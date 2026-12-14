# Sistema de tickets

## Contexto

O bot ainda não tem tickets. O servidor precisa de vários tipos de ticket, abertos por botão ou menu de uma mensagem do próprio bot, em um canal novo ou em um tópico privado. O bot já tem templates de mensagem com embeds, botões e menus, e um catálogo de funções para botões e menus (`packages/message-templates/custom-functions.js`). A pesquisa de Ticket Tool e TicketsBot (documentação oficial) serviu só de referência de escopo: o que eles oferecem não define o que é necessário aqui.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026, ponto a ponto:

1. **Sem sistema paralelo.** Ticket entra como novas funções do catálogo existente: `ticket_open` (campo novo `ticket_type`, o nome do tipo), `ticket_close`, `ticket_reopen` e `ticket_delete`. Botões e menus de qualquer template podem chamá-las.
2. **Dois modos por tipo:** canal novo (em uma categoria) ou tópico privado (em um canal-pai).
3. **Mensagens são templates referenciados por nome.** O tipo guarda só as mensagens que o bot envia sozinho: abertura, fechado e apagando. Pedido e confirmação de fechar e de apagar são templates ligados por botões (`send_message` e as funções de ticket), o que dá textos próprios a cada tipo. O painel ganha "criar a partir do padrão", que gera **5 modelos** pelo `templateAdmin` existente (abertura, confirmar fechamento, ticket fechado, confirmar exclusão e apagando); o aviso à equipe faz parte da abertura e não é um modelo. Nome de modelo tem no máximo 32 caracteres, então os nomes padrão são curtos e o gerador trunca o do tipo.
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

## Atualização — 14 de dezembro de 2026: design aprovado e banco implementado

O design das telas (lista de tipos, editar tipo, assistente "Novo painel", mensagens do tipo, variáveis, função "Abrir ticket", apagar tipo; desktop claro e escuro e celular) foi aprovado pelo responsável no artefato do painel, página Tickets. O que o design e a implementação do banco acrescentam às decisões acima:

1. **Referência por id.** As funções `ticket_open` guardam o **id** do tipo (`ticketType`), nunca o nome. Renomear um tipo não quebra botões nem menus.
2. **Assistente de painel.** "Novo painel" é interface sobre os modelos, sem entidade nova no banco: cria um modelo comum com o menu ou os botões e as funções `ticket_open`, editável depois em Mensagens. Usa o editor de mensagens que já existe (`MessageEditor`), sem recriar campos de embed. Não há lista de painéis.
3. **Respostas ao clique.** O bot responde em mensagem só para quem clicou: sucesso (`sucess`, com o canal do ticket) e recusas, como limite atingido (`warning`, com o ticket que já existe). São falas do bot, no tom da [personalidade](../project/bot-personality.md), e não templates.
4. **Apagar um tipo.** É recusado enquanto há tickets em andamento. Se não há, apaga o histórico de tickets já apagados e as reservas abandonadas, e as funções `ticket_open` que apontavam para o tipo ficam incompletas (a configuração perde o `ticketType`), o que o diálogo do painel avisa.
5. **Variáveis de ticket** (`{ticket.number}`, `{ticket.type}`, `{ticket.channel}`, `{ticket.opener}`, `{ticket.closer}`) entram na lista única de variáveis. Fora de mensagens de ticket ficam vazias, e `{ticket.closer}` fica vazia enquanto o ticket está aberto.
6. **Cota.** No máximo 25 tipos por servidor, aplicado no banco por trigger (cabem todos num único menu de seleção).

### Banco (migration `20261214150000_tickets.sql`, ainda **não aplicada** em development nem em production)

- **`bot_private.ticket_types`**: o site grava (SELECT, INSERT, UPDATE, DELETE), o bot só lê. Versão para concorrência otimista, nome único por servidor, cargos até 25 por lista, limite de abertos por pessoa de 1 a 10, transcript ligado exige o canal. Os três modelos guardam o nome, sem chave estrangeira: modelo apagado é tratado em tempo de execução, como nas funções de botão.
- **`bot_private.tickets`**: o **bot grava** (SELECT, INSERT, UPDATE e DELETE só de reservas). O site lê e apaga só histórico `deleted` e reservas abandonadas. Estados: `opening` (vaga reservada, o canal ainda não existe), `open`, `closed` e `deleted`. A chave estrangeira para o tipo é `RESTRICT`.
- **`bot_private.ticket_counters`**: último número por servidor; só o bot usa. A numeração não depende de linhas apagáveis e nunca repete um número.
- **Abrir um ticket** tem duas etapas, porque a chamada ao Discord fica fora da transação: `reserve` (confere o limite por pessoa e por tipo sob advisory lock, toma o número e grava `opening`), criação do canal ou tópico, e `attachChannel` (vira `open`) ou `abandon` se a criação falhou. Reservas com mais de 2 minutos deixam de contar para o limite e são descartadas.
- **Mudança de estado** é UPDATE condicional: fechar, reabrir e apagar só aplicam a transição vinda do estado esperado, então clique duplo ou botão de mensagem antiga é recusado (`wrong_state`).
- Testes de integração (`tests/database.integration.test.ts`, 15 casos novos, mais o inventário fechado de tabelas e grants) cobrem os controles acima com as roles reais, inclusive isolamento entre servidores, negação de escrita a quem não deve e dois cliques simultâneos.

### Ainda não implementado

Tudo o que não é banco: `ticket_open`, `ticket_close`, `ticket_reopen` e `ticket_delete` no catálogo de funções (`packages/message-templates/custom-functions.js`, com o campo `ticket_type`), as funções no bot, as variáveis de ticket, a API e as telas do site, o gerador do padrão e o transcript. A migration precisa ser aplicada com autorização do responsável antes de qualquer uso (development pelo workflow manual, production dentro da publicação).

## Condição de revisão

Reavaliar se tickets precisarem de transcript guardado no banco ou no R2, se o limite por pessoa pedir cooldown, ou se o bot passar a gravar em outras tabelas além de `tickets`.
