/**
 * Grade do painel de um servidor (decisão de novembro de 2026): o topo (`ServerTopBar`) e a lateral (`page.tsx`) dividem a
 * mesma largura de coluna e as mesmas bordas, então nada fica desalinhado por 5 px. Tamanhos fixos: o painel não cresce com a
 * largura da tela (sem `vw` nem `clamp`).
 *
 *     x = 24          logo, "Servidores", rótulos e ícones da lateral (12 de padding da lateral + 10 do item)
 *     x = coluna      borda da lateral, que continua pelo topo
 *     x = coluna + 40 nome do servidor, título e cartões (o respiro do conteúdo)
 *     x = largura − 40  conta no topo e fim do conteúdo
 *
 * A largura da coluna é escolhida pelo usuário (`lib/sidebar.ts`, de 200 a 320 px, ou 64 px na versão compacta) e chega aos dois
 * pela variável CSS `--sidebar-w`. Mudar o respiro ou a altura aqui muda o topo e a lateral juntos; nunca repita esses valores
 * nos componentes.
 */

/** Largura da coluna da lateral (e da zona esquerda do topo): a variável `--sidebar-w`, com 224px até a leitura da preferência. */
const serverColumnWidth = 'min-[701px]:w-[var(--sidebar-w,224px)]';

/** Respiro lateral do conteúdo e da zona direita do topo (40px), igual nos dois. */
const serverContentInset = 'min-[701px]:px-10';

/** Altura do topo; a lateral fixa começa logo abaixo. */
const serverHeaderHeight = '60px';

export { serverColumnWidth, serverContentInset, serverHeaderHeight };
