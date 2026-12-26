# bash completion for tmdspec

_tmdspec()
{
	local cur prev
	_init_completion || return

	if [[ $cur == -* ]]; then
		COMPREPLY=($(compgen -W '--format --stdin --fix --warnings-as-errors --quiet --disable --line --column --help --version' -- "$cur"))
		return
	fi

	if [[ $COMP_CWORD -eq 1 ]]; then
		COMPREPLY=($(compgen -W 'lint complete' -- "$cur"))
		return
	fi

	_filedir
}

complete -F _tmdspec tmdspec tmdlint
