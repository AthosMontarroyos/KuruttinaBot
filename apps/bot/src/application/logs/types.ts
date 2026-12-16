import type { LogEventKey } from './events.js';
import type { EmbedLevel } from '#bot/application/messages/embedColors.js';

/** Arquivo que acompanha o log (a imagem de uma mensagem apagada). O remetente o envia como spoiler. */
export interface LogFile {
  readonly name: string;
  readonly data: Uint8Array;
}

/**
 * Imagens do embed. `combined` é a imagem de antes e depois (antiga à esquerda, nova à direita) montada na hora do evento;
 * vai anexada e ocupa a imagem grande. Sem ela, vale o caminho por endereço do CDN: a nova (grande) e a anterior
 * (miniatura), nada baixado nem guardado.
 */
export interface LogImages {
  readonly image?: string;
  readonly thumbnail?: string;
  readonly combined?: LogFile;
}

/** Quem executou a ação. `discord` é o próprio Discord (cargos gerenciados); `unknown` não foi identificado. */
export type LogActor =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'discord' }
  | { readonly kind: 'unknown' };

/**
 * Fato recebido do Gateway, ainda sem decisão. O tratador do Gateway só descreve o que viu;
 * quem decide qual log é o certo é o resolvedor (resolver.ts).
 */
export interface LogCandidate {
  readonly key: LogEventKey;
  readonly guildId: string;
  /** Instante do evento, em ms. */
  readonly at: number;
  /** Alvo da ação (membro ou usuário). Usado para casar com o audit log e com outros candidatos. */
  readonly subjectId?: string;
  readonly channelId?: string;
  readonly roleId?: string;
  /** Presente quando o evento já traz o autor (ex.: o próprio membro, o autor da mensagem). */
  readonly actor?: LogActor;
  /** Valores para `{nome}` na frase e nos campos, já formatados (menções, nomes, datas). */
  readonly values: Readonly<Record<string, string>>;
  /** Dados só para as regras (antes/depois, tags do cargo...). Nunca vão para o embed. */
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Texto do rodapé, normalmente o ID do objeto principal. */
  readonly footer?: string;
  /** Arquivos que vão junto do embed. */
  readonly files?: readonly LogFile[];
  readonly images?: LogImages;
}

/** Log já decidido, pronto para renderizar. */
export interface LogEntry {
  readonly key: LogEventKey;
  readonly guildId: string;
  readonly at: number;
  readonly actor: LogActor;
  readonly values: Readonly<Record<string, string>>;
  readonly footer?: string;
  readonly files?: readonly LogFile[];
  readonly images?: LogImages;
  /** Sobrescreve o nível padrão do evento. */
  readonly level?: EmbedLevel;
}

/** Decisão de uma regra de conflito para um candidato. */
export type LogDecision =
  | { readonly kind: 'emit'; readonly entry: LogEntry }
  | { readonly kind: 'suppress'; readonly reason: string };
