/** Canonical TMD vocabulary. Removed aliases are retained here only for diagnostics. */
export const METADATA_FIELDS = {
  priority: "Priority from 1 (highest) to 5 (lowest)",
  tags: "Comma-separated tags",
  assignee: "Comma-separated assignees",
  fullname: "Display name of the preceding assignee",
  email: "Email address of the preceding assignee",
  est: "Estimated effort, for example 1h30m",
  spent: "Recorded effort, for example 45m",
  created: "Creation date and time",
  started: "Start of the planned time range",
  scheduled: "Planned work date and time",
  due: "Deadline",
  completion: "Completion date and time",
  cancelled: "Cancellation date and time",
  repeat: "Recurrence, for example every weekdays 09:00",
  enc: "Encrypted task text",
} as const;

export const FIELD_ALIASES: Readonly<Record<string, string>> = {
  p: "priority",
  tag: "tags",
  assignees: "assignee",
  owner: "assignee",
  at: "assignee",
  full_name: "fullname",
  "full-name": "fullname",
  mail: "email",
  estimate: "est",
  start: "started",
  end: "due",
  completed: "completion",
  canceled: "cancelled",
  recur: "repeat",
  every: "repeat",
};

export const CLASS_ALIASES: Readonly<Record<string, string>> = {
  hide: "private",
  "section-icon": "icon",
  "not-icon": "no-icon",
  image: "no-icon",
};

export const PRIORITY_ALIASES: Readonly<Record<string, string>> = {
  urgent: "1", critical: "1", highest: "1",
  high: "2",
  medium: "3", normal: "3",
  low: "4",
  lowest: "5", trivial: "5",
};

export const DIRECTIVE_ALIASES: Readonly<Record<string, string>> = {
  view: "mode",
  side_bar: "sidebar",
  side_bar_compact: "sidebar_compact",
  outline_num: "outline_numbering",
  sidebar_numbering: "outline_numbering",
  task_order: "order",
  task_group: "group",
  show_group_header: "group_header",
  task_numbering: "numbering",
  task_numbering_restart: "restart",
  task_numbering_reversed: "reversed",
  task_numbering_prefixed: "prefixed",
  indicator: "look",
  style: "css",
  stylesheet: "css",
};

const ordered = (values: string[]): string[] => values.flatMap((v) => [v, `${v}-desc`]);

export const DIRECTIVES: Readonly<Record<string, readonly string[] | null>> = {
  mode: ["preview", "split", "source", "kanban"],
  sidebar: ["tree", "folder", "places", "outline", "none"],
  sidebar_compact: ["true", "false"],
  outline_numbering: ["true", "false"],
  order: ["default", ...ordered(["due", "start", "priority", "alpha", "state"])],
  group: ["none", ...ordered(["due", "priority", "tag", "state"])],
  group_header: ["true", "false"],
  numbering: ["none", "source", "sequence"],
  restart: ["true", "false"],
  reversed: ["true", "false"],
  prefixed: ["true", "false"],
  look: ["box", "round", "diamond", "plain", "badge", "square", "pill", "check", "ring", "flag"],
  css: null,
};

export const LEVEL_DIRECTIVES = ["order", "group", "numbering", "restart", "reversed"] as const;

export const DIAGRAM_ALIASES: Readonly<Record<string, string>> = {
  seq: "sequence",
  flow: "flowchart",
};

export function lookup(map: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export function isValidDate(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

export function isValidTime(time: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
}

export function isValidPoint(value: string): boolean {
  if (isValidDate(value) || isValidTime(value)) return true;
  const m = /^(\S+) (\S+)$/.exec(value);
  return Boolean(m && isValidDate(m[1]) && isValidTime(m[2]));
}

export function isValidBase64(value: string): boolean {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value) || !value) return false;
  try {
    return btoa(atob(value)) === value;
  } catch {
    return false;
  }
}

export function isValidEncryptedPayload(value: string): boolean {
  if (!isValidBase64(value)) return false;
  const bytes = atob(value);
  return bytes.length >= 45 && bytes.charCodeAt(0) === 1;
}
