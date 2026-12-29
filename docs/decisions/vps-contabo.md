# ADR: VPS Contabo para bot, Home e bancos

Status — 29 de dezembro de 2026: **substituído para a produção** pelo [ADR Hostinger + Coolify](vps-hostinger-coolify.md); continua vigente para o desenvolvimento na VPS Contabo até a migração dele. Status anterior — 15 de outubro de 2026: vigente para hospedagem. A execução passa a ser Docker Compose. A VPS foi ativada em 12 e 13 de dezembro de 2026; veja a atualização de 13 de dezembro. Substitui a topologia Square Cloud do [ADR anterior](square-cloud-supabase.md) e a escolha de execução de 14 de outubro de 2026, resumida abaixo.

## Atualização — 13 de dezembro de 2026: VPS ativa e publicação por Release

Bot e Home rodam em produção na VPS pelo `compose.yaml`. Não há painel externo: o workflow [Publicar produção](../../.github/workflows/deploy.yml) entra por SSH com o usuário `prd`, constrói as imagens no checkout e sobe os contêineres. Desde 13 de dezembro de 2026 a publicação acontece só ao publicar uma GitHub Release `vX.Y.Z`, sempre com aprovação do responsável no ambiente `production`; o merge em `main` não publica. O rollback é a execução manual do mesmo workflow com a tag ou o SHA anterior, e continua sem desfazer migrations. As unidades `systemd` antigas não são mais caminho de recuperação. Development também roda na VPS, sem domínio público. O backup lógico diário dos bancos vai para um bucket R2 privado, com restauração testada. O procedimento está em [Publicação](../project/deploy.md).

## Atualização — 12 de dezembro de 2026: banco na VPS

Os bancos de development e production deixam o Supabase e passam para o PostgreSQL da própria VPS. Cada ambiente tem o seu contêiner (`kuruttina-db-dev` e `kuruttina-db-prod`), com roles próprias de runtime e de migration. A migração dos dados do Supabase para a VPS foi feita em 13 de dezembro de 2026; os projetos Supabase ficam como backup até o responsável decidir desligá-los. A publicação de bot e Home segue o que está abaixo, sem mudança.

A separação entre ambientes continua: bancos distintos, roles e credenciais distintas, nenhum fallback entre eles. A conexão exige TLS com verificação de certificado, usando a CA da instância em `DATABASE_CA`. O código não aceita host local em production.

O contrato de dados e de migrations em `packages/database` não muda. A migração dos dados e a configuração do servidor ficam no procedimento operacional, fora deste ADR.

## Atualização — 16 de outubro de 2026

O repositório passa a ter os workflows descritos em [Publicação](../project/deploy.md). Eles automatizam a sequência desta decisão e não afirmam que a VPS já foi ativada. Rollback de código continua sem desfazer migrations. O restante desta decisão permanece vigente.

Os segredos deixam o `.env` da raiz. Eles ficam no Doppler, configs `dev` e `prd`, com os mesmos nomes sem sufixo. `APP_ENV`, `SITE_URL`, `HOST` e a porta continuam fixos no Compose. Na VPS, o usuário `prd` tem o token do config `prd` no escopo do checkout; o workflow não o envia por SSH.

## Contexto

O produto tem bot Discord e Home local em processos Node separados. A hospedagem anterior era uma aplicação Square Cloud, com manifesto removido do checkout. O responsável definiu produção no Ubuntu 24.04 da Contabo e publicação da Home por Cloudflare Tunnel no host. R2 permanece o provedor de assets; o banco, antes no Supabase, passou para a VPS (ver acima). Na decisão de 15 de outubro de 2026, o repositório ainda não tinha pipeline de deploy e a interpolação prevista era o `.env` da raiz. A atualização acima substitui essa origem pelo Doppler.

## Decisão

Bot e Home rodam na mesma VPS como contêineres distintos, construídos do checkout pelos alvos `bot` e `site`. O processo usa o usuário não administrativo `node` já existente na imagem base. A linha é Node 24. Dentro do contêiner a Home escuta `0.0.0.0`; o host publica somente `127.0.0.1:3666`. `cloudflared` permanece no host, com configuração gerenciada na Cloudflare, e publica `kuruttina.kurutta.dev` nesse endereço. Há uma instância de cada aplicação Discord. O contrato de publicação aceita uma breve interrupção no restart. Falha na preparação não troca a versão ativa. Falha na primeira ativação para os contêineres e devolve a execução às unidades anteriores. Rollback de código não desfaz migrations.

A configuração de produção e de desenvolvimento vem do Doppler, um config por ambiente, com os mesmos nomes de segredo. O Compose entrega a cada serviço somente as variáveis necessárias. Bot e Home não recebem token do túnel nem credencial administrativa de migration. O contêiner de production recebe `DISCORD_BOT_TOKEN` do config `prd`; development recebe o do config `dev`. O contrato vigente está no [ADR de credenciais](dual-bot-credentials.md). A credencial de migration pode ficar vazia até essa operação; a validação existente impede só a migration e não usa a credencial de runtime. Conta `kuruttina` e arquivos em `/etc/kuruttina/` não são pré-requisito do Compose. O que já existir na VPS não é apagado por esta decisão. As unidades systemd que ainda citam esses caminhos são o runtime anterior. A [decisão de login exclusivamente via Discord](discord-only-authentication.md), inclusive os privilégios em `bot_private.bot_staff`, permanece independente da configuração de execução.

Preserva-se o que continua válido do ADR anterior: bancos distintos para development e production, PostgreSQL descartável para testes, migration uma vez por release com credencial administrativa exclusiva, role de runtime de menor privilégio e R2 sem mudança de contrato.

## Escolha anterior — 14 de outubro de 2026

Naquela data, a execução vigente era bot e Home como serviços `systemd` distintos, com a Home escutando diretamente `127.0.0.1:3666`, releases imutáveis em `/opt/kuruttina/releases/<commit>` e ausência de Docker/Compose herdada do ADR Square Cloud. Essa escolha de execução foi substituída em 15 de outubro de 2026. As unidades em `ops/systemd/` e o release anterior em disco permanecem previstos para recuperação até a troca ser aceita. A ausência de Docker/Compose não faz parte da decisão vigente.

## Consequências e controles

- Bot e Home podem reiniciar separados; o túnel não acompanha o ciclo dos processos Node. Os dois serviços ainda compartilham a máquina, então falta de memória ou disco afeta ambos.
- Tokens do túnel, credencial de migration e credenciais administrativas não entram nos processos permanentes. O site de produção recebe só as variáveis da Home, com `HOST` e porta fixados pelo Compose.
- A porta HTTP não é publicada para acesso externo direto. O bot segue conectado ao Discord sem o túnel e sem porta HTTP.
- Mudança de banco incompatível com o código anterior exige procedimento próprio, porque o rollback de release não reverte schema.
- Memória agregada continua com teto operacional de 70% em uso estável e picos abaixo de 90%. Essa medição ainda não foi feita na VPS. RAM e logs no painel ADM continuam intenção futura, sem integração implementada.
- Antes de ativar o hostname, confira conectores. A origem de produção foi alinhada depois da decisão de 14 de outubro; o estado verificado está no [inventário](../project/cloudflare-tunnel.md). Conector que ainda aponte para outra origem não pode permanecer ativo.

Responsável: Athos Montarroyos.
