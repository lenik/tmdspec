#!/usr/bin/env sh
set -eu

src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
target=both
uninstall=0

usage() {
  echo "Usage: $0 [--vim | --nvim | --both] [--uninstall]"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --vim) target=vim ;;
    --nvim) target=nvim ;;
    --both) target=both ;;
    --uninstall) uninstall=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

install_one() {
  dest="$1/pack/tmdspec/start/tmd"
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ -L "$dest" ] && [ "$(readlink "$dest")" = "$src" ]; then
      rm "$dest"
    elif [ -f "$dest/.tmd-installed" ]; then
      rm -rf "$dest"
    else
      echo "Refusing to replace existing path: $dest" >&2
      exit 1
    fi
  fi
  if [ "$uninstall" -eq 0 ]; then
    mkdir -p "$dest"
    for item in ftdetect syntax ftplugin autoload plugin lua snippets UltiSnips; do
      cp -R "$src/$item" "$dest/"
    done
    touch "$dest/.tmd-installed"
    echo "Installed TMD support in $dest"
  else
    echo "Removed TMD support from $dest"
  fi
}

if [ "$target" = vim ] || [ "$target" = both ]; then
  install_one "${VIM_USER_DIR:-$HOME/.vim}"
fi
if [ "$target" = nvim ] || [ "$target" = both ]; then
  install_one "${XDG_DATA_HOME:-$HOME/.local/share}/nvim/site"
fi
