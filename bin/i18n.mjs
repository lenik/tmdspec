import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseMo(data) {
  let little = data.readUInt32LE(0) === 0x950412de;
  if (!little && data.readUInt32BE(0) !== 0x950412de) throw new Error("invalid gettext catalog");
  const u32 = (offset) => little ? data.readUInt32LE(offset) : data.readUInt32BE(offset);
  const count = u32(8);
  const originals = u32(12);
  const translations = u32(16);
  const read = (table, i) => {
    const length = u32(table + i * 8);
    const offset = u32(table + i * 8 + 4);
    return data.toString("utf8", offset, offset + length);
  };
  const catalog = new Map();
  for (let i = 0; i < count; i++) catalog.set(read(originals, i), read(translations, i));
  return catalog;
}

function parsePo(data) {
  const catalog = new Map();
  let id = null, str = null, field = null;
  const flush = () => {
    if (id !== null && str) catalog.set(id, str);
    id = null; str = null; field = null;
  };
  for (const line of data.split(/\r?\n/)) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const m = /^(msgid|msgstr)\s+(".*")$/.exec(line);
    if (m) {
      if (m[1] === "msgid") {
        flush();
        id = JSON.parse(m[2]);
      } else {
        str = JSON.parse(m[2]);
      }
      field = m[1];
    } else if (line.startsWith('"') && field) {
      if (field === "msgid") id += JSON.parse(line);
      else str += JSON.parse(line);
    }
  }
  flush();
  return catalog;
}

export function loadTranslator(env = process.env) {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
  if (!env.LANGUAGE && (!locale || locale === "C" || locale === "POSIX" || locale.startsWith("C."))) {
    return (message) => message;
  }
  const requested = (env.LANGUAGE || locale).split(":");
  const candidates = [];
  for (const item of requested) {
    const normalized = item.split(".")[0].split("@")[0].replace("-", "_");
    if (!normalized) continue;
    candidates.push(normalized);
    const language = normalized.split("_")[0];
    if (language === "zh" && normalized === "zh") candidates.push("zh_CN");
    else if (!normalized.startsWith("zh_")) candidates.push(language);
  }
  const dirs = [
    env.TMDSPEC_LOCALEDIR,
    path.join(root, "po"),
    path.resolve(root, "..", "locale"),
    "/usr/local/share/locale",
    "/usr/share/locale",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === "en" || candidate.startsWith("en_")) return (message) => message;
    for (const dir of dirs) {
      const mo = path.join(dir, candidate, "LC_MESSAGES", "tmdspec.mo");
      const po = path.join(dir, `${candidate}.po`);
      try {
        let catalog;
        if (existsSync(mo)) catalog = parseMo(readFileSync(mo));
        else if (existsSync(po)) catalog = parsePo(readFileSync(po, "utf8"));
        if (catalog) return (message) => catalog.get(message) || message;
      } catch {
        // Continue with the next available catalog.
      }
    }
  }
  return (message) => message;
}
