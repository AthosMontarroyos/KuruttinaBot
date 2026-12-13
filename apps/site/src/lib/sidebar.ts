import { useSyncExternalStore } from 'react';

/**
 * Largura da lateral do painel de um servidor (decisão de novembro de 2026): o usuário arrasta a borda para escolher a largura
 * e, abaixo de `SIDEBAR_SNAP`, a lateral encaixa na versão compacta (só ícones). A largura vale para a lateral e para o topo,
 * que leem a mesma variável CSS `--sidebar-w`, e fica guardada no navegador.
 */
const SIDEBAR_DEFAULT = 224;
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 320;
const SIDEBAR_COMPACT = 64;
/** Arrastar abaixo disso encaixa na versão compacta; acima, a largura é limitada entre o mínimo e o máximo. */
const SIDEBAR_SNAP = 150;
/** Passo das setas do teclado na alça de redimensionar. */
const SIDEBAR_STEP = 16;

const WIDTH_KEY = 'kuruttina:sidebar-width';
const EXPANDED_KEY = 'kuruttina:sidebar-expanded';

/** Largura final para uma largura pedida (arrastar): compacta, ou limitada entre o mínimo e o máximo. */
function resolveSidebarWidth(requested: number): number {
  if (!Number.isFinite(requested)) return SIDEBAR_DEFAULT;
  if (requested < SIDEBAR_SNAP) return SIDEBAR_COMPACT;
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(requested)));
}

/** Passo do teclado: alarga ou estreita uma vez; passar do mínimo estreitando vira compacta, e alargar a compacta volta ao mínimo. */
function stepSidebarWidth(current: number, direction: 1 | -1): number {
  if (current <= SIDEBAR_COMPACT) return direction === 1 ? SIDEBAR_MIN : SIDEBAR_COMPACT;
  if (direction === -1 && current <= SIDEBAR_MIN) return SIDEBAR_COMPACT;
  return resolveSidebarWidth(current + direction * SIDEBAR_STEP);
}

function readStored(key: string): number | null {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Navegador sem armazenamento (janela privada, dados bloqueados): a largura só vale nesta visita.
  }
}

let width = SIDEBAR_DEFAULT;
/** Última largura não compacta, para o botão de recolher/expandir voltar a ela. */
let expanded = SIDEBAR_DEFAULT;
const listeners = new Set<() => void>();

function apply(): void {
  document.documentElement.style.setProperty('--sidebar-w', `${width}px`);
}

if (typeof window !== 'undefined') {
  const storedWidth = readStored(WIDTH_KEY);
  const storedExpanded = readStored(EXPANDED_KEY);
  if (storedExpanded !== null) expanded = resolveSidebarWidth(storedExpanded) === SIDEBAR_COMPACT ? SIDEBAR_DEFAULT : resolveSidebarWidth(storedExpanded);
  if (storedWidth !== null) width = storedWidth <= SIDEBAR_COMPACT ? SIDEBAR_COMPACT : resolveSidebarWidth(storedWidth);
  apply();
}

function setSidebarWidth(requested: number): void {
  const next = resolveSidebarWidth(requested);
  if (next === width) return;
  width = next;
  writeStored(WIDTH_KEY, next);
  apply();
  listeners.forEach((listener) => listener());
}

/** Fixa a largura atual como a "expandida" (o que o botão de expandir restaura). Chamada ao soltar a alça ou ao usar o teclado, não a cada passo do arraste: arrastar até o compacto passa por larguras intermediárias. */
function commitSidebarWidth(): void {
  if (width === SIDEBAR_COMPACT) return;
  expanded = width;
  writeStored(EXPANDED_KEY, width);
}

function toggleSidebarCompact(): void {
  setSidebarWidth(width === SIDEBAR_COMPACT ? expanded : SIDEBAR_COMPACT);
  commitSidebarWidth();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useSidebar(): { width: number; compact: boolean; setWidth: (requested: number) => void; commit: () => void; toggle: () => void } {
  const current = useSyncExternalStore(subscribe, () => width, () => SIDEBAR_DEFAULT);
  return { width: current, compact: current === SIDEBAR_COMPACT, setWidth: setSidebarWidth, commit: commitSidebarWidth, toggle: toggleSidebarCompact };
}

export {
  commitSidebarWidth,
  SIDEBAR_COMPACT,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_SNAP,
  SIDEBAR_STEP,
  resolveSidebarWidth,
  setSidebarWidth,
  stepSidebarWidth,
  toggleSidebarCompact,
  useSidebar,
};
