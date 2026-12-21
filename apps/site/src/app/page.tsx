'use client';

type HomePageProps = {
  onNotice: (message: string) => void;
};

const cta = 'inline-flex h-11 items-center justify-center rounded-full border px-6 text-sm font-semibold whitespace-nowrap';

/** Home provisória e mínima: só o nome e as duas ações, sobre o fundo liso do tema. */
function HomePage({ onNotice }: HomePageProps) {
  return (
    <main id="conteudo" className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-8 bg-background px-5 text-text">
      <h1 className="m-0 font-display text-[56px] leading-none font-light tracking-[-0.04em] min-[701px]:text-[80px]">Kuruttina</h1>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button className={`${cta} border-button bg-button text-button-text hover:opacity-90`} type="button" onClick={() => onNotice('O convite do bot estará disponível em breve.')}>
          Adicionar ao Discord
        </button>
        <a className={`${cta} border-border bg-transparent text-text hover:bg-surface`} href="/dashboard">
          Painel de controle
        </a>
      </div>
    </main>
  );
}

export { HomePage };
