& (Join-Path $PSScriptRoot "_run-bash.ps1") "team-sync.sh" @args
exit $LASTEXITCODE
