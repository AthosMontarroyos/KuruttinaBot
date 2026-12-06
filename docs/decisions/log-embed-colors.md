# Cores dos embeds de log

Status — 6 de dezembro de 2026: aprovada pelo responsável pelo projeto durante o planejamento do sistema de logs do servidor. A implementação das cores está em `apps/bot/src/infrastructure/discord/messages/embedColors.ts`; os logs em si ainda não existem.

## Decisão

Os embeds de log usam três cores escuras, escolhidas pelo nível do evento:

| Nível | Cor | Valor |
| --- | --- | --- |
| Padrão | preto | `0x010101` |
| Aviso | amarelo escuro | `0xb8860b` |
| Perigo | vinho | `0x722f37` |

Substitui, só para os logs, o rosa `0xf08db4` e o vermelho que a prévia usava. O vinho vale para todas as situações em que se pensaria em vermelho.

## Motivo e limites

- O preto é `0x010101` porque `0` pode ser tratado como "sem cor" pelo cliente do Discord. Essa suspeita não foi conferida na documentação oficial; conferir antes de trocar por `0x000000`.
- Preto e vinho têm pouco contraste no tema escuro do Discord. A escolha é do responsável; a legibilidade da barra depende do tema de quem lê.
- Os embeds existentes (`ban`, `kick`, `timeout`, ajuda, templates) mantêm `0xf08db4` até a paleta do produto ser aprovada (ver [replanejamento](../project/replanning.md)). Esta decisão não os altera.

## Pendente

A atribuição de cada evento a um nível (por exemplo, banimento em perigo e mensagem apagada por moderador em aviso) ainda é proposta e entra na definição das falas dos logs.
