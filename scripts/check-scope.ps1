& (Join-Path $PSScriptRoot "_run-bash.ps1") "check-scope.sh" @args
exit $LASTEXITCODE
