# Tickets

## Contexto

O servidor quer abrir tickets (suporte, denúncia e outros) pelo próprio bot, sem depender de um bot de tickets externo combinado com outro bot de mensagens. O painel, as explicações de cada tipo e a confirmação já são montados à mão em **Mensagens** com templates e Components (`send_message`). Falta a peça que abre o ticket em nome de quem clicou e o ciclo de vida dele.

## Decisão

Status — 20 de dezembro de 2026: escopo e decisões respondidos pelo responsável no planejamento; implementação em PR, ainda sem teste em servidor real. O plano completo está no Notion (página "Proposta — Sistema de Tickets").

- **O bot não monta painel nem confirmação.** Tudo que o membro vê antes da abertura é template do servidor, encadeado por Components. O sistema acrescenta só a função de Component **Abrir ticket** (`open_ticket`, config `{ ticketTypeId }`), escolhida no mesmo seletor das outras funções. Exemplo: select com um tipo por opção → `send_message` com o painel do tipo → botão "Abrir" → `send_message` com a confirmação → botão "Confirmar" → **Abrir ticket**.
- **Abrir sem o painel** (uso raro, no modelo do Ticket Tool): membro usa `/abrir-ticket tipo:` (autocomplete com os tipos ativos do servidor) ou `k!abrir-ticket <tipo>`; staff abre em nome de alguém com `/ticket abrir membro: tipo:` ou `k!ticket @membro <tipo>`. Slash e prefixo no mesmo executor.
- **Tipos de ticket** configurados só pelo site (seção **Tickets**), no modelo de [o site configura, o bot executa](site-owns-template-config.md): nome, ativo, cargos de staff (1 a 10), modo, padrão de nome, as cinco mensagens do tipo e limite de tickets abertos por pessoa (1 a 5). Até 25 tipos por servidor. Fora da seção Tickets, a pessoa só cria os cargos (no Discord).
- **Seção Tickets em três abas:** Tipos, Painel e Monitoramento.
- **Painel central** (aba Painel): a mensagem pública com select ou botões para abrir tickets. É salva como um template normal de Mensagens (aparece lá também e conta na cota), marcada como painel de tickets, e é editada com o mesmo editor: embeds, Components com todas as funções (inclusive Abrir ticket e Enviar mensagem para detalhes e confirmação), JSON com exportação, variáveis e envio ao canal, por webhook ou não. Pode começar de um modelo pronto ou ser copiada de uma mensagem existente. Mais de um painel por servidor é permitido.
- **Mensagens do tipo:** boas-vindas, confirmar fechamento, ticket fechado, confirmar exclusão e ticket apagado. Cada uma nasce com um **modelo pronto** genérico e pode virar uma mensagem existente de Mensagens ou uma personalizada, editada na própria página com o editor de mensagens que já existe. As personalizadas ficam dentro do próprio tipo (`ticket_types.messages`) e não contam na cota de templates (como [entrada e saída](message-templates.md)). O bot usa só texto e embeds dessas mensagens e acrescenta os botões do ticket (Fechar e Assumir; Fechar, Fechar com motivo e Cancelar; Reabrir e Apagar; Apagar e Cancelar). Variáveis novas, só nessas mensagens: `{ticket.number}`, `{ticket.type}`, `{ticket.channel}`, `{ticket.opener}`, `{ticket.claimer}`, `{ticket.closer}` e `{ticket.reason}`, com as mesmas regras de escape das demais.
- **Modo canal:** canal de texto novo na categoria escolhida. Permissões: `@everyone` sem ver; autor, cargos de staff e o bot com ver, enviar e ler histórico.
- **Modo tópico:** tópico privado num canal de texto escolhido. O autor é adicionado; a staff só é **marcada pelo cargo** na mensagem de boas-vindas, o bot não adiciona membros. Quem tem Gerenciar tópicos vê todos os tópicos privados; se a marcação de cargo dá acesso a quem não tem essa permissão ainda precisa ser verificado em servidor real.
- **Nome:** padrão com `{numero}` (obrigatório), `{tipo}` e `{usuario}`. Numeração por tipo, com 4 dígitos (`denuncia0001`); número de abertura que falhou não volta. O nome passa por sanitização para nome de canal (sem acento, `[a-z0-9_-]`, até 100 caracteres), o que também neutraliza menções e Markdown vindos do nome de usuário.
- **Ciclo de vida:** no ticket, botões **Fechar** (abre a confirmação; "Fechar com motivo" abre um modal) e **Assumir**. Apagar também pede confirmação e avisa antes de apagar. O **autor pode fechar** e, ao fechar no modo canal, deixa de ver o canal; no modo tópico, o tópico é trancado e arquivado. **Reabrir e apagar são só da staff** (cargo do tipo ou Gerenciar canais). Comando de staff: `/ticket fechar|adicionar|remover|renomear`.
- **Anti-abuso:** trava contra duplo clique, 1 abertura a cada 10 s por pessoa e 10 por servidor, limite de abertos por pessoa e tipo conferido em transação com lock, e teto de 200 tickets não apagados por servidor. Menções liberadas só para o autor e os cargos de staff do tipo; `@everyone` e `@here` nunca.
- **Persistência:** `bot_private.ticket_types` (site escreve, bot lê), `bot_private.ticket_counters` (só o bot) e `bot_private.tickets` (bot escreve; o site só lê, para o monitoramento). RLS forçada por servidor. O motivo do fechamento não é gravado: vai só no log.
- **Monitoramento no site:** aba somente leitura com os tickets do servidor (canal, tipo, status, quem abriu, quem assumiu, datas), para quem gerencia o servidor. Não mostra conteúdo de mensagens nem motivo.
- **Logs:** categoria nova **Tickets** em [logs do servidor](server-logs.md): `ticket.open`, `ticket.claim`, `ticket.close`, `ticket.reopen`, `ticket.delete`, `ticket.member_add`, `ticket.member_remove` e `ticket.rename`. São ações do próprio bot, com o autor explícito, sem audit log. Todos nascem desligados.

## Fora desta versão

Transcript (fase 2: `.txt` montado na memória e anexado ao log, sem armazenamento), formulário antes de abrir, menu de contexto "Denunciar mensagem", soltar ou transferir ticket, fechamento automático por inatividade.

## Riscos aceitos

- A tabela `tickets` diz quem abriu cada ticket, inclusive denúncias, e o site a lê no monitoramento; o acesso fica restrito a quem gerencia o servidor, como o resto do painel.
- No modo tópico, staff sem Gerenciar tópicos pode não ver o ticket, por decisão de não adicionar membros.

## Condição de revisão

Reavaliar ao incluir transcript, se a marcação de cargo não der acesso ao tópico privado, ou se o limite de 50 canais por categoria virar problema (categoria de transbordo).
