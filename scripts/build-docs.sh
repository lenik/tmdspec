#!/usr/bin/env bash
# Build man(1) and info pages from AsciiDoc via Asciidoctor.
# Usage: build-docs.sh <tmdspec.adoc> <outdir> <version> <year> <author> <email>
set -euo pipefail

adoc=$1
outdir=$2
version=$3
year=$4
author=$5
email=$6

mkdir -p "$outdir"
# Work inside the output directory with relative names so that MSYS and
# native Windows tools agree on the paths.
adoc=$(cd "$(dirname "$adoc")" && pwd)/$(basename "$adoc")
cd "$outdir"

attrs=(
  -a "project-version=${version}"
  -a "project-year=${year}"
  -a "project-author=${author}"
  -a "project-email=${email}"
)

run_asciidoctor() {
  # MSYS Ruby reads the input from standard input to avoid drive-letter paths.
  if command -v cygpath >/dev/null 2>&1; then
    asciidoctor "$@" - <"$adoc"
  else
    asciidoctor "$@" "$adoc"
  fi
}

run_asciidoctor -b manpage "${attrs[@]}" -o "tmdspec.1"

# Info: render as article HTML, convert to Texinfo, compile with makeinfo.
html="tmdspec.doc.html"
texi="tmdspec.texi"
run_asciidoctor -b html5 -a doctype=article -a 'doctitle=tmdspec' "${attrs[@]}" \
  -o "$html"

{
  printf '%s\n' '\input texinfo'
  printf '%s\n' '@setfilename tmdspec.info'
  printf '%s\n' '@settitle tmdspec'
  printf '%s\n' '@documentencoding UTF-8'
  printf '\n'
  printf '%s\n' '@dircategory Development' '@direntry' '* tmdspec: (tmdspec). Parser and linter for TMD documents.' '@end direntry'
  printf '\n'
  pandoc -f html -t texinfo --top-level-division=chapter <"$html"
  printf '\n%s\n' '@bye'
} >"$texi"

makeinfo --no-split --force -o "tmdspec.info" "$texi"
rm -f "$html" "$texi"
