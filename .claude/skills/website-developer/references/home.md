# Home — referência e implementação

Modo: Persuade. Primeira versão local solicitada em 13 de outubro de 2026; não estabelece identidade definitiva para outras superfícies.

Implementação: React e Tailwind em `apps/site/src`, com bundle Vite e o servidor Node existente. A base web, incluindo o futuro painel, segue React sem Next.js e organização própria. Execução apenas local; o manifesto de produção do bot permanece inalterado.

## Direção da superfície

- Dois temas, claro e escuro, com os mesmos nomes de token (decisão de 03/11/2026, [tema do site](../../../../docs/decisions/site-theme.md)). Paleta neutra (cinzas, matiz e saturação zero) com um único destaque, a lavanda dos olhos da personagem (claro `#5c3e98`, escuro `#af9cde`), nos mesmos tokens de `globals.css`; fora o destaque, só `danger`, `success` e `warning` têm cor. Valores e contraste: [tema do site](../../../../docs/decisions/site-theme.md) e Design System.
- Outfit 400/500/600/700 e Fraunces (`opsz` 72–144, peso 300–500, `SOFT` 0–100), via Google Fonts. Título da Home em Fraunces peso 300, 80px a partir de 701px e 56px no celular.
- Home provisória ultraminimalista desde 21/12/2026 (ver [cover-design.md](cover-design.md)): só o nome "Kuruttina" em Fraunces peso 300 e os botões "Adicionar ao Discord" e "Painel de controle", centralizados sobre o fundo liso do tema (`bg-background`), sem imagens do R2, sem animação e sem rodapé. A barra superior continua transparente sobre a Home (`overlay`).
- O painel (`/dashboard`) cresce com a largura a partir de 1101px, como a barra superior.
- Tema: `globals.css` guarda os tokens claros no `@theme` e os escuros em dois blocos idênticos (sistema e escolha manual). O botão da barra (`ThemeToggle`) alterna do sistema, claro e escuro; a escolha fica em `localStorage` (`kuruttina-theme`) e `public/theme-init.js` a aplica antes da primeira pintura. Os SVGs de `public/icons/theme/` seguem no repositório e na lista permitida, sem uso: o botão usa ícones inline.
- Navegação, convite, conta e redes preservam os rótulos e exibem avisos quando ainda não integrados. Não inventar URLs, OAuth ou dados administrativos.

## Assets e proveniência

Os dez SVGs locais mantêm as dimensões originais. Eles ficam em `apps/site/public/icons/`, separados por função: `theme/`, `account/`, `language/`, `community/` e `social/`. Desde 01/11/2026 a TopBar mostra o ícone do aplicativo Discord (`/applications/@me`) e a Home a foto de perfil do bot (`/users/@me`), lidos no servidor pelo token do bot (`botImages` em `server/auth.ts`, injetados nas metas `kuruttina-app-icon` e `kuruttina-avatar`). O objeto público `icons/Icons/1.jpg` do bucket `kurrutina-bot-pictures` ficou só como fallback de cada imagem; nenhuma imagem do R2 foi baixada, alterada ou enviada ao bucket, e o runtime armazena somente a chave relativa a partir de `ASSETS_BASE_URL`. Nenhum upload externo nesta entrega.

Consultar [Home local](../../../../docs/project/site.md) para execução e limites.

## Validação da entrega

Build do site, typecheck e 18 testes específicos aprovados. Capturas desktop 1440px, celular 390px e viewport de 1280px verificadas; imagens e Outfit carregadas. Revisão independente: `ship` para Home local. Suíte geral: 593 testes aprovados e uma falha fora do escopo em `tests/ban.test.ts:259`, por divergência de texto na resposta do bot; nenhum arquivo do bot foi alterado. Detector Impeccable indisponível; a etapa automática de documentação atingiu o limite de uso e a atualização factual foi concluída pelo agente principal.
