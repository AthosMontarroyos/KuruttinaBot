# Menu de cargos por categoria

## Contexto

Montar um seletor de cores com os menus de mensagem exigia, para cada cor, uma opção no menu do template e outra no Component com duas funções (tirar os cargos da categoria e dar o novo). Com as 70 cores da biblioteca eram 140 ajustes; uma mensagem só cabe 5 menus, então as 9 famílias não cabiam numa mensagem, e nada acompanhava as mudanças dos grupos.

## Decisão

Aprovada pelo responsável em 19 de dezembro de 2026, com as três recomendações da proposta:

- **O menu central é uma linha do template**, não um sistema separado: `{ "kind": "role_menu", "menu": { "categoryId": <id>, "mode": "single"|"multiple", "placeholder"?: "…" } }`. A embed continua sendo feita no editor de mensagens. As opções não ficam no template: no envio, o bot lista os grupos da categoria (`bot_private.role_groups`) que têm cargo, até 25, e a linha some se não houver nenhum (o Discord não aceita menu vazio). Conta como um menu na cota de menus do servidor. O site confere, ao salvar, se a categoria existe (`unknown_role_category`).
- **Cada grupo abre só para quem clicou** (efêmero): embed com os cargos (menções coloridas e marca nos que a pessoa tem), menu dos cargos do grupo e os botões Voltar e Remover. O canal fica limpo e o limite de 5 menus por mensagem não pesa.
- **Prévia das cores em imagem**: o bot gera com `sharp` uma amostra por cargo, na ordem do grupo (`apps/bot/src/infrastructure/discord/roles/roleSwatches.ts`), sem texto porque o contêiner não tem fontes.
- **Exclusividade pelo modo**: `single` deixa a pessoa com um cargo só da categoria inteira (escolher outro tira o anterior; Remover tira o da categoria); `multiple` marca o que ela tem e a escolha vira os cargos dela naquele grupo (Remover tira os do grupo).
- **Sem estado novo no banco.** O `custom_id` carrega categoria e modo (`kt:rm`, `kt:rg`, `kt:rb`, `kt:rx`, em `apps/bot/src/infrastructure/discord/messages/roleMenu.ts`), e a cada clique o bot relê os grupos, confere que o grupo é da categoria do menu e só mexe em cargos do grupo que ele alcança e sem permissão de administração ou moderação (a mesma regra das funções de cargo). Quando a mensagem é do próprio bot, o clique também renova as opções do menu central; mensagem enviada por webhook fica com as opções do envio.

## Pendências

- O editor visual mostra a linha como "Formato desconhecido" e ela é montada pela aba JSON; o controle visual (escolher a categoria e o modo) espera o desenho no artefato do painel.
- Emoji por grupo no menu central (coluna opcional em `role_groups`) ficou para depois.

## Condição de revisão

Reavaliar se o Discord mudar os limites de menus, se os grupos ganharem ordem própria ou se for pedido um painel automático na aba Cargos.
