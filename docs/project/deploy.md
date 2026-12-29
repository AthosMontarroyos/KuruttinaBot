# Publicação

A publicação de produção acontece quando uma GitHub Release é publicada, e só então: o merge em `main` não publica. O workflow [deploy.yml](../../.github/workflows/deploy.yml) roda a Quality na tag da Release e publica exatamente o commit dessa tag no Coolify da VPS Hostinger, depois da aprovação do revisor no ambiente `production`. A tag segue `vX.Y.Z` (exemplo `v1.4.0`); pré-lançamentos não publicam. A publicação manual (`workflow_dispatch` com tag ou SHA) continua para rollback. Decisão no [ADR Hostinger + Coolify](../decisions/vps-hostinger-coolify.md); procedimento em [project-operations](../../.claude/skills/project-operations/references/deployment.md).

Para rollback, execute o workflow Publicar produção manualmente e informe o SHA do commit anterior. O disparo manual também aceita uma tag e roda as verificações de qualidade nessa ref antes de publicar.

## Como a publicação funciona

1. O runner resolve a ref (tag `vX.Y.Z` ou SHA completo) e confere que o commit é alcançável a partir de `origin/main`.
2. [`ops/coolify-deploy.sh`](../../ops/coolify-deploy.sh) confere que `SITE_DATABASE_URL` e `DATABASE_URL` têm valor no recurso do Coolify (imprime só nomes), guarda o commit fixado atual e fixa o novo.
3. O Coolify clona esse commit, constrói as imagens e roda `docker compose up`: o serviço `migrate` vai primeiro e, só se ele terminar com sucesso, `bot` e `site` são recriados. Sem `DATABASE_MIGRATION_URL` a migration só registra a omissão.
4. O script espera até 120s pelo log `Bot pronto` no serviço `bot` e por HTTP 200 em `https://kuruttina.kurutta.dev/healthz`.
5. Falha de build ou de migration não recria os contêineres e devolve o commit fixado anterior. Falha na espera imprime os logs de `site` e `bot`, fixa o commit anterior e publica de novo. A restauração não desfaz migrations.

## Segredos

A fonte é o Infisical (`https://secrets.kurutta.dev`), projeto `KuruttinaBot`, ambiente `prd`. A produção usa cópias:

- Variáveis do recurso Docker Compose no Coolify: as que o `compose.yaml` interpola. O Coolify entrega o `.env` inteiro a todos os serviços; cada serviço zera no Compose os segredos que não são dele.
- Ambiente GitHub `production`: `DISCORD_BOT_TOKEN` (só para `emoji-prod.yml`), `COOLIFY_API_TOKEN` e `COOLIFY_APP_UUID` (deploy) e `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` e `VPS_KNOWN_HOSTS` (só para `publish-commands.yml`, com chave de comando forçado).

Trocou um segredo: atualize no Infisical, copie para o Coolify (e para o GitHub, se for o token do emoji) e publique de novo ou reinicie o recurso. Nada disso é versionado.

## Comandos e emojis

A publicação dos comandos Discord não entra nesse fluxo. Ela é manual, pelo workflow [publish-commands.yml](../../.github/workflows/publish-commands.yml), no mesmo ambiente e na mesma fila. A chave SSH desse workflow só executa `/usr/local/sbin/kuruttina-publish-commands` na VPS, que acha o contêiner do bot de produção pelas labels do Compose e roda `node dist/apps/bot/src/deployments/deploy-central.js` nele.

Application Emojis do bot de produção também ficam fora desse fluxo. O procedimento está em [Emojis de produção](emojis-prod.md): o workflow [emoji-prod.yml](../../.github/workflows/emoji-prod.yml) usa o mesmo ambiente `production` e só cria o emoji depois da aprovação dos revisores. `/dev emoji add` pode disparar essa execução; a aprovação não muda.

## Banco

As migrations ficam em `packages/database/migrations`. A de produção roda dentro da publicação, antes de recriar `bot` e `site`. A de development roda pelo workflow manual [migrate-development.yml](../../.github/workflows/migrate-development.yml), no ambiente GitHub `development`, na Contabo. O banco de produção é o contêiner `kuruttina-db-prod` (recurso do Coolify, rede `kuruttina-prd`) e o de development é o `kuruttina-db-dev` da Contabo, ambos sem porta publicada. O backup lógico é diário em cada VPS, com cópia num bucket R2 privado; o procedimento fica fora do repositório.

## Desenvolvimento

O desenvolvimento continua na Contabo, pelos workflows [deploy-development.yml](../../.github/workflows/deploy-development.yml) e [migrate-development.yml](../../.github/workflows/migrate-development.yml), com o config Doppler `dev`. O ambiente `dev` do Infisical tem os mesmos valores e vira a fonte quando o desenvolvimento migrar.
