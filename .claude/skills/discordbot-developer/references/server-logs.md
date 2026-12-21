# Logs do servidor

Leia ao criar, alterar ou revisar um evento de log, uma regra de conflito ou a entrega dos embeds. Decisão e limites: [logs do servidor](../../../../docs/decisions/server-logs.md). Falas e emojis: as regras de [personalidade](../../../../docs/project/bot-personality.md) e o [catálogo de emojis](../../../../docs/project/emoji-catalog.md) valem para o embed (é mensagem ao usuário, não log de terminal).

## Fluxo

`Gateway → candidato (events/logs/logEvents.ts) → resolvedor (application/logs/resolver.ts + rules.ts) → entrada → remetente (infrastructure/discord/logs/logSender.ts) → embed (application/logs/render.ts)`.

O tratador do Gateway só descreve o que viu e nunca decide. Quem escolhe qual log é o certo é a regra da chave. Chave sem regra em `LOG_RULES` sai na hora.

## Adicionar um evento

1. `application/logs/events.ts`: nova entrada em `LOG_EVENTS` (categoria, nível, emojis, título, frase e campos). A chave `categoria.evento` é a mesma gravada no banco. O primeiro emoji precisa ter alternativa Unicode no resolver (`commandContext.ts`); os outros são complementos. Campo cujo `{valor}` falta some; a frase nunca some. Cargo entra nos `values` pelo nome (`roleLabel`), nunca como `<@&id>`: apagado o cargo, a menção vira "@cargo desconhecido", inclusive nos logs já enviados.
2. `events/logs/logEvents.ts`: um tratador que monta o candidato (`values` já formatados, `subjectId`/`channelId`/`roleId` para casar com o audit log, `actor` só quando o próprio evento prova quem foi). Candidato novo passa por `submit`, que ignora servidor sem log ligado.
3. Se o fato pode coincidir com outro, regra em `rules.ts`. Sem regra, não use `AuditKind` novo à toa: cada um é uma leitura do audit log.
4. Teste em `tests/log-resolver.test.ts` (regra) e `tests/log-events.test.ts` (tradução). Não há tabela de falas para atualizar à mão: `events.ts` é a fonte.

## Escrever uma regra

- Autor: primeiro quem pediu a um command do bot (`ownActions`), depois o executor do audit log, depois o autor que o candidato já trazia, senão não identificado. Nunca afirme um executor sem evidência.
- `lookup` consome uma unidade da entrada do audit log (entradas agrupadas têm contagem); use `consume: false` só para consultar. Em conflito entre candidatos, use `isPending` e `emittedRecently` para consultar e `claim` só quando a regra for emitir o log do outro. Nunca suprima um candidato sem garantir que o outro será emitido, nas duas ordens de chegada.
- Falha na regra cai no log padrão; a regra não precisa capturar erro de leitura do audit log, `lookup` já devolve `unavailable`.

## Commands que agem a pedido de alguém

Ban, kick, timeout, untimeout, unban e limpeza passam o `executorId` a `createChannelContext`, e os adaptadores avisam `ownActions` antes de agir. Command novo que mude o servidor e deva aparecer no log com a pessoa (e não o bot) faz o mesmo.

## Fatos que o Gateway não entrega

- **Fim de castigo:** não existe evento no Gateway. `logEvents.ts` agenda o fim de cada castigo visto e emite `moderation.timeout_expired`; remoção, troca ou saída do membro cancelam. Teste com `vi.useFakeTimers`.
- **Imagem de mensagem apagada:** `infrastructure/discord/logs/attachmentCopier.ts` baixa as imagens na hora da exclusão (endereço do anexo e, se falhar, o proxy), e o log as reanexa como spoiler via `LogCandidate.files` / `LogEntry.files`; nada é guardado. Campo de texto fiel ao original usa `long: true` em `events.ts` (o render continua em "(continuação)" até 6000 no total). Mudou campo do catálogo: espelhe em `apps/site/.../logs/log-catalog.ts` (o teste de paridade em `tests/logsApi.test.ts` falha se divergir). Figurinhas (`message.stickers`) seguem o mesmo caminho: PNG, APNG e GIF são copiados do CDN e anexados ocultos; a Lottie (JSON) só aparece pelo nome. Mensagem fora do cache (parcial) não traz figurinha nem texto. O campo "Em resposta a" traz autor e trecho (até 200 caracteres) da mensagem respondida, do cache ou de uma busca de até 1,5 s; sem isso, só o link.
- **Texto de mensagem fora do cache:** `infrastructure/discord/logs/messageStore.ts` guarda texto, autor e resposta cifrados em `bot_private.message_log_cache` (`messageCipher.ts`, chave `MESSAGE_CACHE_KEY`), só onde `MESSAGE_COPY_KEYS` (`logEvents.ts`) está ligado e fora dos canais de log. `MessageDelete` sempre chama `take` (a linha sai com o log) e usa a cópia quando a mensagem é parcial; `MessageUpdate` usa `peek` para o "antes" e regrava a cópia com o texto novo. Exclusão em massa, canal, tópico e servidor apagados chamam `forget`. Não leia o banco direto no tratador: passe pela loja, que espera o lote em gravação. Teste com `tests/message-store.test.ts` e a tabela em `npm run test:database`.
- **Imagens no embed:** os logs de foto, banner, ícone e fundo de convite passam por `submitPictures` em `logEvents.ts`, que, com o log ligado, chama `infrastructure/discord/logs/beforeAfterImage.ts` na hora do evento: baixa antiga e nova (allowlist do CDN, limites de tempo, tamanho e pixels; ver o arquivo) e monta com `sharp` uma imagem só, antiga à esquerda e nova à direita. Ela vai em `LogImages.combined`; o render aponta `embed.image` para `attachment://antes-e-depois.png` e tira a miniatura, e o remetente a anexa sem spoiler. Sem montagem, `image` (nova) e `thumbnail` (anterior) seguem por endereço do CDN. Os textos dos espaços vazios são contornos prontos em `placeholderText.ts`, porque o contêiner não tem fontes. Evento novo de troca de imagem usa `submitPictures` com o formato da metade (`square`, `profileBanner`, `wide`). Perfil global (`UserUpdate`) e do servidor (`GuildMemberUpdate`) são eventos distintos por causa do Nitro; banner global não tem log, porque o Discord não o manda nos eventos (só em `GET /users/{id}`); compare `before.partial` antes de ler hashes (membro parcial tem `avatar = null` e geraria log falso). `guild_update` é lido com `consume: false` em `byAudit`, porque uma entrada traz vários campos; `GuildSettings` e `describeGuildSettings` (`application/logs/guildSettings.ts`) montam as linhas "antes → depois" de `server.update`.
- **Sem evento do Discord:** modelo do servidor é lido por polling (`pollTemplates` em `logEvents.ts`, 5 min, primeira leitura só de referência). Webhooks chegam como `webhook.update` genérico e a regra `webhookChange` troca a chave pelo audit log. Convite usado na entrada vem de `inviteUsedBy` (compara usos de `guild.invites.fetch()` com o registro `knownInvites`).
- **Latência:** janela do resolvedor `DEFAULT_WINDOW_MS` (1 s) mais envio em rajada de até 4 por 5 s por canal; atraso acima de 5 s gera `log_slow`.

## Validação

`npm run typecheck`, `npx vitest run tests/log-resolver.test.ts tests/log-events.test.ts tests/log-render.test.ts tests/log-sender.test.ts tests/attachment-copier.test.ts tests/message-store.test.ts tests/before-after-image.test.ts` e, para a tabela, `npm run test:database` (o `initdb` não roda como root: use um usuário comum). Os logs reais só se verificam num servidor de teste com a permissão Ver registro de auditoria; registre se isso não foi feito.
