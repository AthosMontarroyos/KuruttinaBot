import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Cifra das mensagens guardadas no banco para o log de mensagem apagada (AES-256-GCM).
 * A chave (`MESSAGE_CACHE_KEY`, 32 bytes em base64) fica no Infisical e só chega ao bot; o banco e os dumps guardam
 * só o bloco cifrado. O servidor, o canal e o ID da mensagem entram como dado autenticado: um bloco copiado para
 * outra linha não abre.
 *
 * Formato: versão (1 byte) | nonce (12) | tag (16) | texto cifrado.
 */
const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
export const MESSAGE_KEY_BYTES = 32;

/** O que o log precisa de uma mensagem: autor, texto e a mensagem respondida. */
export interface CachedMessageContent {
  readonly authorId: string;
  readonly content: string;
  readonly replyTo?: { readonly channelId: string; readonly messageId: string };
}

export interface MessageCipher {
  seal(where: MessageLocation, message: CachedMessageContent): Buffer;
  /** `null` quando o bloco não abre (outra chave, outra linha, corrompido) ou não tem o formato esperado. */
  open(where: MessageLocation, payload: Uint8Array): CachedMessageContent | null;
}

export interface MessageLocation {
  readonly guildId: string;
  readonly channelId: string;
  readonly messageId: string;
}

const snowflake = /^[1-9]\d{16,19}$/u;
const aad = ({ guildId, channelId, messageId }: MessageLocation): Buffer => Buffer.from(`kuruttina:message:${guildId}:${channelId}:${messageId}`, 'utf8');

/** Lê a chave em base64; `null` quando não tem exatamente 32 bytes. */
export function parseMessageKey(value: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return null;
  const key = Buffer.from(value, 'base64');
  return key.length === MESSAGE_KEY_BYTES ? key : null;
}

export function createMessageCipher(key: Uint8Array): MessageCipher {
  if (key.length !== MESSAGE_KEY_BYTES) throw new RangeError('MESSAGE_CACHE_KEY must have 32 bytes');
  const secret = Buffer.from(key);
  return {
    seal(where, message) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', secret, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(aad(where));
      const body: Record<string, unknown> = { a: message.authorId, c: message.content };
      if (message.replyTo) body['r'] = [message.replyTo.channelId, message.replyTo.messageId];
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), encrypted]);
    },
    open(where, payload) {
      try {
        const data = Buffer.from(payload);
        if (data.length < 1 + NONCE_BYTES + TAG_BYTES + 1 || data[0] !== VERSION) return null;
        const nonce = data.subarray(1, 1 + NONCE_BYTES);
        const tag = data.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
        const decipher = createDecipheriv('aes-256-gcm', secret, nonce, { authTagLength: TAG_BYTES });
        decipher.setAAD(aad(where));
        decipher.setAuthTag(tag);
        const text = Buffer.concat([decipher.update(data.subarray(1 + NONCE_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
        const body: unknown = JSON.parse(text);
        if (typeof body !== 'object' || body === null) return null;
        const { a, c, r } = body as { a?: unknown; c?: unknown; r?: unknown };
        if (typeof a !== 'string' || !snowflake.test(a) || typeof c !== 'string') return null;
        const reply = Array.isArray(r) && r.length === 2 && r.every((id) => typeof id === 'string' && snowflake.test(id))
          ? { channelId: r[0] as string, messageId: r[1] as string }
          : undefined;
        return { authorId: a, content: c, ...(reply ? { replyTo: reply } : {}) };
      } catch {
        return null;
      }
    },
  };
}
