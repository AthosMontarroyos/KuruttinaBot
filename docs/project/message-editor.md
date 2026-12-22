# Editor de mensagens e variáveis

Estado implementado em 30 de outubro de 2026. A decisão e os motivos estão em [templates de mensagem](../decisions/message-templates.md); o procedimento de trabalho está na skill `website-developer`.

## Variáveis de ação

A lista única está em `packages/message-templates/variables.js` (`ACTION_VARIABLES`) e é o que o bot preenche e o site valida e mostra. Nada copia essa lista: o site importa de `@kuruttina/message-templates/variables` e `/render` (subpaths do pacote; `apps/site/tsconfig.json` tem `allowJs` por isso). Variável nova entra só ali, com teste em `tests/message-variables.test.ts`.

- **Texto:** vale em mensagem, título e descrição do embed, nome e valor de campo, rodapé, nome do autor e rótulo de botão.
- **Imagem:** `{user.avatar}`, `{guild.avatar}` e `{guild.banner}` (marcadas `image: true`) valem sozinhas em miniatura, imagem, ícone do autor e ícone do rodapé. Em link clicável (URL do título, do autor, de botão), `custom_id` e menu, variável continua proibida.
- **Sem valor:** o texto fica vazio; o campo de imagem é descartado; um embed que sobra vazio é removido do envio (o Discord o recusa).

## Editor (`apps/site/src/components/message-editor/`)

- **Abas:** Visual, Exportar, Variáveis e Enviar. **Exportar** traz o JSON da mensagem (a antiga aba JSON) e, abaixo, a seção Exportar quando quem usa o editor passa `exportPanel`. **Variáveis** (`TemplateGuide.tsx`) é só a lista; clicar copia `{chave}`. O editor aceita `variables` (lista da aba e da prévia, padrão `ACTION_VARIABLES`) e `sampleValues` (valores de exemplo extras da prévia): as mensagens de ticket usam `TICKET_MESSAGE_VARIABLES` de `@kuruttina/message-templates/ticket-config`. **Enviar** só aparece quando quem usa o editor passa `sendPanel`; no painel de modelos ela escolhe um canal (`ChannelSelect`) e pede a entrega da versão **salva**. Em modelo novo, avisa que é preciso salvar antes; com alterações pendentes, avisa que o envio usa a versão salva.
- **Preview** (`preview-values.tsx`): troca as variáveis por valores de exemplo, para o texto e para os campos de imagem. O bot faz o papel do usuário (nome, ID, foto, `@nome` no lugar da menção) e o servidor é o aberto no painel (nome, ID, ícone, banner, membros); `{nowtimestamp}` vira data curta em pt-BR. Servidor sem banner mostra o ícone vazio, sem erro. Se o texto inteiro ficar vazio, o campo mostra a chave para continuar clicável. O cabeçalho da mensagem usa o nome do bot.
- **Dados do preview:** vêm de `GET /api/session`. A resposta autenticada traz `guilds[].bannerUrl` (pode faltar em sessão gravada antes do campo) e `bot { id, name, avatarUrl }`, lidos pelo token do bot em `/users/@me` e guardados 10 minutos em `server/auth.ts` (falha guarda 30 segundos; sem token, o campo `bot` não vem e o preview usa "Kuruttina"). O ID do usuário continua fora da resposta.
- **Lista de modelos** (`dashboard/[serverId]/embeds/templates/view.tsx`): some enquanto se cria ou edita um modelo. Cada item tem Editar e uma lixeira vermelha no hover; o botão "Enviar ao canal" e o diálogo antigo de envio saíram (o envio é pela aba Enviar). A tela de detalhe mantém Ver JSON, Editar e Apagar em texto. A lixeira de pasta também fica vermelha no hover.
- **Sessão expirada:** se a lista falha com `unauthenticated`, mostra "Sua sessão expirou" e leva ao `/login`; qualquer outra falha mantém "Não foi possível falar com o servidor agora".

## Ordem dos embeds

Cada embed tem ▲ e ▼ no cabeçalho para trocar de lugar com o vizinho (`moveItem` de `src/lib/move.ts`); a ordem do editor é a ordem do envio. Nas opções de um menu de Components, o modal de configuração tem os mesmos botões.

## Autocompletar e menções (1º de novembro de 2026)

Nos campos de texto do editor (mensagem, título, descrição, nome e valor de campo), digitar `:` abre os emojis personalizados do servidor aberto e dos outros servidores em comum (os mesmos do seletor de emoji, com o nome do servidor ao lado; os padrão não entram), `#` os canais (texto e voz; categorias não) e `@` os cargos (membros ficam de fora). O painel (`SuggestionPanel.tsx`) abre embaixo do campo; digitar filtra sem diferenciar maiúsculas nem acentos, setas navegam, Enter ou Tab escolhem e Esc fecha só o painel daquele gatilho (apagado o gatilho, ou com o cursor fora dele, o próximo abre o painel de novo). O gatilho só vale no começo do texto ou depois de espaço, para não disparar em "12:30", links ou `{user.mention}`. Autor e rodapé do embed ficam sem autocompletar, porque o Discord não mostra emoji nem menção ali.

- **Texto inserido:** `<#id>` (canal), `<@&id>` (cargo) e `<:nome:id>` ou `<a:nome:id>` (emoji). A lógica pura (`detectTrigger`, `filterSuggestions`, `mentionText`, `applySuggestion`, `keepDismissed`) está em `autocomplete.ts`, com testes em `tests/message-autocomplete.test.ts`.
- **Prévia:** `parseInline` (`markdown-format.ts`) reconhece esses quatro formatos e `<@id>`; o emoji vira imagem do CDN, o canal `#nome` e o cargo `@nome` com a cor dele. Canal ou cargo que não está na lista aparece como `#canal` ou `@cargo`.
- **Dados:** `guild-resources.tsx` (`GuildResourcesProvider`, dentro do `PreviewProvider`) busca cada lista uma vez por servidor, só quando é preciso (gatilho aberto ou menção no texto), em `/api/guilds/:guildId/channels|voice-channels|roles|emojis`.
- **Notificação:** a menção só notifica quem o bot deixa (veja Entrada e saída). Cargo e canal aparecem destacados, mas o bot envia com `parse: []`, então cargo nunca é notificado; menção dentro de embed nunca notifica.

## Enviar como webhook (14 de dezembro de 2026; revisado em 22 de dezembro de 2026)

**Atualização (v0.6.0):** o webhook tem aba própria, **Webhook** (`WebhookPanel`): interruptor, nome, foto e prévia do perfil, salvos junto com o modelo (`webhook_name` e `webhook_avatar_url` em `message_templates`). A aba **Enviar** só escolhe o canal e mostra "Será enviado como …". As mensagens enviadas aparecem em Mensagens, **Enviadas** (`embeds/sent/view.tsx`), onde podem ser editadas. Veja a [decisão](../decisions/sent-messages.md). O texto abaixo é o original e vale no que não contradiz isso.

A aba **Enviar** dos modelos (`SendPanel`, em `embeds/templates/TemplateModals.tsx`) tem o interruptor **Enviar como webhook**, com **Nome do webhook** e **Foto (link da imagem)**, a **Prévia do perfil** (a mensagem com o nome e a foto escolhidos, via `MessagePreview` com `profile`) e o aviso fixo de que o bot não gerencia a mensagem. Nome e foto valem só para aquele envio; Entrada e saída não tem essa opção. A foto só é carregada na prévia depois de passar na validação (`@kuruttina/message-templates/webhook`); antes disso a prévia mostra a inicial do nome. Regras, motivo e limites estão na [decisão](../decisions/message-templates.md). O atalho **Enviar** na tela de detalhe do modelo (ao lado de Ver JSON, Editar e Apagar) abre o editor já nessa aba (`initialPanel="send"` do `MessageEditor`). Desenho em "Painel do servidor": páginas Mensagens — Templates (detalhe do modelo e aba Enviar, claro, escuro e celular).

## Entrega no bot

`deliveryPoller.ts` renderiza o template com `ACTION_VARIABLES` antes do `toCommandReply`; com `webhook` no pedido, o envio passa por `webhookSender.ts`. `actionValuesFor(guild, user?)` (`actionValues.ts`) converte objetos do discord.js em valores. A entrega pedida pelo painel não tem usuário disparando, então o bot (`client.user`) faz esse papel, igual ao preview. Uma ação com usuário real (entrada de membro, por exemplo) passa o membro como segundo argumento.

## Entrada e saída de membros (1º de novembro de 2026)

Seção **Entrada e saída** do painel (`dashboard/[serverId]/member-events/view.tsx`): duas abas (Entrada e Saída), cada uma com interruptor, canal (`ChannelSelect`), "Ignorar bots" e o mesmo `MessageEditor` dos modelos, com `allowComponents={false}` (sem Action Rows: o mapa de Components é amarrado a um modelo salvo, então botões e menus ficam fora desta mensagem). O botão "Clonar de um template" (prop `headerAction` do editor) abre `CloneTemplateDialog`: lista os templates de Mensagens, e ao confirmar `cloneTemplateContent` copia texto e embeds, tira os componentes e remonta o editor; nada é gravado até Salvar.

- **Persistência:** `bot_private.member_event_messages`, uma linha por servidor e evento (`join` ou `leave`), com o JSON da mensagem, o canal e a versão (concorrência otimista). O site grava (`/api/guilds/:guildId/member-events[/:event]`, `server/member-events.ts`); o bot só lê.
- **Variáveis:** as mesmas de `ACTION_VARIABLES`, sem nenhuma nova. `{user.*}` é quem entrou ou saiu, `{guild.membercount}` é a contagem já depois da entrada ou saída (o discord.js atualiza `memberCount` antes de emitir o evento), `{nowtimestamp}` é o momento e `{guild.*}` é o servidor.
- **Bot:** `events/members/memberEvents.ts` trata `GuildMemberAdd` e `GuildMemberRemove`, renderiza com `actionValuesFor(guild, member.user)` e envia com `allowedMentions: { parse: [], users: [member.id] }`: só o membro da mensagem é notificado (`@everyone`, `@here` e cargos seguem bloqueados). O Discord nunca notifica menção escrita dentro de um embed, só a do texto da mensagem; por isso o modelo padrão de Entrada traz `{user.mention}` no texto. O botão **Testar** (`POST .../member-events/:event/test`) grava uma entrega avulsa em `message_deliveries` (coluna `content`) e o `deliveryPoller` a envia usando o membro de `requested_by` nas variáveis e como único notificável. Falha (canal apagado, sem permissão) só gera log `member_event_failed`.
- **Intent:** exige o **Server Members Intent** (privilegiado) ligado no Developer Portal de cada bot, além de `GatewayIntentBits.GuildMembers` no `bootstrap.ts`. Sem ele o Discord não envia os eventos.

## Limites conhecidos

- A revisão por modelo do diff desta funcionalidade não foi aprovada (o revisor recusou arquivo novo fora do formato de diff). As correções apontadas foram feitas e os testes passam, mas o diff final não foi revisado de novo.
- As sessões do painel ficam no banco e sobrevivem à recriação dos contêineres (veja [referência de deployment](../../.claude/skills/project-operations/references/deployment.md)).
- O preview não reproduz tudo do Discord: a variável `{user.mention}` aparece como `@nome` sem destaque e o timestamp como data fixa do momento. Menção de canal, cargo e emoji escolhida no autocompletar é desenhada com destaque (veja Autocompletar e menções).

## Seletor de emojis

`EmojiPanel` (painel reutilizável: abas de categoria, busca, tons de pele e emojis do servidor) e `EmojiPicker` (gatilho com popover que usa o painel) estão em `apps/site/src/components/selectors/`. Os emojis padrão vêm de `emojibase-data/pt/compact.json`, carregado por `EmojiPanel.tsx` só na primeira abertura do painel (import dinâmico, chunk separado); a montagem das categorias, a busca e os tons (`emoji-data.ts`) são funções puras, testadas em `tests/emoji-data.test.ts`. Escolher um emoji padrão grava `{ name }`; um emoji do servidor grava `{ id, name, animated? }`.

**Emojis de outros servidores (21 de dezembro de 2026).** O painel mostra uma aba por servidor em comum (que a pessoa administra e onde o bot também está), com foto ou iniciais, depois da aba do servidor aberto; a busca varre todos. A lista vem de `GET /api/guilds/:guildId/shared-emojis` (`server/guild.ts`), montada com `auth.getCommonGuilds` (servidores da sessão cruzados com os do bot) e `discord.listEmojis`; servidor sem emoji ou que falha no Discord fica de fora, no máximo 25. Ao salvar um modelo, `findUnknownEmojis` (`server/templates.ts`) aceita emoji do servidor aberto ou de qualquer servidor em comum. Não há desenho desse painel no artefato (o fluxo de design foi dispensado por pedido do usuário). Não verificado: se botões e menus com emoji externo aparecem no Discord sem a permissão "Usar emojis externos" no canal.

## Exportar e importar modelos com Components (21 de dezembro de 2026)

O pacote leva o modelo, os modelos que ele cita (ações antigas e funções de Components) e os botões e menus que usam. Código: formato, leitura e planejamento em `packages/message-templates/portable.js` (puro, com testes em `tests/template-portable.test.ts`); gravação numa transação só em `packages/database/template-import.js` (`database.templateImport.importBundle`); rotas em `apps/site/server/template-portable.ts` (`/api/guilds/:guildId/template-bundles`: baixar, importar e `:name/transfer` para exportar direto a outro servidor).

- **O que não viaja:** cargos, canais, grupos e categorias de cargos, tipos de ticket e usuários. A função que exige algum deles chega como [função pendente](../decisions/pending-functions.md), só com o tipo e os valores que valem em qualquer servidor (booleanos e modelos citados, ligados por referência). Menções `<@&id>`, `<#id>` e `<@id>` saem do texto, o emoji personalizado que o destino e os servidores em comum não têm sai do botão, e todo `custom_id` é gerado de novo.
- **Nomes:** o modelo principal ganha o nome escolhido no diálogo (se já existe, a API responde 409 `duplicate` e a pessoa renomeia); modelos citados e Components com nome repetido ganham sufixo (`-2`, ` (2)`) e nunca reaproveitam um existente. Cota estourada ou nome em corrida desfaz tudo (409 `quota` ou `conflict`).
- **Autorização:** exportar e importar exigem administrar o servidor da rota; `transfer` exige que o destino seja outro servidor da sessão onde o bot está (`auth.getCommonGuilds`). O arquivo é dado de fora: `parseBundle` confere a forma exata, os limites (512 KB, 10 modelos, 50 botões e 50 menus) e valida cada modelo como o editor; o que é de servidor é descartado em vez de recusado.
- **Tela:** aba **Exportar** do editor (resumo, pendências, escolha do servidor de destino, **Baixar arquivo**) e **Importar modelo** na lista (`TemplateBundle.tsx`). A exportação usa a versão salva. Desenho no artefato do painel, página "Mensagens: exportar e importar".
- **Não verificado:** a tela no navegador e uma exportação entre dois servidores reais; o comportamento de botão e menu com emoji de outro servidor sem a permissão "Usar emojis externos" no canal.
