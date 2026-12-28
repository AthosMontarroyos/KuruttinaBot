<p align="center">
  <strong>KuruttinaBot</strong><br>
  Bot multifuncional para Discord, com painel web.
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licença AGPL-3.0" src="https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-blue"></a>
  <a href="https://github.com/AthosMontarroyos/KuruttinaBot/actions/workflows/quality.yml"><img alt="Quality" src="https://github.com/AthosMontarroyos/KuruttinaBot/actions/workflows/quality.yml/badge.svg"></a>
  <a href="https://github.com/AthosMontarroyos/KuruttinaBot/actions/workflows/gitleaks.yml"><img alt="Gitleaks" src="https://github.com/AthosMontarroyos/KuruttinaBot/actions/workflows/gitleaks.yml/badge.svg"></a>
</p>

**Em operação · desenvolvimento ativo**

## O que é

Bot para comunidades Discord, com painel web para quem administra o servidor. A instância em operação é o produto. O código está em desenvolvimento ativo.

## Funcionalidades

No bot:

- Moderação: expulsar, banir, desbanir, castigar, remover castigo e limpar mensagens, com permissão e hierarquia de cargos.
- Emojis personalizados: consulta e importação para o servidor. A importação para a aplicação de produção passa pelo comando de equipe e por um workflow.
- Ajuda em `/help` e `k!help`, e a página de comandos do site, as duas geradas a partir dos próprios comandos.

No painel:

- Templates de mensagem com botões e menus.
- Ações desses botões e menus.
- Grupos de cargos.
- Mensagens de entrada e saída de membros.

O acesso ao painel é login pelo Discord.

## Como usar

O prefixo é `k!`. `K!` também vale. A ajuda é `/help` ou `k!help`.

O convite público está em breve.

## Stack

TypeScript e Node.js. O CI, as imagens e a VPS usam Node 24; o pacote também declara Node 22.14+ e 26. O bot usa discord.js 14.27. O site usa React 19, Vite e Tailwind CSS 4, com servidor HTTP em Node. A persistência é PostgreSQL, acessado no servidor pelo driver `pg`; o banco roda em contêineres PostgreSQL na VPS, sem SDK de banco gerenciado no runtime.

O monorepo tem `apps/bot`, `apps/site` e os pacotes `config`, `database`, `message-templates` e `command-catalog`.

## Arquitetura

Comandos, regras e integrações ficam separados. O estado implementado, o mapa dos arquivos e o contrato da Home estão em [docs/project](docs/project/current-state.md). As decisões aprovadas estão em [docs/decisions](docs/decisions/).

Pontos de entrada: [estado atual](docs/project/current-state.md), [organização do bot](docs/project/bot-file-organization.md), [Home e painel](docs/project/site.md) e [licença AGPL-3.0](docs/decisions/agpl-3.0.md).

## Como rodar

Este roteiro serve a quem estuda ou contribui com o código. Ele não é um guia de instalação própria; veja [Instância própria](#instância-própria). A referência completa está em [docs/project/development.md](docs/project/development.md).

Pré-requisitos: Node.js 22.14+, 24 ou 26 (o CI usa 24), um PostgreSQL acessível com as roles que as migrations criam, e um bot e uma aplicação Discord, com os intents privilegiados Server Members e Message Content ativados no Developer Portal. O projeto não traz banco local nem Compose com PostgreSQL.

1. Instale as dependências na raiz, que concentra o lockfile:

   ```sh
   npm ci
   ```

2. Configure as variáveis de ambiente. Os nomes estão em [.env.example](.env.example): `APP_ENV`, `DATABASE_URL`, `SITE_DATABASE_URL`, `DATABASE_MIGRATION_URL`, `DATABASE_CA`, `DISCORD_BOT_TOKEN`, `DISCORD_BOT_ID`, `DISCORD_CLIENT_SECRET`, `ASSETS_BASE_URL` e `SITE_URL`, além de `SEED_GUILD_ID`, `SEED_CREATOR_ID` e `SEED_DEV_ID` para o seed. `HOST`, `PORT`, `SESSION_FILE`, `MESSAGE_CACHE_KEY` e `GITHUB_WORKFLOW_TOKEN` são opcionais. Os valores vêm do Doppler (configs `dev` e `prd`), por `doppler run`, ou de um `.env` local copiado do exemplo. O `.env` não entra no Git; não commite segredo. O bot e o site usam roles diferentes: o bot lê `DATABASE_URL` com a role `kuruttina_bot`, e o site lê `DATABASE_URL` com a role `kuruttina_site`. Um `.env` tem um só `DATABASE_URL`, e o dotenv não sobrescreve variável já presente no processo; por isso a credencial do site precisa estar no ambiente do processo (`doppler run` ou `export`).

3. Aplique as migrations e o cadastro inicial no ambiente escolhido (`development` ou `production`):

   ```sh
   npm run database:migrate -- development
   npm run database:seed -- development
   ```

4. Suba em desenvolvimento. O comando fixa `APP_ENV=development`; o site gera o próprio bundle antes de iniciar:

   ```sh
   npm run bot dev
   npm run site dev
   ```

   `npm run dev` sobe as duas apps juntas. No `site dev`, um preload copia `SITE_DATABASE_URL` para `DATABASE_URL`, mas só se `SITE_DATABASE_URL` já estiver no ambiente do processo (`doppler run` ou `export`); ele roda antes de o site ler o `.env`, então só com `.env` o site recebe a role errada. Isso vale também para `npm run dev`. A Home local abre em `http://127.0.0.1:3666`.

5. Para rodar o build compilado, gere-o antes e suba bot e site em processos separados, cada um com `APP_ENV` explícito e o seu `DATABASE_URL` no ambiente do processo (role `kuruttina_bot` no bot, `kuruttina_site` no site). Não há preload fora do desenvolvimento, e `npm run start` compartilharia um único `DATABASE_URL` entre os dois:

   ```sh
   npm run build
   npm run bot start
   npm run site start
   ```

Ao iniciar, o bot compara os comandos com o Discord e publica só o que mudou. `npm run deploy:commands` existe só para forçar a publicação, depois do build. A verificação local é `npm run typecheck` e `npm test`. `npm run test:database` precisa de PostgreSQL nativo (`initdb` e `pg_ctl`) no `PATH`.

## Instância própria

A AGPL-3.0 permite estudar, modificar e executar o programa, inclusive numa instância própria. Este repositório não dá suporte a essa instalação. O produto para as comunidades é a instância oficial, operada por Athos Montarroyos. Fork muda o nome e os visuais, conforme [TRADEMARK.md](TRADEMARK.md).

## Como testar

Use Node.js 22.14+, 24 ou 26 (o CI usa 24). Instale as dependências na raiz:

```sh
npm ci
```

| Comando | O que cobre | PostgreSQL |
| --- | --- | --- |
| `npm run typecheck` | Regenera o catálogo de comandos e verifica os tipos do bot e do site. | Não |
| `npm test` | Testes do bot (inclusive pacotes e workflows) e depois do site. Se o bot falhar, o site não roda. | Não |
| `npm run test:database` | Integração com o banco: migrations, permissões e RLS. | Sim |

O `test:database` precisa de uma instalação nativa do PostgreSQL, com `initdb` e `pg_ctl` no `PATH` ou localizáveis pelo `pg_config`. Não precisa de servidor em execução: o teste cria um cluster temporário em `127.0.0.1`, remove ao terminar e não usa `.env` nem os bancos de desenvolvimento e produção. Sem PostgreSQL, o comando falha.

Detalhes em [docs/project/development.md](docs/project/development.md#comandos).

## Licença e marca

O código está sob a [GNU AGPL-3.0](LICENSE). Essa licença passa a valer a partir do commit que adiciona `LICENSE` e [NOTICE](NOTICE), no lugar da licença proprietária anterior. O histórico anterior a esse commit não foi relicenciado.

A marca não faz parte da AGPL. Nomes, logo, avatar, emojis e ilustrações estão em [TRADEMARK.md](TRADEMARK.md).

## Contribuindo

Veja [CONTRIBUTING.md](CONTRIBUTING.md). Contribuição exige o CLA descrito lá, para que o autor possa relicenciar o projeto ou oferecer licença comercial. O [código de conduta](CODE_OF_CONDUCT.md) é o Contributor Covenant 2.1.

## Segurança

Reporte vulnerabilidade em privado, como descrito em [SECURITY.md](SECURITY.md).

## Apoie

O projeto aceita apoio pelo GitHub Sponsors de [Athos Montarroyos](https://github.com/sponsors/AthosMontarroyos).

## Autoria

Athos Montarroyos, 2026. Autor do código e titular da marca.
