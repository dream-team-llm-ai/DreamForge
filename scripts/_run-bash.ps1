# Общий запускатор bash-скриптов для Windows PowerShell (находит Git Bash без проблем с WSL)
param(
    [Parameter(Mandatory = $true)][string]$ScriptName,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ScriptArgs
)

$gitExe = (Get-Command git -ErrorAction Stop).Source
$gitDir = Split-Path -Parent $gitExe
$candidates = @(
    (Join-Path $gitDir "..\bin\bash.exe"),
    (Join-Path $gitDir "..\..\bin\bash.exe"),
    $(if ($env:GIT_INSTALL_ROOT) { Join-Path $env:GIT_INSTALL_ROOT "bin\bash.exe" }),
    (Join-Path $env:ProgramFiles "Git\bin\bash.exe")
)

$bashExe = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $bashExe) {
    throw "Git Bash (bash.exe) не найден. Установите Git for Windows или задайте GIT_INSTALL_ROOT."
}

$target = Join-Path $PSScriptRoot $ScriptName
if (-not (Test-Path $target)) {
    throw "Скрипт не найден: $target"
}

& $bashExe $target @ScriptArgs
exit $LASTEXITCODE
