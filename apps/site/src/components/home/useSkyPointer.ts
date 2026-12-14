import { useEffect, type RefObject } from 'react';
import { ease, skyOffsets } from '../../lib/sky-pointer.js';

/**
 * Cursor sobre o céu da Home: grava no palco a posição suavizada (`--mx`, `--my`) e os deslocamentos da lua e das estrelas.
 * O CSS usa essas variáveis para acender estrelas e o halo perto do cursor. Sem efeito para quem prefere menos movimento.
 */
function useSkyPointer(stage: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = stage.current;
    if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let inside = false;
    let frame = 0;

    const draw = (): void => {
      x = ease(x, targetX, 0.14);
      y = ease(y, targetY, 0.14);
      const box = element.getBoundingClientRect();
      const offsets = skyOffsets(box.width ? x / box.width - 0.5 : 0, box.height ? y / box.height - 0.5 : 0);
      element.style.setProperty('--mx', `${x}px`);
      element.style.setProperty('--my', `${y}px`);
      element.style.setProperty('--pxm', `${offsets.moonX}px`);
      element.style.setProperty('--pym', `${offsets.moonY}px`);
      element.style.setProperty('--pxs', `${offsets.skyX}px`);
      element.style.setProperty('--pys', `${offsets.skyY}px`);
      const moving = Math.abs(targetX - x) + Math.abs(targetY - y) > 0.5;
      frame = inside || moving ? requestAnimationFrame(draw) : 0;
    };

    const onMove = (event: PointerEvent): void => {
      const box = element.getBoundingClientRect();
      targetX = event.clientX - box.left;
      targetY = event.clientY - box.top;
      if (!inside) {
        x = targetX;
        y = targetY;
      }
      inside = true;
      element.dataset.pointer = '';
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const onLeave = (): void => {
      inside = false;
      delete element.dataset.pointer;
    };

    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    return () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
      cancelAnimationFrame(frame);
    };
  }, [stage]);
}

export { useSkyPointer };
