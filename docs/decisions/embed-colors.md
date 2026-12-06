# Cores dos embeds

Status — 6 de dezembro de 2026: aprovada pelo responsável pelo projeto durante o planejamento do sistema de logs do servidor. Vale para todos os embeds do bot (comandos, ajuda, templates sem cor própria e logs). A definição fica em `apps/bot/src/application/messages/embedColors.ts`.

## Decisão

Os embeds usam três cores escuras, escolhidas pelo nível:

| Nível | Cor | Valor |
| --- | --- | --- |
| Padrão | preto | `0x010101` |
| Aviso | amarelo escuro | `0xb8860b` |
| Perigo | vinho | `0x722f37` |

Substitui o rosa `0xf08db4` (vindo da arte do bot) e qualquer vermelho. O vinho vale para todas as situações em que se pensaria em vermelho. Template do site com `color` próprio continua usando a cor escolhida; a cor padrão só entra quando o template não define uma.

## Motivo e limites

- O preto é `0x010101` porque `0` pode ser tratado como "sem cor" pelo cliente do Discord. Essa suspeita não foi conferida na documentação oficial; conferir antes de trocar por `0x000000`.
- Preto e vinho têm pouco contraste no tema escuro do Discord. A escolha é do responsável; a legibilidade da barra depende do tema de quem lê.
- A paleta de identidade do produto continua sem aprovação (ver [replanejamento](../project/replanning.md)); esta decisão cobre só as cores dos embeds.

## Pendente

A atribuição de cada evento de log a um nível (por exemplo, banimento em perigo e mensagem apagada por moderador em aviso) ainda é proposta e entra na definição das falas dos logs.
