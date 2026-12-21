# Capa da Home — linguagem visual para as outras áreas

**Estado atual (21/12/2026): Home provisória ultraminimalista.** A pedido do responsável, a capa com a personagem, a lua e o brilho (imagens do R2), o nome dividido, o selo 狂 e a frase saiu da Home, que agora mostra só o nome "Kuruttina" em Fraunces leve e os botões "Adicionar ao Discord" (cheio) e "Painel de controle" (contorno), centralizados sobre o fundo liso do tema, sem imagem nem animação. É uma base limpa para uma nova direção, mais fofa, que o responsável vai definir: não reintroduza a personagem, a lua ou o céu sem pedido. As imagens continuam no R2, mas o site não as referencia mais. Implementação em `apps/site/src/app/page.tsx`.

Leia só ao desenhar ou rever uma página pública do site.

## Voz do texto

Primeira pessoa no feminino, firme e calma, conforme [personalidade](../../../../docs/project/bot-personality.md). Sem tom de moderação, sem agressividade e sem a frase "Bot para Discord"; os textos "Eu deixo a sua comunidade em movimento." e "Convide a Kuruttina…" foram rejeitados pelo responsável.

## Barras superiores

Duas barras: `TopBar` (site público e lista de servidores) e `ServerTopBar` (painel `/dashboard/:serverId`). A `TopBar` traz o avatar do bot (Discord), "Kuruttina", o kanji 狂 (decorativo), os links Comandos, Módulos, Termos de serviço e Painel de controle, o idioma, o tema e a conta. A `ServerTopBar` traz o avatar, "‹ Servidores", o ícone e o nome do servidor, o idioma, o tema e a conta. O idioma é o componente único `LanguageIndicator`. No celular nenhuma página pública tem barra superior: a roleta (`WheelMenu`) a substitui.

## Para estender às outras áreas

- Comandos, Módulos e Termos: título em `font-display` e conteúdo funcional em Outfit e nos tokens; sem ilustração de apoio.
- Painel: segue a base funcional; só o cabeçalho pode adotar a serifa.

## Movimento

Orçamento de CPU (a capa anterior chegou a 100% de CPU): nada de animação `infinite`, efeito de cursor ou `requestAnimationFrame` na Home; anime só `transform`/`translate`/`opacity`, uma vez, com `prefers-reduced-motion: no-preference`.
