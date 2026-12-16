import { Collection, type Client } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogSender } from '../apps/bot/src/infrastructure/discord/logs/logSender.js';
import type { LogEntry } from '../apps/bot/src/application/logs/types.js';

const guildId = '1422623678205657160';
const channelId = '333';

function setup() {
  const send = vi.fn(async (_payload: unknown) => undefined);
  const channel = { id: channelId, guildId, isTextBased: () => true, send };
  const guild = {
    id: guildId,
    iconURL: () => null,
    members: { cache: new Map() },
    channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel },
  };
  const client = {
    application: { emojis: { fetch: async () => new Collection() } },
    guilds: { cache: new Map([[guildId, guild]]) },
    users: { cache: new Map(), fetch: async () => null },
  } as unknown as Client;
  const sender = createLogSender(client, { destination: async () => channelId, isActive: async () => true, isLogChannel: async () => false, guildsWith: async () => new Set<string>() });
  return { sender, send };
}

const entry = (extra: Partial<LogEntry> = {}): LogEntry => ({
  key: 'member.join', guildId, at: Date.now(), actor: { kind: 'unknown' }, values: { member: '<@2>' }, ...extra,
});

describe('remetente dos logs', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('rajada pequena sai na hora; a que passa do limite do canal espera a janela', async () => {
    vi.useFakeTimers();
    const { sender, send } = setup();
    for (let index = 0; index < 6; index += 1) sender.send(entry());
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(5_300);
    expect(send).toHaveBeenCalledTimes(6);
  });

  it('depois de uma janela sem envio o canal volta a ter a rajada inteira', async () => {
    vi.useFakeTimers();
    const { sender, send } = setup();
    for (let index = 0; index < 4; index += 1) sender.send(entry());
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(6_000);
    for (let index = 0; index < 4; index += 1) sender.send(entry());
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(8);
    sender.send(entry());
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(8);
    await vi.advanceTimersByTimeAsync(5_300);
    expect(send).toHaveBeenCalledTimes(9);
  });

  it('anexa as imagens como spoiler, sem repetir nome', async () => {
    const { sender, send } = setup();
    sender.send(entry({ key: 'message.delete', files: [{ name: 'foto.png', data: new Uint8Array([1]) }, { name: 'foto.png', data: new Uint8Array([2]) }] }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const payload = send.mock.calls[0]?.[0] as unknown as { files: Array<{ name: string }>; allowedMentions: { parse: string[] } };
    expect(payload.files.map((file) => file.name)).toEqual(['SPOILER_1-foto.png', 'SPOILER_2-foto.png']);
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });

  it('imagem de antes e depois vai sem spoiler, com o nome que o embed cita, antes dos outros arquivos', async () => {
    const { sender, send } = setup();
    sender.send(entry({ key: 'member.avatar_update', images: { combined: { name: 'antes-e-depois.png', data: new Uint8Array([1]) } } }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const payload = send.mock.calls[0]?.[0] as unknown as { files: Array<{ name: string }>; embeds: Array<{ image?: { url: string } }> };
    expect(payload.files.map((file) => file.name)).toEqual(['antes-e-depois.png']);
    expect(payload.embeds[0]?.image).toEqual({ url: 'attachment://antes-e-depois.png' });
  });

  it('log sem arquivos não leva o campo files', async () => {
    const { sender, send } = setup();
    sender.send(entry());
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).not.toHaveProperty('files');
  });
});
