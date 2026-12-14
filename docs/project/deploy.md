# Publicação

A publicação de produção acontece quando uma GitHub Release é publicada, e só então: o merge em `main` não publica mais. O workflow [deploy.yml](../../.github/workflows/deploy.yml) roda a Quality na tag da Release e publica exatamente o commit dessa tag, depois da aprovação do revisor no ambiente `production`. A tag segue `vX.Y.Z` (exemplo `v1.4.0`); pré-lançamentos não publicam. A publicação manual (`workflow_dispatch` com tag ou SHA) continua para rollback. Procedimento em [project-operations](../../.claude/skills/project-operations/references/deployment.md).

Para rollback, execute o workflow Publicar produção manualmente e informe o SHA do commit anterior. O disparo manual também aceita uma tag e roda as verificações de qualidade nessa ref antes de publicar.

Os segredos `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` e `VPS_KNOWN_HOSTS` ficam apenas no GitHub, no ambiente `production`. Eles não são versionados. `VPS_KNOWN_HOSTS` é a chave de host fixada. `DOPPLER_TOKEN` nesse mesmo ambiente é usado só pelo workflow de emoji. O deploy e a publicação de comandos não o enviam por SSH.

A publicação dos comandos Discord não entra nesse fluxo. Ela é manual, pelo workflow [publish-commands.yml](../../.github/workflows/publish-commands.yml), no mesmo ambiente e na mesma fila. Na VPS o comando é `doppler run -- docker compose ...`.

Application Emojis do bot de produção também ficam fora desse fluxo. O procedimento está em [Emojis de produção](emojis-prod.md): o workflow [emoji-prod.yml](../../.github/workflows/emoji-prod.yml) usa o mesmo ambiente `production` e só cria o emoji depois da aprovação dos revisores. `/dev emoji add` pode disparar essa execução; a aprovação não muda.

O checkout na VPS é `/home/deploy/Projects/KuruttinaBot`. A VPS precisa de `git`, `curl`, `docker compose` e `doppler`, e o checkout precisa conseguir buscar `origin/main` e as tags. O token de serviço somente leitura do config Doppler `prd` fica configurado para o usuário `deploy`, com escopo nesse diretório. O commit publicado fica em checkout destacado e precisa ser alcançável a partir de `origin/main`. Antes do build, `doppler run --` confere que `SITE_DATABASE_URL` e `DATABASE_URL` estão preenchidos. Ausência, valor vazio ou falha de leitura interrompe a publicação sem alterar os contêineres e sem imprimir os valores. `SITE_DATABASE_URL` é a credencial de runtime do site, role `kuruttina_site`. O Compose entrega esse valor como `DATABASE_URL` só no serviço `site`, junto com `DATABASE_CA`. O serviço `bot` continua recebendo `DATABASE_URL` (role `kuruttina_bot`) e não recebe `SITE_DATABASE_URL`. Os configs Doppler `dev` e `prd` precisam de `SITE_DATABASE_URL`. `doppler run -- docker compose build` constrói `bot` e `site`; a imagem `migrate`, do profile `release`, só é construída quando `DATABASE_MIGRATION_URL` tem valor no Doppler. Nome ausente ou valor vazio pula a migration. Os valores não são impressos. Não há seed. Falha ao subir os serviços restaura o commit anterior e sobe `bot` e `site` de novo. Falha na espera de até 120s pelo log `Bot pronto` e por HTTP 200 em `https://kuruttina.kurutta.dev/healthz` imprime `doppler run -- docker compose logs site bot --tail 100` e então restaura o commit anterior e sobe `bot` e `site` de novo. Essa restauração não desfaz migrations.

A última publicação, em 13 de dezembro de 2026, levou o commit `7262c06` a produção antes da troca para Releases. A publicação por Release ainda não foi exercitada: a primeira Release é o primeiro teste desse caminho.

## Banco

As migrations ficam em `packages/database/migrations`. A de produção roda dentro da publicação, antes de subir `bot` e `site`. A de development roda pelo workflow manual [migrate-development.yml](../../.github/workflows/migrate-development.yml), no ambiente GitHub `development`, sem tocar no checkout de produção. Os bancos ficam nos contêineres `kuruttina-db-prod` e `kuruttina-db-dev` da VPS, sem porta publicada. O backup lógico é diário, na VPS, com cópia num bucket R2 privado; o procedimento fica fora do repositório.

## Checklist de migração para o Doppler

Os passos 1 a 4 estão feitos: a publicação de 13 de dezembro de 2026 já rodou com `doppler run`. O passo 5 não foi reconferido.

1. Instale a Doppler CLI na VPS, disponível para o usuário `deploy`.
2. No checkout, configure o token de serviço somente leitura do config `prd`: `doppler configure set token ... --scope /home/deploy/Projects/KuruttinaBot`. Isso é manual. O workflow não recebe nem grava esse token.
3. Adicione `DOPPLER_TOKEN` (token de serviço somente leitura do config `prd`) ao ambiente GitHub `production`. Ele serve só a `emoji-prod.yml`.
4. Faça o primeiro deploy com Doppler. Na VPS os comandos são `doppler run -- docker compose ...`.
5. Depois que esse deploy funcionar, apague os segredos do `.env` da VPS e o segredo GitHub `DISCORD_PROD_BOT_TOKEN`.
