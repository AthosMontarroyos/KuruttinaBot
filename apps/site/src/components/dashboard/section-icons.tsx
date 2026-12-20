import type { ComponentType } from 'react';

type SectionId = 'overview' | 'embeds' | 'member-events' | 'auto-role' | 'roles' | 'tickets' | 'logs';
type SectionIcon = ComponentType<{ className?: string }>;

/** Ícone de uma seção do painel do servidor: grade 24×24, traço 1.8, pontas arredondadas, 20px por padrão. */
function sectionIcon(path: string): SectionIcon {
  function Icon({ className = 'size-5' }: { className?: string }) {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
    );
  }
  return Icon;
}

/** Mapa único seção → ícone, lido pela lateral e pelo seletor do celular. */
const sectionIcons: Record<SectionId, SectionIcon> = {
  overview: sectionIcon('M5 20V10M12 20V4M19 20v-7'),
  embeds: sectionIcon('M4 5h16v11H9l-5 4V5z'),
  'member-events': sectionIcon('M10 4H5v16h5M14 8l4 4-4 4M18 12H9'),
  'auto-role': sectionIcon('M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM3 21c0-3.5 3.2-6 7-6M18 15v6M15 18h6'),
  roles: sectionIcon('M3 12V4h8l10 10-8 8zM7.5 8.5h.01'),
  tickets: sectionIcon('M4 8V6h16v2a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM14 6v3M14 15v3'),
  logs: sectionIcon('M5 4h14v16H5zM9 9h6M9 13h6M9 17h3'),
};

export { sectionIcons };
export type { SectionId, SectionIcon };
