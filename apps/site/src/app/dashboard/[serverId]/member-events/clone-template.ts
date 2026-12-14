/**
 * Entrada e saída não aceitam botões nem menus (`allowComponents={false}`), então a cópia de um template
 * leva só o texto e os embeds. Devolve o JSON pronto para o editor e quantas linhas de componentes ficaram de fora.
 */
function cloneTemplateContent(content: unknown): { contentJson: string; droppedRows: number } {
  const source = content !== null && typeof content === 'object' && !Array.isArray(content) ? (content as Record<string, unknown>) : {};
  const rows = Array.isArray(source.components) ? source.components.length : 0;
  return { contentJson: JSON.stringify({ ...source, components: [] }), droppedRows: rows };
}

export { cloneTemplateContent };
