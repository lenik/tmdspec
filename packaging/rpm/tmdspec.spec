# Version is injected by packaging/rpm/Makefile via `zfr version`.
# RPM Version cannot contain '-'; use `zfr version -r` (hyphens → '_').
# srcversion is the unsanitized Meson/git version and names the tarball.
%{!?version:%global version 0.0.0}
%{!?srcversion:%global srcversion %{version}}

Name:           tmdspec
Version:        %{version}
Release:        1%{?dist}
Summary:        parser, linter, and tools for TMD documents

License:        AGPL-3.0-or-later
URL:            https://github.com/lenik/tmdspec
Packager:       Lenik <tmdspec@bodz.net>
Source0:        %{name}-%{srcversion}.tar.xz

BuildArch:      noarch
BuildRequires:  meson
BuildRequires:  ninja-build
BuildRequires:  nodejs
BuildRequires:  npm
BuildRequires:  python3
BuildRequires:  gettext
BuildRequires:  asciidoctor
BuildRequires:  pandoc
BuildRequires:  texinfo

Requires:       nodejs
Requires:       python3

%description
TypeScript parser, AST, linter, and command-line tools for TMD (Todo Markdown) documents.

%prep
%setup -q -n %{name}-%{srcversion}

%build
meson setup build \
    --prefix=%{_prefix} \
    --bindir=%{_bindir} \
    --datadir=%{_datadir} \
    --mandir=%{_mandir} \
    --sysconfdir=%{_sysconfdir} \
    --localstatedir=%{_localstatedir} \
    --buildtype=plain
meson compile -C build

%install
meson install -C build --destdir=%{buildroot}

%files
%{_bindir}/tmdspec
%{_bindir}/tmdlint
%{_datadir}/tmdspec/
%{_infodir}/tmdspec.info*
%{_datadir}/bash-completion/completions/tmdspec
%{_mandir}/man1/tmdspec.1*
%{_mandir}/*/man1/tmdspec.1*
%{_datadir}/doc/%{name}/
%{_datadir}/locale/*/LC_MESSAGES/tmdspec.mo

%changelog
* Thu Aug 20 2026 Lenik <tmdspec@bodz.net>
- Align spec with debian/control (Meson, AGPL-3.0-or-later).
- Version comes from `zfr version`, the same method meson.build uses.
