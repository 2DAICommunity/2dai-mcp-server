/** Hex ids of the platform (creations, chats, workflows, runs, tasks, folders). */
export const ID32 = /^[0-9a-f]{32}$/i;

/** The folder palette: chat / Studio folders and Cloud folder groups (anything else: 400 INVALID_COLOR). */
export const FOLDER_COLORS = ['violet', 'indigo', 'blue', 'sky', 'teal', 'green', 'amber', 'orange', 'pink', 'red'] as const;

/** Orders of the Cloud folder and folder-group lists; `index` is the user's manual sidebar order. */
export const FOLDER_SORTS = ['index', 'date-desc', 'date-asc', 'name-asc', 'name-desc', 'update-desc'] as const;

/** The fields worth sending to the API: an unset optional argument (undefined, an empty string or an empty list) is
 *  left out; `false` and `0` are values and stay. */
export function compact<T extends object>(fields: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    out[key] = value;
  }
  return out as T;
}

/** A folder argument: `"none"` (any case) or an empty string means "no folder" (null). */
export function folderArg(v: string | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  return t === '' || t.toLowerCase() === 'none' ? null : t;
}
