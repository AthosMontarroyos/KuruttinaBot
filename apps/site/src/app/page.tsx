'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { useSkyLife } from '../components/home/useSkyLife';
import { Meteors, SkyBackdrop, SkyDefs, SkyStars, Veils } from '../components/home/Sky';

type HomePageProps = {
  coverUrl: string;
  moonUrl: string;
  moonGlowUrl: string;
  onNotice: (message: string) => void;
};

const display = "font-display font-light leading-none tracking-[-0.045em] [font-variation-settings:'SOFT'_0,'opsz'_144]";
const statement = "m-0 font-display font-normal tracking-[-0.02em] text-text [font-variation-settings:'SOFT'_0,'opsz'_72]";
const cta = 'inline-flex h-[50px] w-full items-center justify-center rounded-[2px] border px-6 text-base leading-4 font-semibold whitespace-nowrap min-[1101px]:h-[52px]';

function HomePage({ coverUrl, moonUrl, moonGlowUrl, onNotice }: HomePageProps) {
  const stage = useRef<HTMLElement>(null);
  useSkyLife(stage);
  const [coverFailed, setCoverFailed] = useState(false);
  const [moonFailed, setMoonFailed] = useState(false);
  // A entrada da personagem só começa quando a imagem chega; antes disso ela fica invisível (sem isso, a animação acabaria antes do arquivo).
  const [coverReady, setCoverReady] = useState(false);
  const art = coverUrl && !coverFailed ? (
    <img
      className={`home-art ${coverReady ? '' : 'opacity-0'}`}
      src={coverUrl}
      width={1024}
      height={1024}
      alt="Ilustração em preto e branco da Kuruttina: uma garota de costas, com cabelo longo e asas de pena abertas, diante da lua."
      fetchPriority="high"
      onLoad={() => setCoverReady(true)}
      onError={() => setCoverFailed(true)}
    />
  ) : null;

  return (
    <main
      ref={stage}
      id="conteudo"
      className="home-stage relative isolate flex min-h-0 flex-1 flex-col items-center overflow-hidden bg-background px-5 pt-6 pb-24 text-text min-[701px]:pt-[132px] min-[1101px]:h-dvh min-[1101px]:min-h-[640px] min-[1101px]:flex-none min-[1101px]:px-0 min-[1101px]:py-0"
    >
      <SkyDefs />
      <SkyBackdrop />

      {/* Celular e tablet: nome, personagem e ações em coluna. */}
      <h1 className={`${display} home-mast relative z-[3] m-0 text-[clamp(64px,19vw,140px)] min-[1101px]:hidden`}>Kuruttina</h1>

      {/* Desktop: o nome dividido nos dois lados da personagem. */}
      <h1 aria-label="Kuruttina" className={`${display} home-mast-wrap m-0 hidden min-[1101px]:block`}>
        <span aria-hidden="true" className="home-mast" style={{ right: 'calc(50% + 330 * var(--s))' }}>Kuru</span>
        <span aria-hidden="true" className="home-mast" style={{ left: 'calc(50% + 330 * var(--s))' }}>ttina</span>
      </h1>

      {/* A lua fica atrás da personagem (camada 1 contra 2) e acompanha o tamanho dela. */}
      <div className="home-portal mt-1 min-[1101px]:mt-0">
        {moonUrl && !moonFailed ? (
          <div className="home-moon" aria-hidden="true">
            <img src={moonUrl} width={720} height={720} alt="" onError={() => setMoonFailed(true)} />
            {/* O brilho (imagem do design, com raios e estrias) vem depois da lua: cobre a borda e acende o contorno. */}
            {moonGlowUrl ? <img className="home-moon-glow" src={moonGlowUrl} width={1000} height={1000} alt="" /> : null}
          </div>
        ) : null}
        {art}
      </div>
      <Meteors />
      <SkyStars />
      <Veils />

      <div style={{ '--home-delay': '1s' } as CSSProperties} className="home-rise relative z-[4] mt-4 flex w-full max-w-[420px] flex-col gap-3 min-[1101px]:absolute min-[1101px]:bottom-16 min-[1101px]:left-[5%] min-[1101px]:mt-0 min-[1101px]:w-[min(330px,28%)] min-[1101px]:max-w-none min-[1101px]:gap-[18px]">
        <div className="flex items-center gap-3.5">
          <span aria-hidden="true" className="home-flicker flex size-11 shrink-0 items-center justify-center bg-text font-['Noto_Serif_JP','Hiragino_Mincho_ProN',serif] text-[28px] leading-none font-bold text-background">狂</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <p className={`${statement} text-[25px] leading-[1.12] min-[1101px]:text-[34px]`}>Uma guardiã para a sua comunidade, de dia e de noite.</p>
      </div>

      <div style={{ '--home-delay': '1.2s' } as CSSProperties} className="home-rise relative z-[4] mt-3.5 flex w-full max-w-[420px] flex-col gap-2.5 min-[1101px]:absolute min-[1101px]:right-[5%] min-[1101px]:bottom-16 min-[1101px]:mt-0 min-[1101px]:w-[min(300px,26%)] min-[1101px]:max-w-none min-[1101px]:gap-3.5 min-[1101px]:border-t min-[1101px]:border-border min-[1101px]:pt-[18px]">
        <p className="m-0 mb-1 hidden text-base leading-[1.45] text-muted min-[1101px]:block">Eu sou a Kuruttina. Adicione-me ao seu servidor.</p>
        <button className={`${cta} border-button bg-button text-button-text hover:opacity-90`} type="button" onClick={() => onNotice('O convite do bot estará disponível em breve.')}>
          Adicionar ao Discord
        </button>
        <a className={`${cta} border-text bg-transparent text-text hover:bg-surface`} href="/dashboard">
          Painel de controle
        </a>
      </div>
    </main>
  );
}

export { HomePage };
