# ADR: produção na Hostinger com Coolify e segredos no Infisical

Status — 29 de dezembro de 2026: **vigente** para a produção. Substitui, para a produção, a hospedagem do [ADR Contabo](vps-contabo.md), que continua valendo para o desenvolvimento na VPS até a migração dele.

## Contexto

A produção rodava na VPS Contabo pelo `compose.yaml`, publicada por SSH a partir do GitHub Actions, com segredos no Doppler e a Home atrás do túnel `kuruttina-production`. O responsável decidiu concentrar a produção numa VPS Hostinger gerenciada pelo Coolify, manter as ferramentas de infraestrutura (n8n, Infisical) fora do Coolify, como projetos do Docker Manager da Hostinger, e deixar de depender do Doppler: os segredos passam para um gerenciador próprio, o Infisical, na mesma infraestrutura.

Os dois configs do Doppler foram importados para o Infisical em 29 de dezembro de 2026, com os valores conferidos por hash. No mesmo dia o desenvolvimento saiu da Contabo para a caixa do Hermes: Docker rootless do usuário `hermes` (uid 2999) na Hostinger, fora do Coolify. O root dos contêineres da caixa é um usuário sem privilégio no host, o Docker da produção não é exposto a ela e os limites de CPU e memória ficam no slice do usuário. O comando `ambiente` gerencia os ambientes de dev. Os segredos de dev ficam no projeto Infisical `Hermes dev`, com a identidade `hermes-dev`, que não é membro do projeto `KuruttinaBot`. Os papéis customizados do Infisical são do plano Enterprise, por isso a separação é por projeto.

## Decisão

- **Host:** VPS Hostinger (KVM 2). O firewall da Hostinger libera SSH e, em 80/443, só as faixas da Cloudflare. Docker publica portas por fora do `ufw`, por isso o firewall é o da Hostinger.
- **Coolify só para produção.** Projeto `KuruttinaBot prd` com quatro recursos: três aplicações Docker Compose deste repositório, uma por serviço (`compose.migrate.yaml`, `compose.bot.yaml`, `compose.site.yaml`), e o banco `kuruttina-db-prod`. O proxy do Coolify (Traefik) publica `kuruttina.kurutta.dev` no recurso do site, porta 3666, sem porta publicada no host. O DNS é registro A com proxy da Cloudflare, SSL `full`.
- **Banco:** `pgvector/pgvector` com PostgreSQL 18, como antes, com o mesmo nome de contêiner `kuruttina-db-prod`, o mesmo certificado TLS (SAN `kuruttina-db-prod`), o mesmo `pg_hba.conf` (só `hostssl` com `scram-sha-256`) e as mesmas roles (`kuruttina_owner`, `kuruttina_bot`, `kuruttina_site`, `kuruttina_admin`). Assim `DATABASE_URL`, `SITE_DATABASE_URL`, `DATABASE_MIGRATION_URL` e `DATABASE_CA` não mudam. Bot, site e migration alcançam o banco pela rede externa `kuruttina-prd`. O banco não é o PostgreSQL gerenciado do Coolify, porque o código exige TLS verificado contra a CA da instância e o nome do certificado.
- **Segredos:** a fonte é o Infisical (`https://secrets.kurutta.dev`, interface atrás do Cloudflare Access, `/api` e a descoberta OAuth do MCP liberadas, cadastro público desligado), projeto `KuruttinaBot`, ambiente `prd`; o dev fica no projeto `Hermes dev`. A produção não lê o Infisical em execução: os valores de `prd` são copiados para as variáveis de cada recurso no Coolify, só as chaves do seu serviço, e o token usado por `emoji-prod.yml` é copiado para o segredo `DISCORD_BOT_TOKEN` do ambiente GitHub `production`. Se o Infisical cair, a produção segue; só a troca de segredo espera.
- **Publicação:** continua por GitHub Release `vX.Y.Z`, com Quality e aprovação no ambiente `production`. O workflow resolve a ref no runner e chama `ops/coolify-deploy.sh`, que fixa o commit nos três recursos, publica a migration (o deploy dela espera a migration terminar e falha com ela), depois o site e o bot, espera `Bot pronto` e `/healthz` e restaura o commit anterior quando a ativação falha.
- **Comandos Discord:** `publish-commands.yml` conecta por SSH com uma chave cujo `authorized_keys` força `/usr/local/sbin/kuruttina-publish-commands`, sem shell. O Coolify ignora `container_name`; o script acha o bot pelas labels do Compose e roda `deploy-central.js` nele.
- **Isolamento de segredos:** o Coolify entrega o `.env` inteiro do recurso a todos os serviços do arquivo e troca um `""` do Compose pelo valor da variável de mesmo nome, então zerar no Compose não isola. Por isso cada serviço é um recurso, só com as suas variáveis, e um teste exige que cada arquivo de produção interpole exatamente os segredos do seu serviço.
- **Backup:** dump lógico diário de `kuruttina-db-prod` (dados e roles) na VPS, com cópia no bucket R2 privado e a mesma retenção de antes (14 diários, 8 semanais). O Infisical tem backup próprio no mesmo bucket; a chave de criptografia dele fica com o responsável, fora da VPS.

Preserva-se do ADR Contabo: uma instância por aplicação Discord, bancos e credenciais distintos por ambiente, TLS verificado, migration uma vez por publicação com credencial exclusiva, roles de runtime de menor privilégio, Node 24, imagens com o usuário `node` e R2 como origem dos assets.

## Troca

A troca da Contabo para a Hostinger aceita alguns minutos sem bot e sem Home: o bot da Contabo para antes do novo subir, para nunca haver duas instâncias com o mesmo token. O dump final do banco é feito com a produção parada e restaurado no banco novo; os anexos de `/srv/kuruttina-log-files/prd` vão junto. A Contabo fica parada, sem apagar dados, como caminho de volta (DNS de volta ao túnel e contêineres religados) até o responsável encerrá-la.

## Consequências e controles

- O Coolify passa a ter o histórico de deploys e os logs; o GitHub continua sendo o único gatilho de publicação. Auto-deploy por push fica desligado no recurso.
- Segredo novo ou trocado: atualizar no Infisical, copiar para o Coolify (e para o GitHub, no caso do token do emoji) e publicar de novo. Cópias fora do Infisical não são editadas à mão.
- O token da API do Coolify é segredo do ambiente GitHub `production` e precisa ler valores sensíveis só para conferir que os segredos existem; o script imprime só nomes.
- O banco depende do nome `kuruttina-db-prod`: trocar o nome exige certificado novo e atualização das URLs.
- Memória agregada continua com teto operacional de 70% estável e picos abaixo de 90%, agora somando os serviços de infraestrutura da mesma VPS.

Responsável: Athos Montarroyos.

## Atualização — 2 de janeiro de 2027

Estado conferido na VPS. Onde divergir do texto acima, vale esta seção.

- **Infisical:** roda dentro do Coolify, não como projeto do Docker Manager. O n8n segue como projeto Compose próprio.
- **Desenvolvimento:** o usuário `hermes` e a caixa descrita não existem nesta VPS. Onde o dev vai rodar está em aberto; os workflows de development dependem disso.
- **Backup:** timer `kuruttina-backup` no host, diário às 03:30 (America/Sao_Paulo), com o banco do bot (dados e roles) e o do Infisical, 14 diários e 8 semanais, cópia no prefixo `hostinger/` do bucket `kuruttina-db-backups`. Restauração testada com `kuruttina-restore-test`.
- **SSH:** somente chave; senha desligada em `/etc/ssh/sshd_config.d/00-hardening.conf`.
- **Assets:** domínio próprio `assets-kuruttina.kurutta.dev`.
