import type { Chat, ChatDetail, ChatMessage } from '2dai-cloud-sdk';

/** A chat in a list or after a change: the summary cut at 240 characters, flags only when set. */
export function chatRow(c: Chat): Record<string, unknown> {
  return {
    chatId: c.chatId,
    title: c.title,
    ...(c.summary ? { summary: c.summary.length > 240 ? `${c.summary.slice(0, 239)}…` : c.summary } : {}),
    mode: c.mode,
    ...(c.favorite ? { favorite: true } : {}),
    ...(c.nsfw ? { nsfw: true } : {}),
    chatFolderId: c.chatFolderId,
    messageCount: c.messageCount,
    lastMessageAt: c.lastMessageAt,
    ...(c.trashed ? { trashed: true, trashedAt: c.trashedAt } : {}),
    ...(c.busy ? { busy: true } : {}),
    ...(c.generating ? { generating: c.generating } : {}),
  };
}

/** The chat read by get_chat: its full summary, references and draft. */
export function chatDetail(c: ChatDetail): Record<string, unknown> {
  return {
    chatId: c.chatId,
    title: c.title,
    ...(c.summary ? { summary: c.summary } : {}),
    mode: c.mode,
    favorite: c.favorite,
    nsfw: c.nsfw,
    chatFolderId: c.chatFolderId,
    messageCount: c.messageCount,
    trashed: c.trashed,
    busy: c.busy,
    references: (c.references ?? []).map((r) => ({
      index: r.index, creationId: r.creationId, kind: r.kind, role: r.role,
      ...(r.description ? { description: r.description } : {}),
      ...(r.missing ? { missing: true } : {}),
    })),
    draft: c.draft,
  };
}

/** One message in compact form: the text, the card's prompt and the creationIds of its results (never an image). */
export function messageRow(m: ChatMessage): Record<string, unknown> {
  const c = m.card;
  return {
    index: m.index,
    role: m.role,
    at: m.createdAt,
    ...(m.text !== undefined ? { text: m.text } : {}),
    ...(m.reply !== undefined ? { reply: m.reply } : {}),
    ...(m.truncated ? { truncated: true } : {}),
    ...(m.edited ? { edited: true } : {}),
    ...(m.references?.length ? { references: m.references } : {}),
    ...(c ? {
      card: {
        kind: c.kind,
        ...(c.tool ? { tool: c.tool } : {}),
        ...(c.prompt ? { prompt: c.prompt } : {}),
        ...(c.negativePrompt ? { negativePrompt: c.negativePrompt } : {}),
        ...(c.settings && Object.keys(c.settings).length ? { settings: c.settings } : {}),
        ...(c.status ? { status: c.status } : {}),
        ...(typeof c.costUsd === 'number' ? { costUsd: c.costUsd } : {}),
        ...(c.results?.length ? { creationIds: c.results.map((r) => r.creationId) } : {}),
        ...(c.queueIds?.length ? { queueIds: c.queueIds } : {}),
        ...(c.failure ? { failure: c.failure } : {}),
        ...(c.searchQuery ? { searchQuery: c.searchQuery } : {}),
      },
    } : {}),
    ...(m.system ? { system: m.system } : {}),
    ...(m.blocked ? { blocked: m.blocked } : {}),
  };
}
