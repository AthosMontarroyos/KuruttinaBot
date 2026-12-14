# Cargos pré-prontos: biblioteca de modelos e importação pelo bot

## Contexto

Um grupo de cargos só reúne cargos que já existem no servidor. Para o admin não criar dezenas de cargos de cor à mão, o projeto oferece uma biblioteca de modelos de cargos (a primeira categoria é **Cores**, dividida em famílias como vermelho, azul e roxo) que ele importa para o servidor.

## Decisão

Aprovada pelo responsável em 14 de dezembro de 2026:

- **A biblioteca é dado versionado no repositório**, em `packages/role-presets` (`@kuruttina/role-presets`), sem Discord, banco nem rede. Categoria Cores com 10 famílias de 6 a 8 cores (78 cargos no total), em português, com hex `#RRGGBB`. Cada família cabe em um grupo de cargos (até 25). A biblioteca ocupa bem menos que os 250 cargos que o Discord aceita por servidor, porque a mesma comunidade ainda precisa de cargos próprios.
- **O admin escolhe por família ou por cor.** Só o escolhido vira cargo; nunca se importa a biblioteca inteira de uma vez. Famílias escolhidas viram grupos na categoria de grupos “Cores” ([categorias](role-groups-site-only.md)).
- **Quem cria os cargos no Discord é o bot, por fila no banco** (mesmo padrão de `message_deliveries`): o site grava o pedido, o bot reivindica e cria os cargos sem permissões. O site continua sem escrever no Discord, sem emenda ao [ADR do token do bot](site-holds-bot-token.md).

## Estado

Implementado: a biblioteca e seus testes (`tests/role-presets.test.ts`: matiz coerente com o nome da família, legibilidade no chat escuro e claro, cores distintas, limites do Discord). Pendentes, sem data: tabela e migration da fila de importação (e como o grupo é criado depois de o bot criar os cargos, já que o bot só lê os grupos), worker no bot, API do site e a tela de escolha, que depende de design aprovado.

## Condição de revisão

Reavaliar se a biblioteca ganhar outras categorias (idade, região, pronomes), se o limite de cargos por servidor mudar ou se a criação passar a ser feita pelo site.
