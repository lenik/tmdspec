if exists('g:loaded_tmd')
  finish
endif
let g:loaded_tmd = 1

highlight default TmdDiagnosticError cterm=underline gui=undercurl guisp=Red
highlight default TmdDiagnosticWarning cterm=underline gui=undercurl guisp=Yellow
execute 'sign define TmdError text=E> texthl=ErrorMsg'
execute 'sign define TmdWarning text=W> texthl=WarningMsg'
