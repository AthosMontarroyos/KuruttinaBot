# Segurança transversal

> Referência da skill. Leia as seções aplicáveis à operação, incluindo seus requisitos e exceções; não carregue os demais assuntos preventivamente.

Para o bot Discord atual, o processo lê só `DISCORD_BOT_TOKEN` e `DISCORD_BOT_ID`, sem sufixo de ambiente. `APP_ENV` escolhe o comportamento e confirma a identidade ativa em `/users/@me` antes de deploy ou Gateway. Não há fallback para nomes com sufixo. Os ambientes `dev` e `prd` do Infisical usam os mesmos nomes, cada um com o segredo daquele ambiente. Application Emojis de production entram pelo workflow `emoji-prod.yml`. `/dev emoji add` só dispara essa execução com `GITHUB_WORKFLOW_TOKEN` (PAT fine-grained, Actions leitura/escrita neste repositório, opcional, só no ambiente `dev`) e não usa o token de production. A conferência de nome já existente fica nesse workflow, porque só ele tem o token de production. O valor não entra em log. Sem o token, o comando orienta o disparo manual. Consulte o [ADR de credenciais duplas](../../../../docs/decisions/dual-bot-credentials.md), [Emojis de produção](../../../../docs/project/emojis-prod.md) e o [snapshot do estado atual](../../../../docs/project/current-state.md).

## 8. Segurança transversal

### Regra: entrada não confiável

**Nível:** MUST

**Regra:** Valide em runtime toda entrada de HTTP, OAuth, Discord, banco legado, fila, arquivo e serviço externo. TypeScript não valida runtime. Use `unknown`, schema, narrowing e limites de comprimento/faixa/enum; rejeite campos inesperados em objetos sensíveis.

### Regra: autorização por operação e recurso

**Nível:** MUST

**Regra:** A camada server-side verifica identidade, papel/capacidade, ownership/tenant e ação em toda leitura e mutation protegida. A query também deve restringir pelo tenant/recurso em vez de buscar globalmente e filtrar depois.

### Regra: secrets

**Nível:** MUST

**Regra:** Nunca versione, exponha ao bundle client, retorne, mostre em screenshot ou registre tokens, senhas, cookies, strings de conexão, client secrets ou webhook URLs. Rotacione imediatamente segredo suspeito de exposição e remova-o do histórico conforme procedimento aprovado.

### Regra: XSS e conteúdo ativo

**Nível:** MUST

**Regra:** Renderize texto com escaping padrão. Não use `dangerouslySetInnerHTML` nem aceite HTML/Markdown ativo sem sanitizador bem mantido e policy explícita. Aplique CSP compatível e evite scripts inline quando possível.

### Regra: SSRF e chamadas externas

**Nível:** MUST

**Regra:** URL fornecida pelo usuário não é buscada livremente pelo servidor. Faça parse/normalização estritos, rejeite credenciais embutidas e aplique allowlist de protocolo, host e porta. Em cada conexão e redirect, resolva todos os endereços A/AAAA, normalize IPv4, IPv6 e IPv4-mapped IPv6 e rejeite o destino se qualquer endereço cair em loopback, privado/unique-local, link-local, multicast, não especificado, reservado ou metadata. Revalide cada hop e limite redirects; fixe a conexão a um IP já validado (preservando Host/SNI) ou use cliente/proxy que impeça nova resolução para evitar DNS rebinding/TOCTOU. Defina timeout, limite de bytes e concorrência e, quando disponível, confirme que o peer conectado continua permitido.

### Regra: uploads

**Nível:** MUST

**Regra:** Só implemente upload com necessidade explícita. Limite tamanho, quantidade e tipo por assinatura real; gere nome próprio, armazene fora da árvore executável e sirva como conteúdo não executável. Não confie em extensão ou `Content-Type` informado.

### Regra: rate limit e abuso

**Nível:** SHOULD

**Regra:** Endpoints de autenticação, mutations, busca cara e ações administrativas usam limite por identidade e origem, com teto e janela documentados. Um limiter local deve ter tamanho/TTL e serve apenas a instância única/baixo risco; proteção distribuída é necessária quando múltiplas instâncias ou alto impacto justificarem.

### Regra: dependências de segurança

**Nível:** MUST

**Regra:** Não reimplemente criptografia, OAuth, sessão ou sanitização crítica para economizar dependência. Use biblioteca mantida, fixe versões pelo lockfile, revise advisories e atualize com testes. Scripts de instalação de nova dependência também entram na revisão.

### Regra: least privilege operacional

**Nível:** MUST

**Regra:** Restrinja permissões Discord, scopes OAuth, roles PostgreSQL, acesso à VPS, rede, filesystem e tokens ao mínimo necessário. Os processos das imagens usam o usuário não administrativo `node` da imagem base; os arquivos da aplicação não são graváveis por ele. Em produção, os valores ficam nas variáveis do recurso de cada serviço no Coolify (só as chaves daquele serviço), copiados do Infisical `prd`; o workflow de deploy só recebe o token da API do Coolify e não lê valores. Development e production usam projetos Supabase e ambientes de segredo distintos, com os mesmos nomes de segredo. Token do túnel, credencial de migration, credenciais de painel e secret/`service_role` não entram nos processos permanentes nem no bundle client. Nos dois Composes, cada serviço recebe só as variáveis listadas na [referência de deployment](../../project-operations/references/deployment.md): o site de desenvolvimento recebe `DISCORD_BOT_TOKEN` para o DevMock listar os servidores do bot em que o dev ativo é membro (o id vem de `bot_private.active_dev_user_id()`, não de `OWNER_ID`) e para listar canais; nos dois ambientes o token do bot no site segue a [decisão aprovada](../../../../docs/decisions/site-holds-bot-token.md): só é lido no servidor, em `apps/site/server/discord.ts`, por leituras `GET` de caminho fixo com IDs validados, fica não enumerável na configuração e nunca vai ao bundle, a respostas de API, a logs nem a JSON; o site de produção recebe `ASSETS_BASE_URL`, `DISCORD_BOT_TOKEN`, `DATABASE_CA` e `DATABASE_URL` interpolado de `SITE_DATABASE_URL` (role `kuruttina_site`) e não habilita o DevMock; o bot recebe `DISCORD_BOT_TOKEN`, `DISCORD_BOT_ID`, `DATABASE_URL` e `DATABASE_CA` do config daquele ambiente e não recebe `SITE_DATABASE_URL`; só o bot de development pode receber `GITHUB_WORKFLOW_TOKEN`, e o de production não o recebe; a migration recebe somente `DATABASE_MIGRATION_URL` e `DATABASE_CA`. Essa credencial pode permanecer vazia e não substitui a de runtime. Client secret e chave pública ficam no Infisical e só entram no contêiner que os lê.

### Regra: fronteira do banco de dados

**Nível:** MUST

**Regra:** Trate os bancos PostgreSQL da VPS como sistema privilegiado. Permita acesso administrativo (`kuruttina_admin`) somente a contas individuais necessárias, sem compartilhamento de login, e não publique a porta do banco em interface pública. A aplicação recebe apenas secrets do ambiente e função correspondentes. Nunca registre URL com senha, headers de autorização, JWT, chaves ou payloads sensíveis; alertas e screenshots também devem ser redigidos. Rotacione imediatamente qualquer credencial suspeita e atualize apenas o ambiente afetado.

### Regra: resposta a erro

**Nível:** MUST

**Regra:** Falhe fechado em autenticação/autorização/configuração inválida. Não inclua stack, SQL, caminho interno, token ou dados pessoais em resposta pública. Atribua correlation ID seguro para diagnóstico.
