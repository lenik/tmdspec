<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Downloads

## Releases and source code

- [Latest release](https://github.com/lenik/tmdspec/releases/latest): download the most recent published version.
- [All releases](https://github.com/lenik/tmdspec/releases): browse previous versions and their attached files.
- [GitHub project](https://github.com/lenik/tmdspec): browse the source code, issues, and development history.
- [Download source as ZIP](https://github.com/lenik/tmdspec/archive/refs/heads/master.zip).

## npm packages

| Package | Install |
| --- | --- |
| [tmdspec](https://www.npmjs.com/package/tmdspec) | `npm install tmdspec` |
| [tmd-webview](https://www.npmjs.com/package/tmd-webview) | `npm install tmd-webview` |
| [tmd-playground](https://www.npmjs.com/package/tmd-playground) | `npm install tmd-playground` |

The local playground requires the native `mdq` and `tmdq` executables. You can also [open the online playground](web:playground/) without installing anything.

## Build from source

```sh
git clone https://github.com/lenik/tmdspec.git
cd tmdspec
cargo install --path crates/mdq
cargo install --path crates/tmdq
```

See the [tmdquery desktop application](../../desktop/README.md) for desktop build instructions.

## Editors

- [Visual Studio Code](../../editors/vscode/README.md)
- [Eclipse](../../editors/eclipse/README.md)
- [IntelliJ IDEA](../../editors/intellij/README.md)
- [Vim and Neovim](../../editors/vim/README.md)
- [Kate](../../editors/kate/README.md)

## System packages

The repository includes [Debian packaging](../../debian/control) and [packaging recipes](../../packaging/README.md) for RPM, Windows, macOS, Arch Linux, and FreeBSD.
