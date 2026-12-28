<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Downloads

## Releases and source code

- [Latest release](https://github.com/lenik/tmdspec/releases/latest): download the most recent published version.
- [All releases](https://github.com/lenik/tmdspec/releases): browse previous versions and their attached files.
- [GitHub project](https://github.com/lenik/tmdspec): browse the source code, issues, and development history.
- [Download source as ZIP](https://github.com/lenik/tmdspec/archive/refs/heads/master.zip).

## npm packages

Each release includes installable npm tarballs. Replace `VERSION` with the release version.

| Package | Install |
| --- | --- |
| [tmdspec](../../README.md) | `npm install https://github.com/lenik/tmdspec/releases/download/vVERSION/tmdspec-VERSION.tgz` |
| [tmd-webview](../../packages/tmd-webview/README.md) | `npm install https://github.com/lenik/tmdspec/releases/download/vVERSION/tmd-webview-VERSION.tgz` |

The tmd-webview tarball includes the tmdspec library. The [tmd-playground](../../playground/README.md) package runs from a source checkout or from the tmdspec system package.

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

The repository includes [Debian packaging](../../debian/control) for the `tmdspec` and `tmd-webview` packages and [packaging recipes](../../packaging/README.md) for RPM, Windows, macOS, Arch Linux, and FreeBSD.
