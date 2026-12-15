/**
 * Entrada e saída não aceitam botões nem menus (`allowComponents={false}`), então a cópia de um template
 * leva só o texto e os embeds. Devolve o JSON pronto para o editor; o diálogo já avisa, por template, quantos
 * botões e menus ficam de fora.
 */
function cloneTemplateContent(content: unknown): { contentJson: string } {
  const source = content !== null && typeof content === 'object' && !Array.isArray(content) ? (content as Record<string, unknown>) : {};
  return { contentJson: JSON.stringify({ ...source, components: [] }) };
}

export { cloneTemplateContent };
