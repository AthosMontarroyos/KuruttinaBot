# Cargos pré-prontos: biblioteca de modelos e importação pelo bot

## Contexto

Um grupo de cargos só reúne cargos que já existem no servidor. Para o admin não criar dezenas de cargos de cor à mão, o projeto oferece uma biblioteca de modelos de cargos (a primeira categoria é **Cores**, dividida em famílias como vermelho, azul e roxo) que ele importa para o servidor.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026:

- **A biblioteca é dado versionado no repositório**, em `packages/role-presets` (`@kuruttina/role-presets`), sem Discord, banco nem rede. Categoria Cores com 11 famílias (vermelho, laranja, amarelo, verde, azul, roxo, rosa, marrom, neutros, pastéis e escuras) e 72 cores. Os nomes são de cores conhecidas (Carmesim, Esmeralda, Azul-royal, Marsala, Vinho, Crepúsculo...), em português, com hex `#RRGGBB`. Cada família cabe em um grupo de cargos (até 25). A biblioteca ocupa bem menos que os 250 cargos que o Discord aceita por servidor, porque a mesma comunidade ainda precisa de cargos próprios.
- **Pastéis e escuras perdem legibilidade em um tema do Discord** (pastéis no claro, escuras no escuro, onde alguns tons chegam a quase sumir). Por escolha do responsável elas existem mesmo assim; a família traz `note` e a tela mostra o aviso. O teste fixa contrastes mínimos por família.
- **O admin escolhe por família ou por cor.** Só o escolhido vira cargo; nunca se importa a biblioteca inteira de uma vez. Famílias escolhidas viram grupos na categoria de grupos “Cores” ([categorias](role-groups-site-only.md)).
- **Quem cria os cargos no Discord é o bot, por fila no banco** (mesmo padrão de `message_deliveries`): o site grava o pedido, o bot reivindica e cria os cargos sem permissões. O site continua sem escrever no Discord, sem emenda ao [ADR do token do bot](site-holds-bot-token.md).
- **Quem cria a categoria e os grupos depois é uma função do banco** (opção A, aprovada em 14 de dezembro de 2026): o bot grava no pedido os IDs dos cargos que criou e chama `bot_private.finish_role_preset_import(pedido)`, uma função `SECURITY DEFINER` (dono sem login, `search_path` fixo, `EXECUTE` revogado de `PUBLIC` e concedido só a `kuruttina_bot`) que, numa transação, cria a categoria “Cores” se faltar e os grupos, ou acrescenta as cores a um grupo de mesmo nome. O bot não ganha `INSERT` nas tabelas de grupos; a exceção ao “bot só lê” de [grupos de cargos](role-groups-site-only.md) se limita a essa função, que só aceita cargos do próprio pedido e do próprio servidor.

## Estado

Implementado: a biblioteca e seus testes (`tests/role-presets.test.ts`: matiz, claridade ou escuridão coerentes com o nome da família, contraste mínimo por família nos chats escuro e claro, cores distintas, limites do Discord). Pendentes, sem data: tabela e migration da fila de importação e da função `finish_role_preset_import`, worker no bot, API do site e a tela de escolha, que depende de design aprovado.

## Condição de revisão

Reavaliar se a biblioteca ganhar outras categorias (idade, região, pronomes), se o limite de cargos por servidor mudar ou se a criação passar a ser feita pelo site.
