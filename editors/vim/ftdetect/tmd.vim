" Detect TMD files case-insensitively.
augroup tmdFileDetect
  autocmd!
  autocmd BufRead,BufNewFile * if expand('<amatch>') =~? '\.tmd$' | setfiletype tmd | endif
  autocmd BufRead,BufNewFile *.md,*.markdown,*.mdown,*.mkd if get(g:, 'tmd_markdown', 0) | setfiletype tmd | endif
augroup END
