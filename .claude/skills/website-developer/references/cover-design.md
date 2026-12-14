# Capa da Home — linguagem visual para as outras áreas

Direção aprovada pelo responsável: editorial, em preto e branco, com a personagem como foco. Em dezembro de 2026 ganhou a "porta do céu" (a lua atrás da personagem), que substituiu os cordões, o baralho de coringas, o glitch, o grão e o parallax anteriores, e logo depois ficou minimalista: o fundo é a cor lisa do tema, sem névoa, estrelas, meteoros, brilhos nem cortinas, porque o responsável achou que pareciam nuvens sobre a lua. Antes disso, a versão mangá/zine e a tentativa com raios e faixa foram descartadas por parecerem exageradas. Os desenhos (desktop 1440×900 e celular 390×844, claro e escuro) estão nos artefatos de design: veja [design em artefatos](design-artifacts.md). Implementação em `apps/site/src/app/page.tsx`.

Leia só ao desenhar ou rever uma página pública do site. Layout e assets da Home continuam em [home.md](home.md).

## Princípios

- A imagem vem antes da informação: a personagem centralizada, grande, sem moldura, disco ou quadro; ela fica parada (só entra em fade) e nada se mexe atrás dela.
- Tipografia como estrutura: nome em Fraunces peso 300, frase em Fraunces 400, resto em Outfit.
- Poucos elementos, linhas finas de 1px, botões de cantos quase retos (`rounded-[2px]`) sem sombra.
- Nada de função específica no texto enquanto ela não existir. "A Kuruttina" é feminino.

## Composição (desktop ≥1101px)

O nome é dividido em "Kuru" e "ttina", um de cada lado da personagem, como numa capa de revista, porque inteiro atrás dela os dedos e o cabelo escondiam o meio da palavra. Dois blocos no pé da página, cada um com linha fina em cima: à esquerda o selo 狂 (quadrado sólido de 44px sobre a linha) e a frase "Uma guardiã para a sua comunidade, de dia e de noite."; à direita "Eu sou a Kuruttina. Adicione-me ao seu servidor." e os botões "Adicionar ao Discord" (cheio) e "Painel de controle" (contorno). Abaixo de 1101px tudo vai em coluna: nome, arte, frase, botões.

## Voz do texto

Primeira pessoa no feminino, firme e calma, conforme [personalidade](../../../../docs/project/bot-personality.md). Sem tom de moderação, sem agressividade e sem a frase "Bot para Discord"; os textos "Eu deixo a sua comunidade em movimento." e "Convide a Kuruttina…" foram rejeitados pelo responsável.

## Tratamento da imagem

- Arte do R2: `dashboard/LaddingPage/KuruttinaCard.webp` (personagem recortada com asas, fundo transparente, 1024×1024), pela meta `kuruttina-home-cover` (`homeCoverUrl` em `server/config.ts`), a lua `dashboard/LaddingPage/KuruttinaMoon.webp` (720×720, foto da NASA recortada em círculo), pela meta `kuruttina-home-moon` (`homeMoonUrl`), e o brilho dela `dashboard/LaddingPage/KuruttinaMoonGlow.webp`, pela meta `kuruttina-home-moon-glow` (`homeMoonGlowUrl`). Sem os arquivos no R2 a Home mostra o céu, o nome e as ações.
- Fundo transparente é obrigatório: serve nos dois temas. No escuro, o filtro SVG `#home-highlight` (via `--home-art-filter`) clareia as sombras da personagem para ela não sumir no preto; a lua é escurecida no claro (`--home-moon-filter`).

## Barras superiores

Duas barras: `TopBar` (site público e lista de servidores) e `ServerTopBar` (painel `/dashboard/:serverId`). A `TopBar` traz o avatar do bot (Discord), "Kuruttina", o kanji 狂 (decorativo), os links Comandos, Módulos, Termos de serviço e Painel de controle, o idioma, o tema e a conta. A `ServerTopBar` traz o avatar, "‹ Servidores", o ícone e o nome do servidor, o idioma, o tema e a conta. O idioma é o componente único `LanguageIndicator`. No celular nenhuma página pública tem barra superior: a roleta (`WheelMenu`) a substitui.

## Para estender às outras áreas

- Comandos, Módulos e Termos: título em `font-display` e conteúdo funcional em Outfit e nos tokens; sem ilustração de apoio.
- Painel: segue a base funcional; só o cabeçalho pode adotar a serifa. Não aplicar a ilustração em telas de edição.

## Fundo e movimento da Home

- **Fundo liso.** O fundo é a cor do tema (`bg-background`): nada desenhado atrás da lua e da personagem. Não reintroduza névoa (`feTurbulence`), estrelas, meteoros, brilhos que piscam, cortinas de entrada ou gradiente de céu sem pedido explícito; foram removidos a pedido do responsável (parecem nuvens sobre a lua). `tests/home-sky.test.ts` trava isso. Cores do título são tokens (`--color-title*`) e as diferenças não coloridas entre os temas são variáveis `--home-*` declaradas nos três blocos de tema (os dois escuros idênticos); o componente nunca testa o tema.
- Movimento só com `prefers-reduced-motion: no-preference`, e só a entrada: nome, personagem e blocos aparecem uma vez e o brilho do título passa uma vez. Orçamento de CPU (a Home chegou a 100% de CPU em máquina forte): anime só `transform`/`translate`/`opacity`; nunca `background-position` em laço, `filter`, `mask-image` ou variáveis CSS por quadro. **Nada de animação `infinite` na Home**: com a cena montada, qualquer animação contínua faz o navegador recompor todas as camadas a cada quadro (medido: ~1 núcleo de CPU sem GPU; sem nenhuma animação, 0). Sem efeito de cursor nem `requestAnimationFrame`. Antes de acrescentar movimento, meça o processo de GPU e o renderer com a cena parada e durante 40 s (Playwright lendo `/proc`; `document.getAnimations()` lista o que roda) e a média tem de ficar perto de zero.
- O brilho da lua é a imagem do design (`dashboard/LaddingPage/KuruttinaMoonGlow.webp`, R2, branco com alfa, 360 px WebP sem perda, meta `kuruttina-home-moon-glow`), desenhada **por cima** da lua no quadro inteiro e filtrada por `--home-moon-glow-filter`. Ela tem raios e estrias (a opacidade na borda varia de ~30 a 255 conforme o ângulo), então gradiente radial não a reproduz; não troque por gradiente. A imagem também traz neblina sobre a superfície da lua e fumaça fora da borda: a máscara `mask-image` em `.home-moon-glow` deixa só o anel da borda (de 46% a 56% do raio do quadro; a lua tem 48,5%). Sem a máscara a lua parece coberta de nuvens. Alfa WebP com perda gera faixas (banding) visíveis: use sem perda.
