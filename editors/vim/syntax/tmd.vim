" Vim syntax file
" Language: TMD (Todo Markdown)
if exists('b:current_syntax')
  finish
endif

syn case match
syn sync fromstart
syn match tmdEscape /\\[!-\/:-@[-`{-~]/ contained
syn region tmdInlineCode start=/\z(`\+\)/ end=/\z1/ oneline contained
syn region tmdImage start=/!\[[^]]*\](/ end=/)/ oneline contained nextgroup=tmdImageSize
syn region tmdImageSize matchgroup=tmdDelimiter start=/{/ end=/}/ oneline contained contains=tmdPrivate,tmdClass,tmdCSSId,tmdAttrName,tmdInvalidAttribute
syn match tmdWiki /\[\[[^][]\+\]\]/ contained
syn match tmdLink /\[[^][]\+\]\%(([^)]*)\|\[[^][]*\]\)/ contained
syn match tmdURL /<https\=:\/\/[^> ]\+>\|https\=:\/\/[^[:space:]<>()]*/ contained
syn match tmdTag /\%(^\|[A-Za-z0-9_./#-]\)\@<!#[A-Za-z_][A-Za-z0-9_.-]*/ contained
syn match tmdAssignee /\%([A-Za-z0-9_./@-]\)\@<!@[A-Za-z0-9][A-Za-z0-9_.-]*/ contained
syn match tmdHighlight /==\S\%([^=]\|=\ze[^=]\)\{-}==/ contained
syn match tmdBold /\*\*\S.\{-}\S\*\*\|\*\*\S\*\*/ contained
syn match tmdItalic /\%(^\|[ *]\)\@<=\*\S[^*]*\*/ contained
syn match tmdStrike /\~\~\S.\{-}\S\~\~/ contained
syn match tmdInlineMath /\\@<!\$[^[:space:]$]\%([^$]*[^[:space:]$]\)\=\$/ contained
syn match tmdHTML /<\/\=\%(u\|span\|br\|img\|audio\|video\)\%(\s[^>]*\)\=\/\=>/ contained
syn match tmdClass /\%(^{\|{\|[ \t]\)\@<=\.[A-Za-z_][A-Za-z0-9_-]*/ contained
syn match tmdPrivate /\%({\|[ \t]\)\@<=\.private\ze[ \t}]/ contained
syn match tmdCSSId /\%({\|[ \t]\)\@<=#[A-Za-z_][A-Za-z0-9_-]*/ contained
syn match tmdAttrName /\%({\|[ \t]\)\@<=[A-Za-z_][A-Za-z0-9_-]*\ze=/ contained nextgroup=tmdAttrValue
syn match tmdAttrValue /=\%("[^"]*"\|'[^']*'\|[^[:space:]{}]\+\)/ contained
syn match tmdInvalidAttribute /\%({\|[ \t]\)\@<=\%(\.hide\|private\|hide\|p\ze=\)\ze[ \t}=]/ contained
syn region tmdAttributes matchgroup=tmdDelimiter start=/\%(^\|[ \t}]\)\@<={\ze\%([^{}]*}\%([ \t]*{\%([^{}"']\|"[^"]*"\|'[^']*'\)*}\)*\%([ \t]*\[[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*::[^][]*\]\)*\%([ \t]\+\^[A-Za-z0-9_-]\+\)\=[ \t]*$\)\@=/ end=/}/ oneline contained contains=tmdClass,tmdPrivate,tmdCSSId,tmdAttrName,tmdInvalidAttribute
syn match tmdInvalidMeta /\%(\[[ \t]*\)\@<=[A-Za-z_][A-Za-z0-9_-]*\ze[ \t]*::/ contained
syn match tmdMetaKey /\%(\[[ \t]*\)\@<=\%(priority\|tags\|assignee\|fullname\|email\|est\|spent\|created\|started\|scheduled\|due\|completion\|cancelled\|repeat\|enc\)\ze[ \t]*::/ contained

syn match tmdDelimiter /::/ contained
syn match tmdDate /\d\{4}-\d\{2}-\d\{2}\%([ \t]\+\d\{1,2}:\d\{2}\)\=\|\d\{1,2}:\d\{2}/ contained
syn region tmdMetadata matchgroup=tmdDelimiter start=/\%(^\|[ \t}\]]\)\@<=\[\ze\%([ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*::[^][]*\]\%([ \t]*\[[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*::[^][]*\]\)*\%([ \t]\+\^[A-Za-z0-9_-]\+\)\=[ \t]*$\)\@=/ end=/]/ oneline contained contains=tmdMetaKey,tmdInvalidMeta,tmdDelimiter,tmdDate,tmdPriority,tmdInvalidPriority
syn match tmdPriority /\%(priority[ \t]*::[ \t]*\)\@<=[1-5]\ze[ \t]*\]/ contained
syn match tmdInvalidPriority /\%(priority[ \t]*::[ \t]*\)\@<=\%([1-5][ \t]*\]\)\@![^\][ \t][^\[\]]*/ contained
syn match tmdTaskId /[ \t]\zs\^[A-Za-z0-9_-]\+\ze[ \t]*$/ contained
syn match tmdListMarker /^[ \t]*\%(>[ \t]*\)*\zs\%([-*+]\|\d\+[.)]\)\ze[ \t]/
syn match tmdQuote /^[ \t]*\%(>[ \t]*\)\+/
syn match tmdRule /^[ \t]*\%(\%(\*[ \t]*\)\{3,}\|\%(-[ \t]*\)\{3,}\|\%(_[ \t]*\)\{3,}\)$/
syn match tmdTable /|/
syn match tmdSetext /^\%(=\+\|-\+\)[ \t]*$/
" Inline syntax outside tasks and headings
syn match tmdEscape /\\[!-\/:-@[-`{-~]/
syn region tmdInlineCode start=/\z(`\+\)/ end=/\z1/ oneline
syn region tmdImage start=/!\[[^]]*\](/ end=/)/ oneline nextgroup=tmdImageSize
syn region tmdImageSize matchgroup=tmdDelimiter start=/{/ end=/}/ oneline contains=tmdPrivate,tmdClass,tmdCSSId,tmdAttrName,tmdInvalidAttribute contained
syn match tmdWiki /\[\[[^][]\+\]\]/
syn match tmdLink /\[[^][]\+\]\%(([^)]*)\|\[[^][]*\]\)/
syn match tmdURL /<https\=:\/\/[^> ]\+>\|https\=:\/\/[^[:space:]<>()]*/
syn match tmdTag /\%(^\|[A-Za-z0-9_./#-]\)\@<!#[A-Za-z_][A-Za-z0-9_.-]*/
syn match tmdAssignee /\%([A-Za-z0-9_./@-]\)\@<!@[A-Za-z0-9][A-Za-z0-9_.-]*/
syn match tmdHighlight /==\S\%([^=]\|=\ze[^=]\)\{-}==/
syn match tmdBold /\*\*\S.\{-}\S\*\*\|\*\*\S\*\*/
syn match tmdItalic /\%(^\|[ *]\)\@<=\*\S[^*]*\*/
syn match tmdStrike /\~\~\S.\{-}\S\~\~/
syn match tmdInlineMath /\\@<!\$[^[:space:]$]\%([^$]*[^[:space:]$]\)\=\$/
syn match tmdHTML /<\/\=\%(u\|span\|br\|img\|audio\|video\)\%(\s[^>]*\)\=\/\=>/
syn region tmdAttributes matchgroup=tmdDelimiter start=/\%(^\|[ \t}]\)\@<={\ze\%([^{}]*}\%([ \t]*{\%([^{}"']\|"[^"]*"\|'[^']*'\)*}\)*\%([ \t]*\[[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*::[^][]*\]\)*\%([ \t]\+\^[A-Za-z0-9_-]\+\)\=[ \t]*$\)\@=/ end=/}/ oneline contains=tmdClass,tmdPrivate,tmdCSSId,tmdAttrName,tmdInvalidAttribute

syn match tmdTaskOpenMark /\[ \]/ contained
syn region tmdTaskOpen start=/^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[ \]\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective,tmdMetadata,tmdTaskId,tmdTaskOpenMark,tmdListMarker
syn match tmdTaskDoneMark /\[x\]/ contained
syn region tmdTaskDone start=/^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[x\]\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective,tmdMetadata,tmdTaskId,tmdTaskDoneMark,tmdListMarker
syn match tmdTaskClosedMark /\[-\]/ contained
syn region tmdTaskClosed start=/^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[-\]\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective,tmdMetadata,tmdTaskId,tmdTaskClosedMark,tmdListMarker
syn match tmdTaskCancelledMark "\[/\]" contained
syn region tmdTaskCancelled start="^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[/\]\%([ \t]\|$\)\@=" end="$" oneline keepend contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective,tmdMetadata,tmdTaskId,tmdTaskCancelledMark,tmdListMarker
syn match tmdInvalidTaskMark /\[[^]]\]/ contained
syn region tmdTaskInvalid start=/^[ \t]*\%(>[ \t]*\)*\%([-*+]\|\d\+[.)]\)[ \t]\+\[[^ x\-/]\]\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective,tmdMetadata,tmdTaskId,tmdInvalidTaskMark,tmdListMarker
syn cluster tmdInline contains=tmdEscape,tmdInlineCode,tmdImage,tmdImageSize,tmdWiki,tmdLink,tmdURL,tmdTag,tmdAssignee,tmdHighlight,tmdBold,tmdItalic,tmdStrike,tmdInlineMath,tmdHTML,tmdAttributes,tmdComment,tmdDirective
syn region tmdHeading1 start=/^[ \t]*\%(>[ \t]*\)*#\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline
syn region tmdHeading2 start=/^[ \t]*\%(>[ \t]*\)*##\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline
syn region tmdHeading3 start=/^[ \t]*\%(>[ \t]*\)*###\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline
syn region tmdHeading4 start=/^[ \t]*\%(>[ \t]*\)*####\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline
syn region tmdHeading5 start=/^[ \t]*\%(>[ \t]*\)*#####\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline
syn region tmdHeading6 start=/^[ \t]*\%(>[ \t]*\)*######\%([ \t]\|$\)\@=/ end=/$/ oneline keepend contains=@tmdInline

syn match tmdInvalidDirective /[A-Za-z_][A-Za-z0-9_.-]*\ze[ \t]*=/ contained
syn match tmdDirectiveKey /\%(^\|[;, \t:]\)\@<=\%(mode\|sidebar\|sidebar_compact\|outline_numbering\|order\|group\|group_header\|numbering\|restart\|reversed\|prefixed\|look\|css\)\%(\.[1-9]\)\=\ze[ \t]*=/ contained nextgroup=tmdDirectiveValue
syn match tmdDirectiveValue /=\%("[^"]*"\|'[^']*'\|[^[:space:];,][^[:space:];,>]*\)/ contained
syn region tmdComment start=/<!--/ end=/-->/ keepend
syn region tmdDirective matchgroup=tmdDirectiveDelimiter start=/<!--[ \t]*tmd:/ end=/-->/ contains=tmdDirectiveKey,tmdInvalidDirective
syn region tmdDirective matchgroup=tmdError start=/<!--[ \t]*tmdcheck:/ end=/-->/ contains=tmdDirectiveKey,tmdInvalidDirective

syn match tmdFrontKey /^[A-Za-z_][A-Za-z0-9_.-]*\ze:/ contained
syn region tmdFrontMatter matchgroup=tmdDelimiter start=/\%^\%(\ufeff\)\=---[ \t]*$/ end=/^\%(---\|\.\.\.\)[ \t]*$/ keepend contains=tmdFrontKey

syn match tmdMathCommand /\\[A-Za-z]\+/ contained
syn region tmdMath matchgroup=tmdDelimiter start=/^[ \t]*\%(>[ \t]*\)*\$\$/ end=/\$\$/ keepend contains=tmdMathCommand

syn match tmdDiagramKeyword /\<\%(flowchart\|graph\|sequenceDiagram\|participant\|actor\|subgraph\|end\|type\|line\|bar\|LR\|RL\|TD\|TB\)\>/ contained
syn match tmdDiagramArrow /-\.->\|-->>\|-->\|==>\|---\|=>\|->/ contained
syn match tmdDiagramComment /^\s*%%.*$/ contained

syn region tmdCode matchgroup=tmdFenceDelimiter start=/^[ \t]*\%(>[ \t]*\)*\z(`\{3,}\).*$/ end=/^[ \t]*\%(>[ \t]*\)*\z1`*\s*$/ keepend
syn region tmdDiagram matchgroup=tmdFenceDelimiter start=/\c^[ \t]*\%(>[ \t]*\)*\z(`\{3,}\)[ \t]*\%(mermaid\|sequence\|flowchart\|chart\)\%([ \t]\|$\)\@=.*/ end=/^[ \t]*\%(>[ \t]*\)*\z1`*\s*$/ keepend contains=tmdDiagramKeyword,tmdDiagramArrow,tmdDiagramComment
syn region tmdCode matchgroup=tmdFenceDelimiter start=/^[ \t]*\%(>[ \t]*\)*\z(\~\{3,}\).*$/ end=/^[ \t]*\%(>[ \t]*\)*\z1\~*\s*$/ keepend
syn region tmdDiagram matchgroup=tmdFenceDelimiter start=/\c^[ \t]*\%(>[ \t]*\)*\z(\~\{3,}\)[ \t]*\%(mermaid\|sequence\|flowchart\|chart\)\%([ \t]\|$\)\@=.*/ end=/^[ \t]*\%(>[ \t]*\)*\z1\~*\s*$/ keepend contains=tmdDiagramKeyword,tmdDiagramArrow,tmdDiagramComment

hi def link tmdEscape SpecialChar
hi def link tmdInlineCode String
hi def link tmdImage String
hi def link tmdImageSize Type
hi def link tmdWiki Underlined
hi def link tmdLink Underlined
hi def link tmdURL Underlined
hi def link tmdTag Tag
hi def link tmdAssignee Identifier
hi def tmdHighlight cterm=reverse gui=reverse
hi def tmdBold cterm=bold gui=bold
hi def tmdItalic cterm=italic gui=italic
hi def tmdStrike cterm=strikethrough gui=strikethrough
hi def link tmdInlineMath Special
hi def link tmdHTML Type
hi def link tmdClass Type
hi def link tmdPrivate Special
hi def link tmdCSSId Identifier
hi def link tmdAttrName Identifier
hi def link tmdAttrValue String
hi def link tmdInvalidAttribute Error
hi def link tmdAttributes Normal
hi def link tmdDelimiter Delimiter
hi def link tmdMetaKey Keyword
hi def link tmdInvalidMeta Error
hi def link tmdMetadata Normal
hi def link tmdDate Constant
hi def link tmdPriority Constant
hi def link tmdInvalidPriority Error
hi def link tmdTaskId Identifier
hi def link tmdTaskOpenMark Todo
hi def link tmdTaskDoneMark String
hi def link tmdTaskClosedMark Comment
hi def link tmdTaskCancelledMark Comment
hi def link tmdInvalidTaskMark Error
hi def link tmdListMarker Special
hi def link tmdQuote Comment
hi def link tmdRule Comment
hi def link tmdTable Delimiter
hi def link tmdSetext Title
hi def link tmdHeading1 Title
hi def link tmdHeading2 Title
hi def link tmdHeading3 Title
hi def link tmdHeading4 Title
hi def link tmdHeading5 Title
hi def link tmdHeading6 Title
hi def link tmdDirectiveKey Keyword
hi def link tmdDirectiveValue String
hi def link tmdInvalidDirective Error
hi def link tmdDirectiveDelimiter PreProc
hi def link tmdDirective Normal
hi def link tmdComment Comment
hi def link tmdFrontKey Identifier
hi def link tmdFrontMatter PreProc
hi def link tmdMath Special
hi def link tmdMathCommand Function
hi def link tmdCode String
hi def link tmdFenceDelimiter Delimiter
hi def link tmdDiagram Special
hi def link tmdDiagramKeyword Keyword
hi def link tmdDiagramArrow Operator
hi def link tmdDiagramComment Comment
hi def link tmdError Error

let b:current_syntax = 'tmd'

