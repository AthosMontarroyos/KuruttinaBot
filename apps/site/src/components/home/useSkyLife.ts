import { useEffect, type RefObject } from 'react';
import { momentDelay, pickMoment } from '../../lib/sky-life.js';

/**
 * Dispara os "momentos" do céu (ver `lib/sky-life.ts`): marca `data-fire` nos elementos que vão animar e tira a marca quando a animação acaba,
 * de modo que, entre um momento e outro, não há animação rodando. Pausa com a aba escondida e não faz nada com movimento reduzido.
 */
function useSkyLife(stage: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = stage.current;
    if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let timer = 0;

    const fire = (target: Element | null | undefined): void => {
      if (!target || target.hasAttribute('data-fire')) return;
      target.setAttribute('data-fire', '');
      target.addEventListener('animationend', () => target.removeAttribute('data-fire'), { once: true });
    };

    const schedule = (): void => {
      timer = window.setTimeout(() => {
        if (!document.hidden) {
          const sparkles = element.querySelectorAll('.home-sparkle');
          const moment = pickMoment(sparkles.length);
          fire(element.querySelector(`.home-m${moment.meteor}`));
          for (const index of moment.sparkles) fire(sparkles[index]);
          if (moment.flicker) fire(element.querySelector('.home-flicker'));
        }
        schedule();
      }, momentDelay());
    };

    schedule();
    return () => window.clearTimeout(timer);
  }, [stage]);
}

export { useSkyLife };
