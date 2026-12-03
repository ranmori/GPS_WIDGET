<#
  Starts the Today widget only if it is not already running.

  Run by the "GPS Widget keepalive" scheduled task on workstation unlock and on
  resume from sleep. The Run-key entry only fires at logon, and this machine
  sleeps for days at a time rather than rebooting, so without this the widget
  stays dead after it stops and Ctrl+Alt+T has nothing listening for it.

  The check matters: main.ts takes a single-instance lock and its
  'second-instance' handler calls showWindow(), so launching blindly would pop
  the card open on every unlock.
#>
$ErrorActionPreference = 'Stop'

$exe = Join-Path $PSScriptRoot '..\node_modules\electron\dist\electron.exe'
$exe = [System.IO.Path]::GetFullPath($exe)
$appDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

if (-not (Test-Path $exe)) { exit 0 }

$running = Get-Process -Name electron -ErrorAction SilentlyContinue |
  Where-Object {
    try { $_.Path -eq $exe } catch { $false }
  }

if ($running) { exit 0 }

# --hidden: start in the tray and show nothing, same as the logon entry.
Start-Process -FilePath $exe -ArgumentList $appDir, '--hidden' -WindowStyle Hidden
