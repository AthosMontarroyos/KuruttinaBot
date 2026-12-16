/**
 * Classes do editor que imita o visual do Discord (cores fixas do Discord, não os tokens do site).
 * Usadas pelo editor de botões, de menus, pelas linhas de componentes e pelo seletor de emoji.
 */

/** Botão cinza do Discord ("Adicionar botão", "Botões", "Menu de seleção", "Remover emoji"). */
export const discordButton = 'rounded bg-[#383a40] px-3 py-1 text-sm font-medium text-[#dbdee1] hover:bg-[#4e5058] hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#5865f2] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-[#383a40] disabled:hover:text-[#dbdee1]';

/** Campo de texto e select dentro de um popover do editor; a cor do contorno vem junto (`outline-[#4e5058]` ou a de erro). */
export const discordField = 'min-h-8 w-full rounded bg-[#1e1f22] px-2 text-sm text-[#dbdee1] outline outline-1 focus:outline-[#5865f2] disabled:cursor-not-allowed disabled:opacity-60';

/** Rótulo em caixa alta dos campos do editor. */
export const discordLabel = 'text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]';

/** Popover escuro aberto pela engrenagem; a largura vem junto. */
export const discordPopover = 'absolute left-0 top-full z-10 mt-2 flex flex-col gap-3 rounded-[8px] border border-white/10 bg-[#111214] p-3 text-left text-[#dbdee1] shadow-2xl';
