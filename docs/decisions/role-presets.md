# Cargos pré-prontos: biblioteca de modelos e importação pelo bot

## Contexto

Um grupo de cargos só reúne cargos que já existem no servidor. Para o admin não criar dezenas de cargos de cor à mão, o projeto oferece uma biblioteca de modelos de cargos (a primeira categoria é **Cores**, dividida em famílias como vermelho, azul e roxo) que ele importa para o servidor.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026:

- **A biblioteca é dado versionado no repositório**, em `packages/role-presets` (`@kuruttina/role-presets`), sem Discord, banco nem rede. Categoria Cores com 9 famílias (vermelho, laranja, amarelo, verde, azul, roxo, rosa, marrom e neutros) e 69 cores. Cada família traz a cor, as versões Pastel, Claro e Escuro e alguns nomes comuns (Vermelho, Vermelho Pastel, Vinho, Azul, Azul Escuro, Ciano...), em português, com hex `#RRGGBB`. Cada família cabe em um grupo de cargos (até 25). A biblioteca ocupa bem menos que os 250 cargos que o Discord aceita por servidor, porque a mesma comunidade ainda precisa de cargos próprios.
- **Tons escuros e pastéis perdem legibilidade em um tema do Discord** (Vermelho Escuro, Azul Marinho e Vinho quase somem no tema escuro; pastéis e Branco, no claro). Por escolha do responsável eles existem mesmo assim. O teste só garante que nenhuma cor desapareça por inteiro no fundo escuro do chat.
- **O admin escolhe por família ou por cor.** Só o escolhido vira cargo; nunca se importa a biblioteca inteira de uma vez. Famílias escolhidas viram grupos na categoria de grupos “Cores” ([categorias](role-groups-site-only.md)).
- **Quem cria os cargos no Discord é o bot, por fila no banco** (mesmo padrão de `message_deliveries`): o site grava o pedido, o bot reivindica e cria os cargos sem permissões. O site continua sem escrever no Discord, sem emenda ao [ADR do token do bot](site-holds-bot-token.md).
- **Quem cria a categoria e os grupos depois é uma função do banco** (opção A, aprovada em 14 de dezembro de 2026): o bot grava no pedido os IDs dos cargos que criou e chama `bot_private.finish_role_preset_import(pedido)`, uma função `SECURITY DEFINER` (dono sem login, `search_path` fixo, `EXECUTE` revogado de `PUBLIC` e concedido só a `kuruttina_bot`) que, numa transação, cria a categoria “Cores” se faltar e os grupos, ou acrescenta as cores a um grupo de mesmo nome. O bot não ganha `INSERT` nas tabelas de grupos; a exceção ao “bot só lê” de [grupos de cargos](role-groups-site-only.md) se limita a essa função, que só aceita cargos do próprio pedido e do próprio servidor.

## Estado

Implementado: a biblioteca e seus testes (`tests/role-presets.test.ts`: matiz, claridade ou escuridão coerentes com o nome da família, contraste mínimo por família nos chats escuro e claro, cores distintas, limites do Discord). A fila de importação no banco também está implementada (migration `20261214150000_role_preset_imports.sql`): `role_preset_imports` e `role_preset_import_items` (o site pede e acompanha; o bot só atualiza o andamento, por coluna), cota de 3 pedidos em aberto por servidor (`KT011`), pedido interrompido que volta para a fila após 5 minutos, e a função `finish_role_preset_import` (`KT012` quando o pedido não está em processamento), que cria a categoria e os grupos, ou acrescenta ao grupo de mesmo nome (subindo a versão dele), respeitando os limites de 25 categorias, 25 grupos e 25 cargos por grupo sem perder os cargos criados. O repository está em `packages/database/role-preset-imports.js`. Pedidos concluídos ficam no banco e ainda não há limpeza automática. O worker está no bot (`apps/bot/src/infrastructure/discord/roles/rolePresetImporter.ts`, ligado no `bootstrap.ts`): reivindica um pedido por ciclo (5 s), exige a permissão Gerenciar cargos, cria cada cargo sem permissões (nunca dentro de transação do banco), reaproveita um cargo idêntico que já exista (mesmo nome, cor e sem permissões) em vez de duplicar, encerra o resto do pedido com `missing_permissions` ou `role_limit` (250 cargos) quando o Discord recusa e fecha o pedido com `finish_role_preset_import`; um pedido que cai no meio volta para a fila sozinho. A API do site está em `apps/site/server/role-presets.ts` (`tests/rolePresetsApi.test.ts`). A tela de escolha está na aba **Cargos** do painel (`apps/site/src/app/dashboard/[serverId]/role-presets/`), seguindo o design aprovado.

## Condição de revisão

Reavaliar se a biblioteca ganhar outras categorias (idade, região, pronomes), se o limite de cargos por servidor mudar ou se a criação passar a ser feita pelo site.
