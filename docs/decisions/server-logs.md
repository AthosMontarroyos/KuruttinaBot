# Logs do servidor

Status — 6 de dezembro de 2026: aprovada pelo responsável pelo projeto durante o planejamento. O catálogo, as falas e as regras estão em `apps/bot/src/application/logs/`; a configuração no banco está em `bot_private.guild_log_events`. A página de configuração no site (etapa 3) ainda não existe: por ora a tabela só é preenchida pelo painel futuro ou à mão.

## Decisão

O bot posta, num canal escolhido pelo servidor, um embed para cada evento do catálogo (membros, moderação, mensagens, voz, canais, cargos e servidor). Isto não é o log de terminal do bot (ver [logs humanos do bot](human-readable-bot-logs.md)).

- **Só postar.** O log vai ao Discord e não é gravado no banco. O banco guarda só a configuração (evento ligado ou desligado e canal). Guardar histórico exigiria retenção e tratamento de dado de terceiros e só se justifica se o site passar a exibi-lo.
- **Mensagem apagada e editada fiéis ao original.** O texto sai inteiro, sem corte em 1024 caracteres: continua em campos seguintes até o limite de 6000 do embed (antes e depois de uma edição dividem esse espaço). A mensagem apagada mostra também a resposta a que pertencia. As **imagens** não são guardadas: quando a mensagem é apagada, o bot copia cada imagem do Discord na hora (até 8 MB cada), reanexa ao log como spoiler (até 4 imagens e 8 MB) e descarta a cópia, que só existe na memória durante o envio. Se o Discord já tiver removido o arquivo, tenta o endereço alternativo do anexo e, se nenhum responder, o log diz que a imagem não pôde ser recuperada (a taxa de sucesso depois da exclusão não foi medida). O bot não gera imagem de comparação e não grava nada em disco, no banco nem em cache. Imagem que não pôde ser recuperada, arquivo que não é imagem e arquivo grande demais ficam descritos pelo nome e tamanho. Risco aceito: o bot reenvia ao canal de log o que a pessoa enviou, inclusive conteúdo impróprio; por isso o arquivo sai como spoiler e o canal de log deve ser restrito à equipe.
- **Fim do castigo.** O Discord não avisa quando um castigo termina sozinho, então o bot agenda o fim de cada castigo que vê (`events/logs/logEvents.ts`) e posta "Castigo terminou" na hora. Castigo removido ou trocado antes do fim, ou membro que saiu, cancela o aviso; ao ligar, o bot retoma os castigos dos membros que tem em memória. Reiniciar o bot perde os avisos de castigos que terminam enquanto ele está fora do ar.
- **Texto de mensagem em cache de memória.** O conteúdo de mensagens apagadas e editadas só aparece enquanto a mensagem está no cache do bot (50 por canal, varridas depois de 1 hora; `MESSAGE_CACHE_PER_CHANNEL` em `bootstrap.ts`). Fora do cache, o log diz "Conteúdo indisponível" e não afirma quem apagou.
- **O autor fica no slot de autor do embed**: quem executou a ação. Com uma pessoa só, é ela. Cargo gerenciado (aplicativo, impulso, integração) tem "Discord" como autor. Sem evidência, "Autor não identificado" com o ícone do servidor. O alvo fica na frase e no campo Membro.
- **O mesmo fato nunca vira dois logs.** O Gateway só descreve o que viu (candidato); o resolvedor espera uma janela curta (1 s) para consultar o audit log e escolhe o log certo. Sem regra para o evento, ele sai na hora. Sem evidência, ou com o audit log indisponível, vale o log padrão e nunca se afirma o que não foi provado.
- **Cores**: [cores dos embeds](embed-colors.md). Cada evento tem um nível; uma regra pode sobrescrevê-lo.

- **Apagar um log do bot não gera log.** Mensagens do próprio bot são ignoradas, e, num canal configurado para receber logs, também a exclusão (ou apagamento em massa) de mensagem sem autor conhecido, porque um log antigo pode já ter saído do cache. Sem isso, apagar um log geraria "Mensagem apagada" no mesmo canal, que apagado geraria outro. Mensagem de outra pessoa apagada num canal de log continua registrada.

## Limites conhecidos

- O log sai 1 segundo depois do fato nos eventos que têm regra (o resto sai na hora); a janela era de 2 s e caiu para 1 s depois de teste real, que achou os logs lentos. Se o audit log demorar mais que a janela, o log sai sem autor, nunca com autor errado. O envio respeita 4 mensagens a cada 5 s por canal: rajadas pequenas saem na hora, e um aviso `log_slow` no logger interno marca o log que sair com mais de 5 s de atraso. O que ainda espera a janela quando o bot desliga ou reinicia é perdido.
- O audit log não aponta a vítima de "desconectado da call" e "movido"; a vítima vem do Gateway (quem saiu ou foi movido). Com uma saída só na janela, o cruzamento é exato. Com várias saídas simultâneas da mesma call e menos desconexões que saídas, o log de desconexão forçada nunca se perde, mas nomeia todos os que saíram juntos, sem apontar um só. A movimentação forçada segue a mesma regra: várias pessoas indo à mesma call na mesma janela, com menos movimentações no audit log que pessoas, geram um log de "movido" que nomeia todas.
- O audit log agrupa apagamentos seguidos numa entrada com contagem. Depois de um reinício, a primeira exclusão por moderador dentro de um grupo antigo pode ser classificada como exclusão do próprio autor.
- Ler o audit log exige **Ver registro de auditoria**; receber convites criados e excluídos exige permissões de gerenciamento no servidor. Sem elas, os logs afetados seguem o padrão.
- O silêncio de voz escolhido pelo próprio membro não gera log, só o imposto por moderador. Microfone e áudio são eventos separados: `voice.muted` / `voice.unmuted` (microfone silenciado e liberado) e `voice.deafened` / `voice.undeafened` (áudio desativado e liberado). Antes, `voice.muted` e `voice.unmuted` cobriam os dois com um campo "Tipo" e geravam dois logs iguais quando o moderador fazia os dois; quem já tinha esses eventos ligados continua recebendo só os de microfone e precisa ligar os de áudio na página Logs. Backup do servidor não faz parte do sistema.

## Intents e impacto

Novos intents: `GuildModeration`, `GuildVoiceStates`, `GuildInvites` e `GuildExpressions`, além de `Partials.Message`. O bot passa a guardar um cache curto de mensagens, que antes era zero. `GuildMembers` e `MessageContent` já eram usados.

## Pendente

- Página de configuração no site (etapa 3).
- O emoji `voice` existe na aplicação (confirmado pelo responsável), mas o [catálogo de emojis](../project/emoji-catalog.md) ainda não o lista; quem mantém o catálogo deve incluí-lo.
- Os grupos de permissões de canal e cargo alterados abrem com `sucess` (✅), `error` (❌) e `neutral` (➖) mais a palavra (Permitidas, Negadas, Neutras, Removidas), por decisão do responsável de priorizar a leitura rápida do log. `neutral` ainda não existe nas aplicações Discord: o resolver devolve só o ➖ Unicode. O Agente Responsável por Ops pode criar o emoji `neutral` e listá-lo no [catálogo](../project/emoji-catalog.md); até lá nada quebra. Nos valores, o emoji é escrito como `{emoji:nome}` e resolvido ao enviar.
- A atribuição de cada evento a um nível de cor ainda é a proposta registrada em `events.ts`.
