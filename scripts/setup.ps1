& (Join-Path $PSScriptRoot "_run-bash.ps1") "setup.sh" @args
exit $LASTEXITCODE
