if exists('b:did_ftplugin')
  finish
endif
let b:did_ftplugin = 1

setlocal comments=fb:*,fb:-,fb:+,n:> commentstring=<!--\ %s\ -->
setlocal formatoptions-=t formatoptions+=cq formatoptions-=r formatoptions-=o
setlocal expandtab shiftwidth=2 softtabstop=2 tabstop=2
setlocal omnifunc=tmd#complete
setlocal iskeyword+=-
setlocal suffixesadd=.tmd

if get(g:, 'tmd_folding', 1)
  setlocal foldmethod=expr
  setlocal foldexpr=tmd#fold(v:lnum)
  setlocal foldtext=tmd#foldtext()
  setlocal foldlevel=20
  setlocal foldenable
endif

command! -buffer TmdLint call tmd#lint(1)
command! -buffer TmdFix call tmd#fix()
command! -buffer TmdClear call tmd#clearDiagnostics()
command! -buffer TmdToggle call tmd#toggle()
command! -buffer -nargs=1 -complete=customlist,tmd#templateNames TmdTemplate call tmd#template(<q-args>)

if !exists('g:no_plugin_maps') && !exists('g:no_tmd_maps')
  nnoremap <buffer> <Plug>(tmd-toggle) :<C-u>TmdToggle<CR>
  nnoremap <buffer> <Plug>(tmd-lint) :<C-u>TmdLint<CR>
  if !hasmapto('<Plug>(tmd-toggle)', 'n') && maparg('<LocalLeader>x', 'n') ==# ''
    nmap <buffer> <LocalLeader>x <Plug>(tmd-toggle)
  endif
  if !hasmapto('<Plug>(tmd-lint)', 'n') && maparg('<LocalLeader>l', 'n') ==# ''
    nmap <buffer> <LocalLeader>l <Plug>(tmd-lint)
  endif
endif

augroup tmdBuffer
  autocmd! * <buffer>
  autocmd BufWritePost <buffer> call tmd#autoLint()
  autocmd TextChanged,InsertLeave <buffer> if get(g:, 'tmd_lint_on_change', 1) | call tmd#autoLint() | endif
  autocmd CursorHold <buffer> if !has('nvim') | call tmd#showLine() | endif
  autocmd BufWipeout <buffer> call tmd#clearBuffer(str2nr(expand('<abuf>')))
augroup END

call timer_start(0, {-> s:initial(bufnr('%'))})

function! s:initial(buf) abort
  if bufnr('%') == a:buf && &filetype ==# 'tmd'
    call tmd#autoLint()
  endif
endfunction

let b:undo_ftplugin = 'setlocal comments< commentstring< formatoptions< expandtab< shiftwidth< softtabstop< tabstop< omnifunc< iskeyword< suffixesadd< foldmethod< foldexpr< foldtext< foldlevel< foldenable<'
      \ . '|delcommand TmdLint|delcommand TmdFix|delcommand TmdClear|delcommand TmdToggle|delcommand TmdTemplate'
      \ . '|silent! autocmd! tmdBuffer * <buffer>|call tmd#clearBuffer(bufnr("%"))'
