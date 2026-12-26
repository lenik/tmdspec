" TMD document analysis, folding, completion, and linting.
let s:task = '^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[[ x\-/]\]\%([ \t]\|$\)'
let s:list = '^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+'

function! tmd#isTask(line) abort
  return a:line =~# s:task
endfunction

function! s:strip(line) abort
  return substitute(a:line, '^[ \t]*\%(>[ \t]*\)*', '', '')
endfunction

function! s:quotes(line) abort
  let prefix = matchstr(a:line, '^[ \t]*\%(>[ \t]*\)*')
  return count(split(prefix, '\zs'), '>')
endfunction

function! s:heading(line) abort
  let m = matchlist(s:strip(a:line), '^\(##\{,5}\)\([ \t]\+\|$\)')
  return empty(m) ? 0 : len(m[1])
endfunction

function! s:indent(text) abort
  let n = 0
  for c in split(matchstr(a:text, '^[ \t]*'), '\zs')
    let n += c ==# "\t" ? 2 : 1
  endfor
  return n
endfunction

function! s:mask(line) abort
  return substitute(a:line, '`\+\([^`]*\)`\+', '\=repeat(" ", len(submatch(0)))', 'g')
endfunction

function! tmd#analyze() abort
  let tick = b:changedtick
  if exists('b:tmd_analysis') && b:tmd_analysis.tick == tick
    return b:tmd_analysis
  endif
  let lines = getline(1, '$')
  let n = len(lines)
  let kinds = repeat(['text'], n)
  let blocks = []
  let i = 0
  if n > 0 && lines[0] =~# '^\%(\ufeff\)\=---[ \t]*$'
    let j = 1
    while j < n && lines[j] !~# '^\%(---\|\.\.\.\)[ \t]*$'
      let j += 1
    endwhile
    if j < n
      call add(blocks, {'kind': 'frontmatter', 'start': 0, 'end': j})
      call map(kinds, 'v:key <= j ? "frontmatter" : v:val')
      let i = j + 1
    endif
  endif
  while i < n
    let line = lines[i]
    let rest = s:strip(line)
    let kind = ''
    let end = i
    let fence = matchstr(rest, '^`\{3,}')
    if empty(fence)
      let fence = matchstr(rest, '^\~\{3,}')
    endif
    if !empty(fence)
      let kind = 'code'
      let end = i + 1
      while end < n
          let close = s:strip(lines[end])
        let close = substitute(close, '[ \t]*$', '', '')
        if len(close) >= len(fence) && close ==# repeat(fence[0], len(close))
          break
        endif
        let end += 1
      endwhile
      let end = min([end, n - 1])
    elseif rest[:1] ==# '$$'
      if stridx(rest, '$$', 2) >= 0
        let kind = 'math'
        let end = i
      else
        let j = i + 1
        while j < n && stridx(lines[j], '$$') < 0
          let j += 1
        endwhile
        if j < n
          let kind = 'math'
          let end = j
        endif
      endif
    endif
    if empty(kind)
      let masked = s:mask(line)
      let pos = 0
      while 1
        let start = stridx(masked, '<!--', pos)
        if start < 0
          break
        endif
        let close = stridx(line, '-->', start + 4)
        if close >= 0
          let pos = close + 3
          continue
        endif
        let kind = 'comment'
        let end = i + 1
        while end < n && stridx(lines[end], '-->') < 0
          let end += 1
        endwhile
        let end = min([end, n - 1])
        break
      endwhile
    endif
    if !empty(kind)
      call add(blocks, {'kind': kind, 'start': i, 'end': end})
      for j in range(kind ==# 'comment' ? i + 1 : i, end)
        if j >= 0 && j < n && !(kind ==# 'comment' && j == i)
          let kinds[j] = kind
        endif
      endfor
      let i = end
    endif
    let i += 1
  endwhile
  let b:tmd_analysis = {'tick': tick, 'lines': lines, 'kinds': kinds, 'blocks': blocks}
  return b:tmd_analysis
endfunction

function! s:addFold(folds, lines, start, end) abort
  let end = a:end
  while end > a:start && (a:lines[end] =~# '^\s*$' || a:lines[end] =~# '^[ \t]*\%(>[ \t]*\)\+$')
    let end -= 1
  endwhile
  if end > a:start
    call add(a:folds, [a:start, end])
  endif
endfunction

function! tmd#folds() abort
  let a = tmd#analyze()
  if has_key(a, 'levels')
    return a.levels
  endif
  let lines = a.lines
  let kinds = a.kinds
  let n = len(lines)
  let folds = []
  let starts = {}
  for b in a.blocks
    let starts[b.start] = 1
    if b.end > b.start
      call add(folds, [b.start, b.end])
    endif
  endfor

  let headings = []
  for i in range(n)
    if kinds[i] !=# 'text'
      continue
    endif
    let h = s:heading(lines[i])
    let at = i
    if h == 0 && i > 0 && kinds[i - 1] ==# 'text' && lines[i - 1] !~# '^\s*$'
          \ && lines[i - 1] !~# s:list && s:heading(lines[i - 1]) == 0
          \ && (i < 2 || lines[i - 2] =~# '^\s*$' || s:heading(lines[i - 2]) > 0)
      if lines[i] =~# '^ \{,3}=\+[ \t]*$'
        let h = 1
        let at = i - 1
      elseif lines[i] =~# '^ \{,3}-\+[ \t]*$'
        let h = 2
        let at = i - 1
      endif
    endif
    if h > 0
      while !empty(headings) && headings[-1][1] >= h
        let prev = remove(headings, -1)
        call s:addFold(folds, lines, prev[0], at - 1)
      endwhile
      call add(headings, [at, h])
    endif
  endfor
  for h in headings
    call s:addFold(folds, lines, h[0], n - 1)
  endfor

  let stack = []
  for i in range(n)
    let line = lines[i]
    let rest = s:strip(line)
    if rest =~# '^\s*$' || kinds[i] ==# 'frontmatter'
      continue
    endif
    if kinds[i] !=# 'text' && !has_key(starts, string(i))
      continue
    endif
    let q = s:quotes(line)
    let ind = s:indent(line) + (q ? s:indent(rest) : 0)
    let h = s:heading(line)
    while !empty(stack)
      let top = stack[-1]
      if h || q != top.q || ind <= top.ind
        call remove(stack, -1)
        call s:addFold(folds, lines, top.start, i - 1)
      else
        break
      endif
    endwhile
    if kinds[i] ==# 'text' && line =~# s:list && line !~# '^[ \t]*\%(\%(\*[ \t]*\)\{3,}\|\%(-[ \t]*\)\{3,}\)$'
      call add(stack, {'start': i, 'q': q, 'ind': ind})
    endif
  endfor
  for top in stack
    call s:addFold(folds, lines, top.start, n - 1)
  endfor

  call sort(folds, {x, y -> x[0] == y[0] ? y[1] - x[1] : x[0] - y[0]})
  let delta = repeat([0], n + 1)
  let active = []
  let lastStart = -1
  let foldStarts = {}
  for f in folds
    while !empty(active) && active[-1] < f[0]
      call remove(active, -1)
    endwhile
    if f[0] == lastStart || (!empty(active) && f[1] > active[-1])
      continue
    endif
    let lastStart = f[0]
    let foldStarts[f[0]] = 1
    call add(active, f[1])
    let delta[f[0]] += 1
    let delta[f[1] + 1] -= 1
  endfor
  let levels = []
  let level = 0
  for i in range(n)
    let level += delta[i]
    call add(levels, min([level, 20]))
  endfor
  let a.levels = levels
  let a.foldStarts = foldStarts
  return levels
endfunction

function! tmd#fold(lnum) abort
  let levels = tmd#folds()
  if a:lnum < 1 || a:lnum > len(levels)
    return 0
  endif
  let level = levels[a:lnum - 1]
  if level > 0 && has_key(b:tmd_analysis.foldStarts, string(a:lnum - 1))
    return '>' . level
  endif
  return level
endfunction

function! tmd#foldtext() abort
  return getline(v:foldstart) . ' … ' . (v:foldend - v:foldstart + 1) . ' lines'
endfunction

let s:fields = {"priority": "Priority from 1 (highest) to 5 (lowest)", "tags": "Comma-separated tags", "assignee": "Comma-separated assignees", "fullname": "Display name of the preceding assignee", "email": "Email address of the preceding assignee", "est": "Estimated effort, for example 1h30m", "spent": "Recorded effort, for example 45m", "created": "Creation date and time", "started": "Start of the planned time range", "scheduled": "Planned work date and time", "due": "Deadline", "completion": "Completion date and time", "cancelled": "Cancellation date and time", "repeat": "Recurrence, for example every weekdays 09:00", "enc": "Encrypted task text"}
let s:directives = {"mode": ["preview", "split", "source", "kanban"], "sidebar": ["tree", "folder", "places", "outline", "none"], "sidebar_compact": ["true", "false"], "outline_numbering": ["true", "false"], "order": ["default", "due", "due-desc", "start", "start-desc", "priority", "priority-desc", "alpha", "alpha-desc", "state", "state-desc"], "group": ["none", "due", "due-desc", "priority", "priority-desc", "tag", "tag-desc", "state", "state-desc"], "group_header": ["true", "false"], "numbering": ["none", "source", "sequence"], "restart": ["true", "false"], "reversed": ["true", "false"], "prefixed": ["true", "false"], "look": ["box", "round", "diamond", "plain", "badge", "square", "pill", "check", "ring", "flag"], "css": ["style.css"]}
let s:css = ["color", "background", "background-color", "opacity", "font-weight", "font-style", "text-decoration", "border", "border-color", "border-radius", "width", "height", "max-width", "max-height", "float", "clear", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "shape-outside", "shape-margin", "shape-image-threshold", "style", "priority"]

function! s:protected(a, lnum, before) abort
  let kind = a:a.kinds[a:lnum - 1]
  if kind ==# 'code' || kind ==# 'math' || kind ==# 'frontmatter'
    return 1
  endif
  if kind ==# 'comment' && stridx(a:before, '-->') < 0
    return 1
  endif
  let open = strridx(a:before, '<!--')
  if open >= 0 && stridx(a:before, '-->', open) < 0
    return a:before[open :] !~# '^<!--[ \t]*tmd:'
  endif
  let active = ''
  for tick in split(a:before, '[^`]\+')
    if tick =~# '^`\+$'
      if empty(active)
        let active = tick
      elseif active ==# tick
        let active = ''
      endif
    endif
  endfor
  return !empty(active)
endfunction

function! s:completionContext() abort
  let lnum = line('.')
  let before = strpart(getline('.'), 0, col('.') - 1)
  let ctx = {'start': len(before), 'type': 'none', 'key': ''}
  let a = tmd#analyze()
  let fence = matchlist(before, '^[ \t]*\%(>[ \t]*\)*\%(`\{3,}\|\~\~\~\~*\)\([A-Za-z]*\)$')
  if !empty(fence)
    for block in a.blocks
      if block.kind ==# 'code' && block.start == lnum - 1
        return {'start': len(before) - len(fence[1]), 'type': 'language', 'key': ''}
      endif
    endfor
  endif
  if s:protected(a, lnum, before)
    return ctx
  endif

  if before =~# '<!--[ \t]*tmd:\%(\%(--\)\@!.\)*$'
    let m = matchlist(before, '\([A-Za-z_][A-Za-z0-9_]*\)\%(\.[1-9]\)\==\(["'']\=\)\([^ \t;,''"]*\)$')
    if !empty(m)
      let ctx.type = 'directiveValue'
      let ctx.key = m[1]
      let ctx.start = len(before) - len(m[3])
    else
      let ctx.type = 'directive'
      let ctx.start = len(before) - len(matchstr(before, '[A-Za-z0-9_.]*$'))
    endif
    return ctx
  endif

  let m = matchlist(before, '^[ \t]*\%(>[ \t]*\)*\%(`\{3,}\|\~\~\~\~*\)\([A-Za-z]*\)$')
  if !empty(m)
    return {'start': len(before) - len(m[1]), 'type': 'language', 'key': ''}
  endif

  let m = matchlist(before, '\[\[\([^][]*\)$')
  if !empty(m)
    return {'start': len(before) - len(m[1]), 'type': 'wiki', 'key': m[1]}
  endif

  let m = matchlist(before, '^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\(\[[^]]\=\)$')
  if !empty(m)
    return {'start': len(before) - len(m[1]) + 1, 'type': 'state', 'key': ''}
  endif

  if tmd#isTask(before) || tmd#isTask(getline('.'))
    let m = matchlist(before, '\[[ \t]*\([A-Za-z_][A-Za-z0-9_-]*\)[ \t]*::\([^][]*\)$')
    if !empty(m)
      let partial = substitute(m[2], '^[ \t]*', '', '')
      if m[1] ==# 'tags' || m[1] ==# 'assignee'
        let partial = matchstr(m[2], '[^, \t]*$')
      endif
      return {'start': len(before) - len(partial), 'type': 'value', 'key': m[1]}
    endif
    let m = matchlist(before, '\%(^\|[ \t}\]]\)\[[ \t]*\([A-Za-z0-9_-]*\)$')
    if !empty(m)
      return {'start': len(before) - len(m[1]), 'type': 'field', 'key': ''}
    endif
  endif

  let m = matchlist(before, '{\([^{}]*\)$')
  if !empty(m)
    let word = matchstr(m[1], '[^ \t{}]*$')
    return {'start': len(before) - len(word), 'type': 'attribute', 'key': before =~# '!\[[^]]*\]([^)]*){' ? 'image' : ''}
  endif

  let m = matchlist(before, '\%(^\|[^A-Za-z0-9_./#-]\)#\([A-Za-z0-9_.-]*\)$')
  if !empty(m)
    return {'start': len(before) - len(m[1]), 'type': 'tag', 'key': ''}
  endif
  let m = matchlist(before, '\%(^\|[^A-Za-z0-9_./@-]\)@\([A-Za-z0-9_.-]*\)$')
  if !empty(m)
    return {'start': len(before) - len(m[1]), 'type': 'assignee', 'key': ''}
  endif
  let word = matchstr(before, '[A-Za-z0-9_-]*$')
  return {'start': len(before) - len(word), 'type': 'general', 'key': ''}
endfunction

function! s:item(list, word, ...) abort
  let info = a:0 ? a:1 : ''
  let kind = a:0 > 1 ? a:2 : 'v'
  if !has_key(s:seen, a:word)
    let s:seen[a:word] = 1
    call add(a:list, {'word': a:word, 'menu': info, 'kind': kind})
  endif
endfunction

function! tmd#complete(findstart, base) abort
  if a:findstart
    let b:tmd_completion = s:completionContext()
    return b:tmd_completion.start
  endif
  let ctx = get(b:, 'tmd_completion', s:completionContext())
  let items = []
  let s:seen = {}
  let a = tmd#analyze()
  let tags = []
  let users = []
  let anchors = []
  for i in range(len(a.lines))
    if a.kinds[i] !=# 'text'
      continue
    endif
    let l = s:mask(a.lines[i])
    let l = substitute(l, '{[^{}]*}', '', 'g')
    if s:heading(l)
      let title = substitute(s:strip(l), '^#\+[ \t]*', '', '')
      let title = substitute(title, '[ \t]\+{\([^{}]*\)}$', '', '')
      let anchor = tolower(title)
      let anchor = substitute(anchor, '[^0-9A-Za-z_ \t\u0080-\uffff-]', '', 'g')
      let anchor = substitute(trim(anchor), '\s\+', '-', 'g')
      call add(anchors, '#' . anchor)
    endif
    let pos = 0
    while 1
      let m = matchlist(l, '\%(^\|[^A-Za-z0-9_./#@-]\)\([#@]\)\([A-Za-z0-9_][A-Za-z0-9_.-]*\)', pos)
      if empty(m)
        break
      endif
      if m[1] ==# '#'
        call add(tags, m[2])
      else
        call add(users, m[2])
      endif
      let found = match(l, m[1] . '\V' . escape(m[2], '\'), pos)
      let pos = found < 0 ? len(l) : found + 1 + len(m[2])
      if pos >= len(l)
        break
      endif
    endwhile
    if tmd#isTask(l)
      let pos = 0
      while 1
        let m = matchlist(l, '\[[ \t]*\%(tags\|assignee\)[ \t]*::[^][]*\]', pos)
        if empty(m)
          break
        endif
        let field = m[0]
        for value in split(substitute(field, '^\[[ \t]*[a-z]\+[ \t]*::\|\]$', '', 'g'), '[, \t]\+')
          if field =~# '^\[[ \t]*tags'
            call add(tags, substitute(value, '^#', '', ''))
          else
            call add(users, substitute(value, '^@', '', ''))
          endif
        endfor
        let pos = match(l, '\V' . escape(field, '\'), pos) + len(field)
        if pos >= len(l) || pos <= 0
          break
        endif
      endwhile
    endif
  endfor

  if ctx.type ==# 'directive'
    for key in sort(keys(s:directives))
      call s:item(items, key . '=', 'TMD directive', 'f')
    endfor
  elseif ctx.type ==# 'directiveValue'
    for value in get(s:directives, ctx.key, [])
      call s:item(items, value, ctx.key)
    endfor
  elseif ctx.type ==# 'language'
    for value in ['mermaid', 'sequence', 'flowchart', 'chart', 'text', 'markdown', 'javascript', 'python', 'bash', 'json']
      call s:item(items, value, 'Code fence')
    endfor
  elseif ctx.type ==# 'state'
    let after = strpart(getline('.'), col('.') - 1)
    for value in [[' ', 'Open'], ['x', 'Done'], ['-', 'Closed'], ['/', 'Cancelled']]
      call s:item(items, value[0] . (after =~# '^\]' ? '' : ']'), value[1])
    endfor
  elseif ctx.type ==# 'field'
    let after = strpart(getline('.'), col('.') - 1)
    for key in sort(keys(s:fields))
      if after =~# '^[ \t]*::'
        call s:item(items, key, s:fields[key], 'f')
      elseif after =~# '^\]'
        call s:item(items, key . ':: ', s:fields[key], 'f')
      else
        call s:item(items, key . '::  ]', s:fields[key], 'f')
      endif
    endfor
  elseif ctx.type ==# 'value'
    let key = ctx.key
    let vals = []
    if key ==# 'priority'
      let vals = ['1', '2', '3', '4', '5']
    elseif key ==# 'tags'
      let vals = tags
    elseif key ==# 'assignee'
      let vals = users
    elseif index(['created', 'started', 'scheduled', 'due', 'completion', 'cancelled'], key) >= 0
      let vals = [strftime('%Y-%m-%d')]
    elseif key ==# 'est' || key ==# 'spent'
      let vals = ['15m', '30m', '1h', '1h30m', '2h', '1d']
    elseif key ==# 'repeat'
      let vals = ['every day', 'every weekdays', 'every weekends', 'every week', 'every month']
    endif
    for value in vals
      call s:item(items, value, get(s:fields, key, key))
    endfor
  elseif ctx.type ==# 'attribute'
    if ctx.key ==# 'image'
      call s:item(items, 'width=640', 'Image width', 'f')
      call s:item(items, 'height=360', 'Image height', 'f')
    endif
    for value in ['.private', '.highlight', '.important', '.rounded', '.shadow', '.border', '.left', '.center', '.right', '.icon', '.no-icon']
      call s:item(items, value, 'CSS class')
    endfor
    for value in s:css
      call s:item(items, value . '=', 'Presentation attribute', 'f')
    endfor
  elseif ctx.type ==# 'tag'
    for value in tags
      call s:item(items, value, 'Tag')
    endfor
  elseif ctx.type ==# 'assignee'
    for value in users
      call s:item(items, value, 'Assignee')
    endfor
  elseif ctx.type ==# 'wiki'
    if ctx.key !~# '|'
      for value in anchors
        if ctx.key !~# '^#' || value =~# '^#'
          call s:item(items, value, 'Heading')
        endif
      endfor
      if ctx.key !~# '#'
        let dir = expand('%:p:h')
        for file in glob(dir . '/*', 0, 1) + glob(dir . '/*/*', 0, 1)
          if isdirectory(file) || file ==# expand('%:p')
            continue
          endif
          if file =~? '\.\(tmd\|md\|markdown\|html\|txt\)$'
            let rel = strpart(file, len(dir) + 1)
            call s:item(items, substitute(rel, '\.tmd$', '', ''), 'Document', 'r')
          endif
        endfor
      endif
    endif
  elseif ctx.type ==# 'general'
    for name in sort(keys(s:templates))
      if len(s:templates[name]) == 1
        call s:item(items, s:templates[name][0], name, 's')
      endif
    endfor
  endif
  return filter(items, {_, item -> strpart(tolower(item.word), 0, len(a:base)) ==# tolower(a:base)})
endfunction

let s:templates = {
      \ 'task': ['- [ ] Task'],
      \ 'done': ['- [x] Completed task'],
      \ 'closed': ['- [-] Closed task'],
      \ 'cancelled': ['- [/] Cancelled task'],
      \ 'private': ['- [ ] Private task {.private}'],
      \ 'priority': ['[ priority:: 1 ]'],
      \ 'due': ['[ due:: 2026-12-31 ]'],
      \ 'directive': ['<!-- tmd: mode=preview; sidebar=outline; order=due -->'],
      \ 'wiki': ['[[file#fragment|label]]'],
      \ 'highlight': ['==highlighted text=='],
      \ 'image': ['![alt](img.png){width=640 height=360}'],
      \ 'comment': ['<!-- Comment -->'],
      \ 'code': ['```text', 'code', '```'],
      \ 'mermaid': ['```mermaid', 'flowchart LR', '  A[Draft] --> B[Publish]', '```'],
      \ 'sequence': ['```sequence', 'User -> Editor: Save document', '```'],
      \ 'flowchart': ['```flowchart', 'start=>start: Start', 'finish=>end: Finish', 'start->finish', '```'],
      \ 'chart': ['```chart', 'type: bar', '', '| State | Tasks |', '| --- | ---: |', '| Open | 4 |', '```'],
      \ 'math': ['$$', 'E = mc^2', '$$'],
      \ 'frontmatter': ['---', 'title: Title', '---', ''],
      \ }
let s:templates.due = ['[ due:: ' . strftime('%Y-%m-%d') . ' ]']

function! tmd#templateNames(...) abort
  return filter(sort(keys(s:templates)), {_, name -> stridx(name, a:0 ? a:1 : '') == 0})
endfunction

function! tmd#template(name) abort
  if !has_key(s:templates, a:name)
    echohl ErrorMsg
    echomsg 'TMD: unknown template ' . a:name . '. Available: ' . join(tmd#templateNames(), ', ')
    echohl None
    return
  endif
  let n = line('.')
  let current = getline(n)
  let indent = matchstr(current, '^[ \t]*')
  let content = map(copy(s:templates[a:name]), {_, l -> empty(l) ? '' : indent . l})
  if current =~# '^\s*$'
    call setline(n, content[0])
    if len(content) > 1
      call append(n, content[1:])
    endif
  else
    call append(n, content)
    let n += 1
  endif
  call cursor(n, len(indent) + 1)
endfunction

function! tmd#toggle() abort
  let n = line('.')
  let l = getline(n)
  let a = tmd#analyze()
  if a.kinds[n - 1] !=# 'text'
    return
  endif
  let m = matchlist(l, '^\([ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\)\[\(.\)\]\%([ \t]\|$\)')
  if !empty(m)
    call setline(n, m[1] . (m[2] ==# 'x' ? '[ ]' : '[x]') . strpart(l, len(m[1]) + 3))
  endif
endfunction

function! s:cli() abort
  if exists('g:tmd_cli') && !empty(g:tmd_cli)
    return expand(g:tmd_cli)
  endif
  if executable('tmdspec')
    return 'tmdspec'
  endif
  if executable('tmdlint')
    return 'tmdlint'
  endif
  return 'tmdspec'
endfunction

function! s:content() abort
  let text = join(getline(1, '$'), &fileformat ==# 'dos' ? "\r\n" : "\n")
  if &endofline || &fixeol
    let text .= &fileformat ==# 'dos' ? "\r\n" : "\n"
  endif
  return text
endfunction

function! s:utf16(text) abort
  let n = 0
  for c in split(a:text, '\zs')
    let n += char2nr(c) > 65535 ? 2 : 1
  endfor
  return n
endfunction

function! s:byteColumn(line, column) abort
  let target = max([0, a:column - 1])
  let units = 0
  let bytes = 0
  for c in split(a:line, '\zs')
    if units >= target
      break
    endif
    let units += char2nr(c) > 65535 ? 2 : 1
    let bytes += len(c)
  endfor
  return bytes + 1
endfunction

function! s:byteOffset(text, offset) abort
  if a:offset <= 0
    return 0
  endif
  let units = 0
  let bytes = 0
  " Process lines to avoid iterating over every ASCII character.
  let parts = split(a:text, "\n", 1)
  for idx in range(len(parts))
    let part = parts[idx] . (idx < len(parts) - 1 ? "\n" : '')
    let unitsInPart = part =~# '[^\x00-\x7F]' ? s:utf16(part) : len(part)
    if units + unitsInPart <= a:offset
      let units += unitsInPart
      let bytes += len(part)
      if units == a:offset
        return bytes
      endif
    else
      for c in split(part, '\zs')
        if units >= a:offset
          return bytes
        endif
        let units += char2nr(c) > 65535 ? 2 : 1
        let bytes += len(c)
      endfor
      return bytes
    endif
  endfor
  return bytes
endfunction

function! tmd#clearBuffer(buf) abort
  let buf = a:buf
  if !bufexists(buf)
    return
  endif
  if has('nvim')
    call luaeval('require("tmd").clear(_A)', buf)
  else
    call sign_unplace('tmd', {'buffer': buf})
    if exists('*prop_type_get') && !empty(prop_type_get('tmd_error'))
      call prop_remove({'type': 'tmd_error', 'all': v:true, 'bufnr': buf})
      call prop_remove({'type': 'tmd_warning', 'all': v:true, 'bufnr': buf})
    endif
  endif
  if bufloaded(buf)
    call setbufvar(buf, 'tmd_diagnostics', [])
  endif
endfunction

function! tmd#clearDiagnostics(...) abort
  let buf = a:0 ? a:1 : bufnr('%')
  call tmd#clearBuffer(buf)
  let info = getloclist(0, {'title': 0})
  if get(info, 'title', '') ==# 'TMD'
    call setloclist(0, [], 'r', {'title': 'TMD', 'items': []})
  endif
endfunction

function! s:show(buf, diagnostics, items) abort
  if has('nvim')
    call luaeval('require("tmd").show(_A)', [a:buf, a:diagnostics])
  else
    call sign_unplace('tmd', {'buffer': a:buf})
    if exists('*prop_type_add')
      for [type, group] in [['tmd_error', 'TmdDiagnosticError'], ['tmd_warning', 'TmdDiagnosticWarning']]
        if empty(prop_type_get(type))
          call prop_type_add(type, {'highlight': group})
        endif
        call prop_remove({'type': type, 'all': v:true, 'bufnr': a:buf})
      endfor
    endif
    let id = 1
    for d in a:diagnostics
      call sign_place(id, 'tmd', d.severity ==# 'warning' ? 'TmdWarning' : 'TmdError', a:buf,
            \ {'lnum': d.line})
      if exists('*prop_add') && d.length > 0
        call prop_add(d.line, d.col, {'length': d.length, 'type': d.severity ==# 'warning' ? 'tmd_warning' : 'tmd_error', 'bufnr': a:buf})
      endif
      let id += 1
    endfor
  endif
  call setloclist(0, [], 'r', {'title': 'TMD', 'items': a:items})
endfunction

function! tmd#lint(...) abort
  let manual = a:0 ? a:1 : 1
  let cli = s:cli()
  if !executable(cli)
    if manual
      echohl ErrorMsg
      echomsg 'TMD: executable not found: ' . cli
      echohl None
    endif
    return []
  endif
  let buf = bufnr('%')
  let b:tmd_suggestions = []
  let b:tmd_suggestions_tick = -1
  let text = s:content()
  let filename = expand('%:p')
  if empty(filename)
    let filename = 'untitled.tmd'
  endif
  let cmd = shellescape(cli) . ' lint --format json --stdin ' . shellescape(filename)
  let saved = {'shell': &shell}
  try
    let output = system(cmd . ' 2>/dev/null', text)
    let code = v:shell_error
  catch
    let output = ''
    let code = 2
  endtry
  if code != 0 && code != 1
    let detail = system(cmd . ' 2>&1', text)
    echohl ErrorMsg
    echomsg 'TMD lint failed (' . code . '): ' . trim(detail)
    echohl None
    return []
  endif
  try
    let data = json_decode(output)
    if type(data) != v:t_dict || !has_key(data, 'files')
      throw 'invalid response'
    endif
  catch
    echohl ErrorMsg
    echomsg 'TMD: invalid lint output: ' . v:exception
    echohl None
    return []
  endtry

  let diagnostics = []
  let items = []
  let suggestions = []
  for file in data.files
    for d in get(file, 'diagnostics', [])
      let lnum = max([1, min([line('$'), get(d, 'line', 1)])])
      let l = getline(lnum)
      let col = s:byteColumn(l, get(d, 'column', 1))
      let endline = max([1, min([line('$'), get(d, 'endLine', lnum)])])
      let endcol = s:byteColumn(getline(endline), get(d, 'endColumn', get(d, 'column', 1)))
      let severity = get(d, 'severity', 'error')
      let message = get(d, 'message', '')
      let diagnostic = {
            \ 'line': lnum, 'col': col, 'endLine': endline, 'endCol': endcol,
            \ 'severity': severity, 'message': message, 'code': get(d, 'code', ''),
            \ 'length': endline == lnum ? max([0, endcol - col]) : len(l) - col + 1}
      call add(diagnostics, diagnostic)
      call add(items, {'bufnr': buf, 'lnum': lnum, 'col': col, 'end_lnum': endline,
            \ 'end_col': endcol, 'type': severity ==# 'warning' ? 'W' : 'E',
            \ 'text': message . (empty(diagnostic.code) ? '' : ' [' . diagnostic.code . ']')})
      if has_key(d, 'suggestion') && type(d.suggestion) == v:t_dict
        call add(suggestions, d.suggestion)
      endif
    endfor
  endfor
  let b:tmd_diagnostics = diagnostics
  let b:tmd_suggestions = suggestions
  let b:tmd_suggestions_tick = b:changedtick
  call s:show(buf, diagnostics, items)
  if manual
    echomsg printf('TMD: %d error(s), %d warning(s)', get(data, 'errors', 0), get(data, 'warnings', 0))
    if !empty(items) && get(g:, 'tmd_open_loclist', 1)
      lopen
      wincmd p
    endif
  endif
  return diagnostics
endfunction

function! tmd#fix() abort
  call tmd#lint(0)
  if !exists('b:tmd_suggestions_tick') || b:tmd_suggestions_tick != b:changedtick
    return
  endif
  let suggestions = copy(get(b:, 'tmd_suggestions', []))
  if empty(suggestions)
    return
  endif
  call sort(suggestions, {x, y -> y.start - x.start})
  let text = s:content()
  let limit = len(text)
  let applied = 0
  for suggestion in suggestions
    let start = s:byteOffset(text, suggestion.start)
    let end = s:byteOffset(text, suggestion.end)
    if start < 0 || end < start || end > limit
      continue
    endif
    let text = strpart(text, 0, start) . suggestion.text . strpart(text, end)
    let limit = start
    let applied += 1
  endfor
  if applied
    let view = winsaveview()
    let normalized = &fileformat ==# 'dos' ? substitute(text, "\r\n", "\n", 'g') : text
    if normalized =~# "\n$"
      let normalized = strpart(normalized, 0, len(normalized) - 1)
    endif
    call setline(1, split(normalized, "\n", 1))
    call winrestview(view)
    call tmd#lint(0)
  endif
endfunction

function! tmd#autoLint() abort
  if &filetype ==# 'tmd' && get(g:, 'tmd_lint_auto', 1)
    call tmd#lint(0)
  endif
endfunction

function! tmd#showLine() abort
  if mode() !=# 'n' || !exists('b:tmd_diagnostics')
    return
  endif
  let messages = []
  for d in b:tmd_diagnostics
    if d.line == line('.')
      call add(messages, d.severity . ': ' . d.message)
    endif
  endfor
  if !empty(messages)
    echo join(messages, ' | ')
  endif
endfunction
