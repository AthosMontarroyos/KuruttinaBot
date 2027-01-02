# Publicação

A publicação de produção acontece quando uma GitHub Release é publicada, e só então: o merge em `main` não publica. O workflow [deploy.yml](../../.github/workflows/deploy.yml) roda a Quality na tag da Release e publica exatamente o commit dessa tag no Coolify da VPS Hostinger, depois da aprovação do revisor no ambiente `production`. A tag segue `vX.Y.Z` (exemplo `v1.4.0`); pré-lançamentos não publicam. A publicação manual (`workflow_dispatch` com tag ou SHA) continua para rollback. Decisão no [ADR Hostinger + Coolify](../decisions/vps-hostinger-coolify.md); procedimento em [project-operations](../../.claude/skills/project-operations/references/deployment.md).

Para rollback, execute o workflow Publicar produção manualmente e informe o SHA do commit anterior. O disparo manual também aceita uma tag e roda as verificações de qualidade nessa ref antes de publicar.

## Como a publicação funciona

1. O runner resolve a ref (tag `vX.Y.Z` ou SHA completo) e confere que o commit é alcançável a partir de `origin/main`.
2. [`ops/coolify-deploy.sh`](../../ops/coolify-deploy.sh) confere que `DATABASE_URL` (recurso do bot) e `SITE_DATABASE_URL` (recurso do site) têm valor (imprime só nomes), guarda o commit fixado de cada recurso e fixa o novo nos três.
3. Publica `kuruttina-migrate`: o Coolify clona o commit, constrói a imagem e roda a migration até o fim; falha nela para tudo antes de site e bot. Sem `DATABASE_MIGRATION_URL` a migration só registra a omissão.
4. Publica `kuruttina-site` e `kuruttina-bot` e espera até 120s pelo log `Bot pronto` no serviço `bot` e por HTTP 200 em `https://kuruttina.kurutta.dev/healthz`.
5. Falha na migration não toca em site nem bot e devolve os commits fixados. Falha no site, no bot ou na espera imprime os logs de `site` e `bot`, devolve os commits e publica de novo o que já tinha sido publicado. A restauração não desfaz migrations.

## Segredos

A fonte é o Infisical (`https://secrets.kurutta.dev`), projeto `KuruttinaBot`, ambiente `prd`. A produção usa cópias:

- Variáveis de cada recurso no Coolify, só as do seu serviço: `kuruttina-migrate` (`DATABASE_MIGRATION_URL`, `DATABASE_CA`), `kuruttina-bot` (`DISCORD_BOT_TOKEN`, `DISCORD_BOT_ID`, `DATABASE_URL`, `DATABASE_CA`, `MESSAGE_CACHE_KEY`, `GITHUB_WORKFLOW_TOKEN`) e `kuruttina-site` (`ASSETS_BASE_URL`, `DISCORD_BOT_TOKEN`, `DISCORD_BOT_ID`, `DISCORD_CLIENT_SECRET`, `SITE_DATABASE_URL`, `DATABASE_CA`). O Coolify entrega o `.env` inteiro de um recurso a todos os serviços dele, por isso são três recursos.
- Ambiente GitHub `production`: `DISCORD_BOT_TOKEN` (só para `emoji-prod.yml`), `COOLIFY_API_TOKEN`, `COOLIFY_MIGRATE_UUID`, `COOLIFY_BOT_UUID` e `COOLIFY_SITE_UUID` (deploy) e `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` e `VPS_KNOWN_HOSTS` (só para `publish-commands.yml`, com chave de comando forçado).

Trocou um segredo: atualize no Infisical, copie para os recursos que o usam (e para o GitHub, se for o token do emoji) e publique de novo ou reinicie esses recursos. Nada disso é versionado.

## Comandos e emojis

A publicação dos comandos Discord não entra nesse fluxo. Ela é manual, pelo workflow [publish-commands.yml](../../.github/workflows/publish-commands.yml), no mesmo ambiente e na mesma fila. A chave SSH desse workflow só executa `/usr/local/sbin/kuruttina-publish-commands` na VPS, que acha o contêiner do bot de produção pelas labels do Compose e roda `node dist/apps/bot/src/deployments/deploy-central.js` nele.

Application Emojis do bot de produção também ficam fora desse fluxo. O procedimento está em [Emojis de produção](emojis-prod.md): o workflow [emoji-prod.yml](../../.github/workflows/emoji-prod.yml) usa o mesmo ambiente `production` e só cria o emoji depois da aprovação dos revisores. `/dev emoji add` pode disparar essa execução; a aprovação não muda.

## Banco

As migrations ficam em `packages/database/migrations`. A de produção roda dentro da publicação, antes de recriar `bot` e `site`. A de development roda pelo workflow manual [migrate-development.yml](../../.github/workflows/migrate-development.yml), no ambiente GitHub `development`, na caixa do Hermes. O banco de produção é o contêiner `kuruttina-db-prod` (recurso do Coolify, rede `kuruttina-prd`) e o de development é o serviço `db` do ambiente `kuruttina-main` da caixa (alias `kuruttina-db-dev` na rede do ambiente), ambos sem porta publicada. O backup lógico dos dois é diário na Hostinger, com cópia num bucket R2 privado; o procedimento fica fora do repositório.

## Desenvolvimento

O desenvolvimento roda na caixa do Hermes: Docker rootless do usuário `hermes` na Hostinger, sem acesso ao Docker nem aos arquivos da produção. O comando `ambiente` da caixa cria e atualiza ambientes Compose a partir de `ops/compose.dev-vps.yaml`, cada um com rede, banco e imagens próprios. O principal é `kuruttina-main`, em `https://dev-kuruttina.kurutta.dev` (atrás do Cloudflare Access). Os segredos vêm do Infisical, projeto `Hermes dev`, pasta `/kuruttina`, lidos na hora pela identidade `hermes-dev`, que só enxerga esse projeto.

[deploy-development.yml](../../.github/workflows/deploy-development.yml) (push em `main` ou manual com `ref`) e [migrate-development.yml](../../.github/workflows/migrate-development.yml) (manual, SHA ou tag alcançável a partir de `main`) entram como `hermes` com uma chave de comando forçado, que só aceita `publicar <ref>` e `migrar <ref>`. Só um ambiente por vez roda o bot de dev, porque o token é um só.
