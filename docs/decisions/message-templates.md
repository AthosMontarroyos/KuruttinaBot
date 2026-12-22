# Motor de templates de mensagem

## Contexto

O bot vai enviar mensagens configuráveis por servidor, com embeds, botões e menus. Sem um motor central, cada comando montaria `APIEmbed` à mão, interpolaria texto de usuário sem escape e poderia estourar limites do Discord só na hora do envio. Esta etapa (1A) entrega apenas o motor puro: sem persistência, sem comandos, sem discord.js e sem `command-system`. As falas ao usuário ficam para a etapa 1B.

## Decisão

O motor ficava em `apps/bot/src/application/messages/` (`limits.ts`, `template.ts`, `render.ts`). Em 27 de outubro de 2026 foi extraído para o pacote compartilhado `packages/message-templates` (JavaScript puro com JSDoc, mesmo formato de `packages/database`), porque a configuração de templates passou a ser exclusiva do site (veja [a decisão](site-owns-template-config.md)) e o site não pode importar de dentro de `apps/bot`. `apps/bot/src/application/messages/catalog.ts` continua no bot, com as falas do bot, e importa os tipos desse pacote.

1. **Limites do Discord** em `DISCORD_MESSAGE_LIMITS`, congelado: content 2000; 10 embeds; título 256; descrição 4096; 25 campos; nome do campo 256; valor 1024; rodapé 2048; autor 256; 6000 caracteres somados; 5 linhas; 5 botões por linha; rótulo 80; custom_id 100; 25 opções de menu. O limite de 6000 soma título, descrição, campos, rodapé e autor dos embeds (regra do Discord); `content` não entra. Acrescentado: 100 caracteres para rótulo e valor de opção de menu.
2. **Limites por servidor** em `GuildTemplateLimits`, padrão `DEFAULT_GUILD_TEMPLATE_LIMITS` = 100 templates / 50 botões / 50 menus, injetáveis por parâmetro. A contagem é por servidor, somando todos os templates; botões e menus são contados separadamente.
3. **Modelo próprio**, não `APIEmbed`: `MessageTemplate` com `content?`, `embeds` e `components`. Cada linha é `{kind:'buttons'}` ou `{kind:'select'}`, nunca os dois; linha de menu tem um único menu. Imagens do embed (`thumbnail.url`, `image.url`, `author.iconUrl`, `footer.iconUrl`) são só links `https://` literais, sem variáveis; o Discord busca a imagem, o bot não hospeda nada.
4. **Variáveis** no formato `{chave}`, chave em `[a-z]+(\.[a-z]+)*`, declarada como `{ name, maxLength }`. Qualquer outro conteúdo entre chaves (`{a.b()}`) ou chave não declarada (`{constructor}`) é erro de validação. Nada é avaliado: a renderização é uma busca em tabela, sem `eval`, `new Function` ou expressões.
5. **Onde variável é permitida:** somente em texto (content, título, descrição, nome e valor de campo, rodapé, autor, rótulo de botão). Em URL, custom_id, opção e placeholder de menu, qualquer chave é erro.
6. **Escape na renderização**, para todo valor interpolado: escape de Markdown (`* _ ~ \` | > \ [ ] ( ) #`) e neutralização de menções (`@` recebe um espaço de largura zero; `<` seguido de `@`, `#` ou `&` também). O texto escrito pelo autor do template não é escapado.
7. **Tamanho no pior caso:** na validação cada variável ocupa seu `maxLength`; passar do limite do campo é erro ao salvar. Na renderização o valor é escapado e depois truncado em `maxLength` (sem cortar uma sequência de escape), portanto o resultado nunca passa do que a validação previu.
8. **Botões:** link exige `https://` sem variável; botões de resposta usam custom_id `kt:<tipo>:<id>`, até 100 caracteres. Emoji em botão fica fora desta etapa.
9. **Cota:** `checkGuildQuota(currentCount, limits, adding)` recusa quando o servidor já está no limite de templates, ou quando os botões ou menus a adicionar estouram o limite. Não consulta banco.
10. **Erros:** `TemplateValidationError { code; path; message }` com códigos estáveis em inglês (`too_many_embeds`, `unknown_variable`, `limit_exceeded`, `quota_exceeded`...). Mensagens neutras, em português, sem emoji nem personalidade.

## Impacto

- Nova API pura em `application/`; nenhum comportamento existente muda.
- Quem salvar templates (etapa futura) deve chamar `validateTemplate` e `checkGuildQuota` antes de persistir, e `renderTemplate` só com template validado.
- O bot valida de novo o que lê do banco e da fila (`readStoredTemplate`, desde 15 de dezembro de 2026): template salvo, mensagem de entrada e saída e entrega avulsa. Conteúdo que não passa não é enviado; a entrega fecha com `invalid_template` e o resto registra `stored_template_invalid` (servidor e origem, sem conteúdo).
- `renderTemplate` mantém chave não declarada como texto literal e valor ausente como texto vazio.

## Controles

- `tests/message-template.test.ts` cobre limites, variáveis, URL, custom_id, escape, truncamento, cota e uma checagem de arquitetura.
- Esse teste falha se algum arquivo de `application/messages/` importar `discord.js`, `command-system`, `infrastructure` ou `commands`.
- Nenhum valor de usuário é interpretado: só passa por escape e truncamento.

## Etapas 1B e 1C (27 de outubro de 2026)

- **1B:** catálogo de falas padrão (`apps/bot/src/application/messages/catalog.ts`) e `context.render(chave, valores)`, que resolve emojis, preenche o template e converte para `CommandReply`. Os comandos `ping`, `ban`, `kick`, `timeout`, `untimeout`, `unban` e as falas do `emojiInfo` passaram a usar esse caminho, com o texto preservado por um snapshot de 199 cenários gravado antes da migração.
- **1C:** persistência por servidor em `bot_private.message_templates` (migration `20261027221916_message_templates.sql`), com RLS por `guild_id`, cota de 100 templates e 50 botões/menus aplicada também por trigger no banco, e o caso de uso `templateAdmin` (`createTemplate`/`updateTemplate`/`listTemplates`/`getTemplate`/`removeTemplate`), que valida nome, tamanho do JSON, o motor e a cota antes de persistir. `checkGuildQuota` ganhou um 4º parâmetro, `isNewTemplate`, para uma edição não ser recusada só por o servidor já estar no limite de templates (só botões e menus continuam contados na edição).
- Templates de usuário não declaravam variáveis nesta etapa (lista sempre vazia); só o catálogo de falas do bot usava `{chave}`. Superado pela seção seguinte.

## Variáveis de ação compartilhadas (30 de outubro de 2026)

Pedido do responsável: uma lista única de variáveis pré-definidas das ações do bot, usada pelo bot e pelo site. `packages/message-templates/variables.js` guarda `ACTION_VARIABLES` (`user.id`, `user.name`, `user.mention`, `user.avatar`, `guild.id`, `guild.name`, `guild.avatar`, `guild.banner`, `guild.membercount`, `nowtimestamp`) e `buildActionValues`, que monta os valores a partir de dados simples. O pedido escrevia `{user.metion}`; a chave ficou `user.mention`.

- **Validação:** `templateAdmin` valida templates de usuário com essa lista, no site e no bot. Isso revoga a regra da etapa 1C de que templates de usuário não declaram variáveis.
- **Formato `raw`:** sem escape, só para valores que o bot gera em formato fixo (ID numérico, menção `<@id>`, URL do CDN do Discord com caracteres seguros, número, `<t:N:f>`). Valor fora do formato é descartado em `buildActionValues`; maior que `maxLength` vira vazio. Nomes de usuário e de servidor continuam escapados (Markdown e menções). A revisão por modelo apontou que aceitar qualquer `https://` em valor `raw` permitiria `@everyone` em URL; por isso só `https://cdn.discordapp.com/`.
- **Imagens (revisa os itens 3 e 5 da decisão):** as variáveis marcadas `image: true` (`user.avatar`, `guild.avatar`, `guild.banner`) valem sozinhas nos campos de imagem do embed (miniatura, imagem, ícone do autor e do rodapé). Link clicável, `custom_id` e menu continuam sem variável. Sem valor, a imagem é omitida e um embed que ficaria vazio é descartado. Motivo: o responsável quer ver a foto, o ícone e o banner como imagem, não como link no texto.
- **Entrega de teste:** a entrega pedida pelo painel não tem usuário disparando; o bot (`client.user`) faz o papel do usuário, igual ao preview. Sem isso `{user.avatar}` ficava vazio e a imagem sumia. Uma ação com usuário real passa o membro.
- **Preview no site:** troca as variáveis por valores de exemplo com `renderText`, as mesmas regras do `renderTemplate`. O bot faz o papel do usuário e o servidor é o aberto no painel; o perfil do bot vem de `/users/@me` pelo token do bot (cabe na [decisão do token](site-holds-bot-token.md)) e sai em `/api/session`, com o banner da guilda. Servidor sem banner fica vazio. Detalhes em [editor de mensagens](../project/message-editor.md).
- **Interface:** a lista aparece na aba Variáveis do editor, e o envio ao canal virou a aba Enviar (o botão e o diálogo "Enviar ao canal" da lista saíram).
- **Pendente:** diff sem aprovação do revisor por modelo (veja o doc de estado); sessões do Docker de desenvolvimento não persistem entre recriações.

## Condição de revisão

Reavaliar quando houver emoji em botões, variável em link clicável, ou o roteamento de interações de botões e menus (módulo futuro).

## Entrada e saída de membros (1º de novembro de 2026)

Primeira ação com usuário real: ao entrar ou sair, o bot renderiza a mensagem do servidor com `actionValuesFor(guild, member.user)`, sem variável nova. A mensagem fica em `bot_private.member_event_messages` (não em `message_templates`), para não consumir a cota de modelos nem a lista do painel. Fica sem botões e menus porque `message_components` depende de um modelo dono; incluir Components aqui exige decidir esse vínculo antes. Detalhes em [editor de mensagens](../project/message-editor.md).

**Teste e menções.** O botão **Testar** do painel não faz o site escrever no Discord (o token do bot do site só lê, [decisão](site-holds-bot-token.md)): ele coloca na fila `message_deliveries` uma entrega avulsa com o conteúdo do rascunho (`content`, em vez de `template_name`; exatamente um dos dois), e o bot a publica depois de buscar o membro de `requested_by`, que passa a ser o usuário das variáveis `{user.*}`. O rascunho vale mesmo sem salvar e sem a mensagem estar ligada. Quanto a notificações, o bot envia com `parse: []` e libera só o membro da mensagem (`users: [id]`): `@everyone`, `@here` e cargos nunca notificam, e menção escrita dentro de embed nunca notifica no Discord, então o modelo padrão de Entrada põe `{user.mention}` no texto da mensagem.

## Envio por webhook, com nome e foto (14 de dezembro de 2026)

> **Revisada em 22 de dezembro de 2026:** nome e foto agora ficam salvos no modelo e as mensagens enviadas podem ser editadas. Veja [mensagens enviadas](sent-messages.md); abaixo, o texto original.

Pedido do responsável: nas abas Enviar dos modelos de Embed, enviar a mensagem por webhook com nome e foto (por URL) escolhidos naquele envio, deixando explícito que o bot não gerencia essa mensagem depois. Entrada e saída não segue esse modelo.

- **Escopo:** só o envio de um modelo salvo a um canal (`POST /api/guilds/:guildId/templates/:name/deliveries`, campo opcional `webhook: { name, avatarUrl }`). O site só aceita canal da lista do seletor desse servidor (texto ou anúncio, a mesma checagem de Entrada e saída): fora dela responde 422 `invalid_channel` e nada entra na fila. Nome e foto valem só para aquele pedido e não são guardados no modelo. O Testar de Entrada e saída continua enviando como o bot.
- **Quem envia:** o site não escreve no Discord ([decisão do token](site-holds-bot-token.md)). O pedido entra em `message_deliveries` (colunas `webhook_name` e `webhook_avatar_url`, migration `20261214140000_delivery_webhook_identity.sql`) e o bot publica. O bot cria, ou reaproveita, um webhook próprio (`Kuruttina`) no canal, ou no canal-pai quando o destino é uma thread, e o guarda só em memória: o token do webhook nunca vai para o banco, para log nem para resposta. Sem a permissão Gerenciar webhooks no canal, a entrega falha com `webhook_missing_permission`. O webhook fica no canal depois do envio (conta no limite de 15 webhooks por canal do Discord) e é reaproveitado nos envios seguintes; para tirá-lo, apague pelo Discord, e o próximo envio cria outro. O log "Webhook criado" credita quem pediu o envio, não o bot (registro de ação própria, como nos comandos de moderação). Webhook criado pela aplicação pode enviar botões e menus.
- **Validação** (`packages/message-templates/webhook.js`, a mesma no site, no bot e, em parte, nos CHECKs do banco): nome de 1 a 80 caracteres, sem `clyde` nem `discord` (regra do Create Webhook na documentação do Discord, aplicada também ao nome de envio), sem variável nem caractere de controle. Foto: `https://` literal, sem variável, credencial, porta, fragmento, IP, host sem ponto ou local, e com extensão png, jpg, jpeg, webp ou gif. Os campos `username` e `avatar_url` do Execute Webhook não têm regra publicada na documentação; as de foto são nossas. O bot revalida o que lê da fila (`invalid_webhook`).
- **Risco aceito:** a validação não prova que o conteúdo do link é inofensivo, e o Discord baixa a imagem. O bot não busca a URL (sem SSRF do nosso lado). O painel avisa para só usar fontes confiáveis e só carrega a foto na prévia depois que a URL passa na validação.
- **Limite de produto:** mensagens por webhook não são gerenciadas pelo bot (editar, apagar). O aviso fica fixo no painel de envio. Tecnicamente quem tem o token do webhook pode editar e apagar o que ele enviou; o bot guarda o token só em memória e não usa isso. Ações de botão que editam ou apagam a mensagem (`edit_message`, `delete_message`) em mensagens de webhook não foram exercitadas contra o Discord.
- **Uma entrega por pedido** (revisão de 14 de dezembro de 2026, item A2; migration `20261215010000_message_deliveries_claim.sql`): o bot reivindica o pedido mudando o status de `pending` para `sending` na mesma operação (`FOR UPDATE SKIP LOCKED`) e só conclui o que está em `sending`. Se o envio sair e a marcação falhar, ou o bot reiniciar no meio, o pedido não volta a ser enviado: depois de 5 minutos em `sending` ele vira falha `unknown_outcome`, porque pode ter saído.
- **Códigos de falha novos na fila:** `invalid_webhook`, `webhook_missing_permission`, `webhook_unsupported_channel`, `webhook_failed`. Quando o envio falha (`webhook_missing_permission` ou `webhook_failed`), o bot registra `webhook_send_failed` no log com o código numérico da API do Discord (`apiCode`) e o nome do erro, nunca a mensagem do Discord, que pode trazer a URL com o token. No pedido, um `webhook` que não seja objeto ou que traga campo além de `name` e `avatarUrl` recebe `invalid_json`.
- **Quem pediu precisa poder falar no canal** (revisão de 14 de dezembro de 2026, item N1): o site só confere, no login, que a pessoa gerencia o servidor. Antes de qualquer entrega (modelo salvo, por webhook ou não, e o Testar de Entrada e saída), o bot busca o membro de `requested_by` e exige Ver canal e Enviar mensagens no destino (Enviar mensagens em tópicos quando o destino é uma thread). Fora do servidor, a entrega falha com `requester_not_found`; sem a permissão, com `requester_missing_permission`. Sem isso, quem não vê um canal de staff poderia postar lá pelo bot, inclusive com nome e foto de outra pessoa.

