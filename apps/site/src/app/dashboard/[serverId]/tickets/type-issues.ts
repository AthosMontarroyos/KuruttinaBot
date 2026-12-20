import { describeTemplateIssues } from '../../../../components/message-editor/format-issue.js';
import { MAX_OPEN_PER_USER, MAX_STAFF_ROLES, MAX_TICKET_TYPES, NAME_PATTERN_MAX, TICKET_TYPE_NAME_MAX } from '@kuruttina/message-templates/ticket-config';
import type { TicketErrorCode, TicketMessageKind, TicketTypeIssue } from './tickets-api.js';

/** Campo do formulário que recebe a mensagem de erro; `messages` é o bloco das cinco mensagens (com `kind`, vai ao card). */
export type TypeFormField = 'name' | 'parentId' | 'staffRoleIds' | 'namePattern' | 'maxOpenPerUser' | 'enabled' | 'mode' | 'messages';

export type TypeIssueMessage = { field: TypeFormField; kind: TicketMessageKind | null; message: string };

/**
 * Frase em português para um problema que o servidor achou no tipo. O campo e, nas mensagens, o tipo de mensagem
 * dizem onde mostrar. `details` vem da validação do modelo (mensagem personalizada) e é explicado como nos modelos.
 */
export function describeTypeIssue(issue: TicketTypeIssue): TypeIssueMessage {
  const field = issue.field;
  switch (field) {
    case 'name':
      if (issue.code === 'required') return { field, kind: null, message: 'Dê um nome para o tipo.' };
      if (issue.code === 'too_long') return { field, kind: null, message: `O nome pode ter até ${TICKET_TYPE_NAME_MAX} caracteres.` };
      return { field, kind: null, message: 'O nome tem caracteres que não podem ser usados.' };
    case 'parentId':
      return { field, kind: null, message: 'Escolha onde o ticket vai abrir.' };
    case 'staffRoleIds':
      if (issue.code === 'required') return { field, kind: null, message: 'Escolha ao menos um cargo de staff.' };
      if (issue.code === 'too_many') return { field, kind: null, message: `Use no máximo ${MAX_STAFF_ROLES} cargos de staff.` };
      return { field, kind: null, message: 'Há cargos repetidos ou inválidos. Tire e adicione os cargos de novo.' };
    case 'namePattern':
      if (issue.code === 'required') return { field, kind: null, message: 'Escreva o padrão do nome.' };
      if (issue.code === 'too_long') return { field, kind: null, message: `O padrão pode ter até ${NAME_PATTERN_MAX} caracteres.` };
      if (issue.code === 'missing_number') return { field, kind: null, message: 'O nome precisa ter {numero}. Exemplo: denuncia{numero}.' };
      return { field, kind: null, message: 'O padrão do nome tem variáveis ou caracteres que não podem ser usados.' };
    case 'maxOpenPerUser':
      return { field, kind: null, message: `Escolha de 1 a ${MAX_OPEN_PER_USER} tickets abertos por pessoa.` };
    case 'enabled':
    case 'mode':
      return { field, kind: null, message: 'Escolha uma opção válida.' };
    case 'messages': {
      const kind = issue.kind ?? null;
      if (issue.details && issue.details.length > 0) return { field, kind, message: describeTemplateIssues(issue.details).join('\n') };
      if (kind === null) return { field, kind, message: 'As mensagens do tipo não são válidas.' };
      return { field, kind, message: 'Esta mensagem não está no formato certo. Confira o conteúdo.' };
    }
    default:
      return { field: 'messages', kind: null, message: 'Confira os campos do tipo.' };
  }
}

/** Frase para um erro do servidor que não é de campo (salvar, apagar ou carregar). */
export function describeTypeError(error: TicketErrorCode): string {
  switch (error) {
    case 'quota': return `Este servidor já tem o máximo de tipos de ticket (${MAX_TICKET_TYPES}). Apague um tipo para criar outro.`;
    case 'duplicate': return 'Já existe um tipo com esse nome.';
    case 'conflict': return 'Alguém alterou este tipo. Recarregue para ver a versão atual.';
    case 'invalid_reference': return 'A categoria, o canal ou uma mensagem escolhida não existe mais. Escolha de novo.';
    case 'invalid_roles': return 'Um dos cargos não pode ser usado (cargo gerenciado ou que não existe mais). Escolha de novo.';
    case 'not_found': return 'Esse tipo de ticket não existe mais.';
    case 'in_use': return 'Este tipo está em uso por Components.';
    case 'bot_not_in_guild': return 'O bot não está neste servidor.';
    case 'unauthenticated': return 'Sua sessão expirou. Entre de novo para continuar.';
    case 'too_large': return 'O conteúdo é grande demais para uma mensagem do ticket.';
    default: return 'Não foi possível falar com o servidor agora.';
  }
}
