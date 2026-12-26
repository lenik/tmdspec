import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadTranslator } from "../bin/i18n.mjs";

test("CLI help uses the requested translation", () => {
  const locales = readFileSync(new URL("../po/LINGUAS", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  assert.ok(locales.length > 0);
  for (const locale of locales) {
    const translate = loadTranslator({ LANGUAGE: locale });
    assert.notEqual(translate("Usage:"), "Usage:", `${locale} should translate the help heading`);
  }
  const cli = fileURLToPath(new URL("../bin/tmdspec.mjs", import.meta.url));
  const help = execFileSync(process.execPath, [cli, "--help"], {
    encoding: "utf8",
    env: { ...process.env, LANGUAGE: "zh_CN", TMDSPEC_LOCALEDIR: "" },
  });
  assert.match(help, /^用法/);
  assert.equal(loadTranslator({ LANG: "C" })("Usage:"), "Usage:");
});
