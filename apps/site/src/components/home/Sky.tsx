/** Filtros compartilhados: o realce das sombras da personagem (só no tema escuro, via `--home-art-filter`). */
function SkyDefs() {
  const table = (values: string) => (
    <feComponentTransfer>
      <feFuncR type="table" tableValues={values} />
      <feFuncG type="table" tableValues={values} />
      <feFuncB type="table" tableValues={values} />
    </feComponentTransfer>
  );
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
      <defs>
        <filter id="home-highlight" colorInterpolationFilters="sRGB">{table('0 .13 .34 .58 .78 .92')}</filter>
        <filter id="home-highlight-small" colorInterpolationFilters="sRGB">{table('0 .1 .27 .44 .56 .64')}</filter>
      </defs>
    </svg>
  );
}

export { SkyDefs };
