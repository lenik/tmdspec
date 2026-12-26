export function checkChineseCatalog(catalog: string): void {
  if (!/^"Language: zh_CN\\n"$/m.test(catalog)) {
    throw new Error("Expected a zh_CN translation catalog");
  }

  const usage = /^msgid "Usage:"\r?\nmsgstr "([^"\r\n]+)"$/m.exec(catalog);
  if (!usage || usage[1] === "Usage:") {
    throw new Error("The zh_CN catalog must translate the usage message");
  }
}
