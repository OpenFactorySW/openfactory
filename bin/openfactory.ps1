<#
  Control de OpenFactory en Windows (PowerShell 5.1 o 7).

    bin\openfactory.cmd start | stop | restart | status | logs | setup
    bin\openfactory.cmd install-service | uninstall-service

  Sin servicio instalado, start deja el servidor corriendo en segundo plano, en una
  consola oculta (se puede cerrar la ventana), y guarda el PID en storage\openfactory.pid.
  Con el servicio instalado (WinSW), start, stop, restart y status actúan sobre el
  servicio de Windows, que arranca con el equipo y se reinicia si el proceso se cae.

  Variables opcionales:
    OPENFACTORY_SERVICE       nombre del servicio (por defecto "openfactory")
    OPENFACTORY_NODE          ruta de node.exe (por defecto, el node del PATH)
    OPENFACTORY_STOP_TIMEOUT  segundos de espera al detener (por defecto 30)
    OPENFACTORY_WINSW         ruta de un WinSW-x64.exe ya descargado (sin internet)
#>
param(
  [Parameter(Position = 0)] [string] $Command = 'help',
  [Parameter(Position = 1, ValueFromRemainingArguments = $true)] [string[]] $Rest = @()
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root

$Service     = if ($env:OPENFACTORY_SERVICE) { $env:OPENFACTORY_SERVICE } else { 'openfactory' }
$StopTimeout = if ($env:OPENFACTORY_STOP_TIMEOUT) { [int]$env:OPENFACTORY_STOP_TIMEOUT } else { 30 }
$PidFile     = Join-Path $Root 'storage\openfactory.pid'
$LogDir      = Join-Path $Root 'storage\logs'
$OutFile     = Join-Path $LogDir 'server.out'
$ErrFile     = Join-Path $LogDir 'server.err'
$Entry       = 'apps/server/src/main.ts'
$WinDir      = Join-Path $Root 'bin\windows'
$WinSWExe    = Join-Path $WinDir "$Service-service.exe"
$WinSWXml    = Join-Path $WinDir "$Service-service.xml"
# WinSW 2.12.0 (https://github.com/winsw/winsw, licencia MIT)
$WinSWUrl    = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe'
$WinSWSha256 = '05B82D46AD331CC16BDC00DE5C6332C1EF818DF8CEEFCD49C726553209B3A0DA'

function Say([string]$m) { Write-Host $m }
function Fail([string]$m) { [Console]::Error.WriteLine("Error: $m"); exit 1 }

# Lee una variable del .env sin ejecutarlo.
function Get-EnvValue([string]$Key, [string]$Default = '') {
  $file = Join-Path $Root '.env'
  if (Test-Path $file) {
    $line = Get-Content $file | Where-Object { $_ -match "^\s*$Key=" } | Select-Object -Last 1
    if ($line) {
      $v = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
      if ($v) { return $v }
    }
  }
  return $Default
}

$Port = if ($env:PORT) { $env:PORT } else { Get-EnvValue 'PORT' '8080' }
$BindHost = if ($env:HOST) { $env:HOST } else { Get-EnvValue 'HOST' '0.0.0.0' }
$ProbeHost = if ($BindHost -in @('0.0.0.0', '::', '')) { '127.0.0.1' } else { $BindHost }
$StatusUrl = "http://${ProbeHost}:$Port/status"

# Carpeta de logs de la aplicación y log de arranque (lo escribe el servidor; el
# script agrega lo que el servidor no alcanza a registrar).
$AppLogDir = Get-EnvValue 'APP_LOG_PATH' ''
if (-not $AppLogDir) { $AppLogDir = Join-Path (Get-EnvValue 'DF_MANAGED_STORAGE_PATH' (Join-Path $Root 'storage')) 'logs' }
if (-not [IO.Path]::IsPathRooted($AppLogDir)) { $AppLogDir = Join-Path $Root $AppLogDir }
$StartupLog = Join-Path $AppLogDir 'startup.log'

function Write-ScriptLog([string]$Level, [string]$Message) {
  try {
    New-Item -ItemType Directory -Force -Path $AppLogDir | Out-Null
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:sszzz')
    [IO.File]::AppendAllText($StartupLog, "[$ts] [script] $Level $Message`n", (New-Object Text.UTF8Encoding $false))
  } catch { }
}

function Get-Size([string]$f) { if (Test-Path $f) { return (Get-Item $f).Length } else { return 0 } }
# Posición actual de los logs, para mostrar solo lo nuevo de este intento.
function Get-LogMark { return @{ startup = Get-Size $StartupLog; out = Get-Size $OutFile; err = Get-Size $ErrFile } }

function Read-Since([string]$f, [long]$Offset) {
  if (-not (Test-Path $f)) { return '' }
  $fs = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite')
  try {
    if ($Offset -gt $fs.Length) { $Offset = 0 }
    [void]$fs.Seek($Offset, 'Begin')
    return (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd()
  } finally { $fs.Dispose() }
}

function Get-LastEvent {
  if (-not (Test-Path $StartupLog)) { return $null }
  return Select-String -Path $StartupLog -Pattern 'Starting OpenFactory|is running at|Startup failed|Stopped|Crashed|Process exited with code|\[script\] ERROR' -Encoding UTF8 |
    Select-Object -Last 1 | ForEach-Object { $_.Line }
}

# Muestra por qué no arrancó: lo que el servidor escribió en startup.log desde el
# intento o, si no alcanzó a escribir nada, la salida del proceso.
function Show-StartFailure($Mark) {
  $new = (Read-Since $StartupLog $Mark.startup) -split "`r?`n" | Where-Object { $_ -and $_ -notmatch '\[script\]' }
  if ($new) {
    [Console]::Error.WriteLine("OpenFactory failed to start. From the startup log ($StartupLog):")
    $new | Select-Object -Last 25 | ForEach-Object { [Console]::Error.WriteLine($_) }
  } else {
    $out = ((Read-Since $ErrFile $Mark.err) + (Read-Since $OutFile $Mark.out)).Trim()
    if (Get-CurrentPid) {
      Write-ScriptLog 'ERROR' "start: the process is alive but $StatusUrl did not answer within 60 s."
      [Console]::Error.WriteLine("OpenFactory did not answer at $StatusUrl within 60 s. Process output:")
    } else {
      $first = ($out -split "`r?`n" | Where-Object { $_ } | Select-Object -First 1)
      if ($first -and $first.Length -gt 200) { $first = $first.Substring(0, 200) }
      Write-ScriptLog 'ERROR' "start: the process exited before logging its startup (node, dependencies or permissions?). First line of output: $first"
      [Console]::Error.WriteLine('OpenFactory exited before it could log its startup. Process output:')
    }
    if ($out) { ($out -split "`r?`n" | Select-Object -Last 15) | ForEach-Object { [Console]::Error.WriteLine($_) } } else { [Console]::Error.WriteLine('(no output)') }
  }
  [Console]::Error.WriteLine('Full history: bin\openfactory.cmd logs startup')
}

function Get-Node {
  $n = $env:OPENFACTORY_NODE
  if (-not $n) { $c = Get-Command node -ErrorAction SilentlyContinue; if ($c) { $n = $c.Source } }
  if (-not $n) { Fail 'node not found in PATH. Install Node.js 22.12 or later, or set OPENFACTORY_NODE.' }
  return $n
}

function Test-Ready {
  if (-not (Test-Path (Join-Path $Root 'node_modules'))) { Fail 'dependencies are missing. Run first: pnpm install' }
  if (-not (Test-Path (Join-Path $Root '.env'))) { Fail '.env not found. Run first: bin\openfactory.cmd setup' }
  if (-not (Get-EnvValue 'APP_KEY')) { Fail 'APP_KEY is missing in .env. Run first: bin\openfactory.cmd setup' }
}

function Invoke-Probe {
  try { return (Invoke-WebRequest -Uri $StatusUrl -UseBasicParsing -TimeoutSec 2).Content } catch { return $null }
}

function Test-Admin {
  $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# ---------- Modo servicio ----------

function Get-OfService { Get-Service -Name $Service -ErrorAction SilentlyContinue }
function Test-ServiceInstalled { return [bool](Get-OfService) }

function Get-ServicePid {
  $s = Get-CimInstance Win32_Service -Filter "Name='$Service'" -ErrorAction SilentlyContinue
  if (-not $s -or $s.State -ne 'Running') { return $null }
  # WinSW es el proceso del servicio; node es su hijo.
  $child = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($s.ProcessId)" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'node.exe' } | Select-Object -First 1
  if ($child) { return $child.ProcessId }
  return $s.ProcessId
}

# ---------- Modo proceso en segundo plano ----------

function Get-BgPid {
  if (-not (Test-Path $PidFile)) { return $null }
  $id = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if (-not $id) { return $null }
  $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'node') { return [int]$id }
  return $null
}

function Get-CurrentPid {
  if (Test-ServiceInstalled) { return Get-ServicePid }
  return Get-BgPid
}

# Espera a que /status responda. Falla antes si el proceso muere o si el servidor
# registra un fallo de arranque en startup.log después de la marca.
function Wait-Up($Mark = $null) {
  for ($i = 0; $i -lt 60; $i++) {
    if (Invoke-Probe) { return $true }
    if (-not (Test-ServiceInstalled) -and -not (Get-BgPid)) { Start-Sleep -Milliseconds 500; return $false }
    if ($Mark -and (Read-Since $StartupLog $Mark.startup) -match 'ERROR Startup failed') { return $false }
    Start-Sleep -Seconds 1
  }
  return $false
}

# Windows no tiene SIGTERM. Para que el servidor se cierre en orden (scheduler,
# listeners, log y BD) se le manda Ctrl+C a su consola desde un proceso auxiliar,
# que es lo mismo que hace WinSW al detener el servicio.
function Send-CtrlC([int]$TargetPid) {
  $code = @"
Add-Type -Namespace OF -Name K -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint p);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(System.IntPtr h, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint e, uint g);
'@
[void][OF.K]::FreeConsole()
if ([OF.K]::AttachConsole($TargetPid)) {
  [void][OF.K]::SetConsoleCtrlHandler([System.IntPtr]::Zero, `$true)
  [void][OF.K]::GenerateConsoleCtrlEvent(0, 0)
  Start-Sleep -Milliseconds 500
}
"@
  $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
  $ps = (Get-Process -Id $PID).Path
  Start-Process -FilePath $ps -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', $enc -WindowStyle Hidden -Wait | Out-Null
}

function Start-Of {
  Test-Ready
  $cur = Get-CurrentPid
  if ($cur) { Say "OpenFactory is already running (PID $cur)."; return }
  if (Invoke-Probe) { Write-ScriptLog 'ERROR' "start: port $Port is already answering, but it is not an OpenFactory started by this script."; Fail "port $Port is already answering, but it is not an OpenFactory started by this script. Check which process is using it." }
  $mark = Get-LogMark
  Write-ScriptLog 'INFO' "start requested by $env:USERNAME ($(if (Test-ServiceInstalled) { 'service' } else { 'background' }))"
  if (Test-ServiceInstalled) {
    try { Start-Service -Name $Service } catch { Write-ScriptLog 'ERROR' "start: Windows could not start the service: $($_.Exception.Message)" }
  } else {
    $node = Get-Node
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    Remove-Item $PidFile -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $node -ArgumentList '--import', 'tsx', $Entry -WorkingDirectory $Root `
      -WindowStyle Hidden -RedirectStandardOutput $OutFile -RedirectStandardError $ErrFile -PassThru
    Set-Content -Path $PidFile -Value $p.Id -Encoding ascii
  }
  Say 'Starting OpenFactory...'
  if (Wait-Up $mark) {
    Say "OpenFactory started (PID $(Get-CurrentPid)) at http://${ProbeHost}:$Port"
  } else {
    Show-StartFailure $mark
    exit 1
  }
}

function Stop-Of {
  if (Test-ServiceInstalled) {
    if ((Get-OfService).Status -ne 'Running') { Say 'OpenFactory is not running.'; return }
    Write-ScriptLog 'INFO' "stop requested by $env:USERNAME (service)"
    Stop-Service -Name $Service
    Say 'OpenFactory stopped.'
    return
  }
  $id = Get-BgPid
  if (-not $id) { Remove-Item $PidFile -ErrorAction SilentlyContinue; Say 'OpenFactory is not running.'; return }
  Write-ScriptLog 'INFO' "stop requested by $env:USERNAME (PID $id)"
  Send-CtrlC $id
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and -not $p.WaitForExit($StopTimeout * 1000)) {
    Say "Did not stop within ${StopTimeout}s; forcing."
    Write-ScriptLog 'WARN' "stop: did not stop within ${StopTimeout}s; process was killed (PID $id)."
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $PidFile -ErrorAction SilentlyContinue
  Say 'OpenFactory stopped.'
}

function Restart-Of {
  if (Test-ServiceInstalled) {
    Test-Ready
    $mark = Get-LogMark
    Write-ScriptLog 'INFO' "restart requested by $env:USERNAME (service)"
    Restart-Service -Name $Service
    Say 'Restarting OpenFactory...'
    if (Wait-Up $mark) { Say "OpenFactory started (PID $(Get-CurrentPid)) at http://${ProbeHost}:$Port" } else { Show-StartFailure $mark; exit 1 }
  } else {
    Stop-Of
    Start-Of
  }
}

function Show-Status {
  $mode = if (Test-ServiceInstalled) { "Windows service ($Service)" } else { 'background process' }
  $id = Get-CurrentPid
  $ev = Get-LastEvent
  if (-not $id) {
    Say "OpenFactory is stopped. Mode: $mode."
    if ($ev -match 'is running at|Starting OpenFactory') { Say '  Warning: the last run did not log a shutdown; the process was killed or the machine was turned off.' }
    if ($ev) { Say "  Last event: $ev" }
    exit 3
  }
  $info = Invoke-Probe
  if ($info) {
    Say "OpenFactory is running. PID $id, port $Port. Mode: $mode."
    Say "  /status: $info"
    if ($ev) { Say "  Last event: $ev" }
    exit 0
  }
  Say "The process exists (PID $id) but $StatusUrl does not answer. It may still be starting. Mode: $mode."
  if ($ev) { Say "  Last event: $ev" }
  exit 4
}

function Show-Logs {
  if ($Rest.Count -gt 0) {
    if ($Rest[0] -notin @('startup')) { Fail 'usage: bin\openfactory.cmd logs [startup [lines]]' }
    if (-not (Test-Path $StartupLog)) { Fail "there is no startup log yet ($StartupLog)." }
    $n = if ($Rest.Count -gt 1) { [int]$Rest[1] } else { 100 }
    Get-Content $StartupLog -Tail $n -Encoding UTF8
    return
  }
  $dir = $AppLogDir
  $files = @($StartupLog, $OutFile, $ErrFile, (Join-Path $dir 'dreamfactory.log'), (Join-Path $WinDir "$Service-service.out.log"), (Join-Path $WinDir "$Service-service.err.log")) |
    Where-Object { Test-Path $_ }
  if (-not $files) { Fail 'there are no logs yet.' }
  $main = if (Test-Path (Join-Path $dir 'dreamfactory.log')) { Join-Path $dir 'dreamfactory.log' } else { $files[0] }
  if (Test-Path $StartupLog) { Say '--- Latest startup events ---'; Get-Content $StartupLog -Tail 10 -Encoding UTF8; Say '---' }
  Say "Showing $main (Ctrl+C to exit). Other logs: $($files -join ', ')"
  Get-Content $main -Tail 50 -Wait
}

# Igual que df:setup de DreamFactory: .env, APP_KEY, migraciones, semilla y primer administrador.
function Invoke-Setup {
  if (-not (Test-Path (Join-Path $Root 'node_modules'))) { Fail 'dependencies are missing. Run first: pnpm install' }
  $node = Get-Node
  if (-not (Test-Path (Join-Path $Root '.env'))) { Copy-Item (Join-Path $Root '.env.example') (Join-Path $Root '.env'); Say 'Created .env from .env.example.' }
  if (-not (Get-EnvValue 'APP_KEY')) { & $node --import tsx apps/cli/src/main.ts key:generate; if ($LASTEXITCODE) { exit $LASTEXITCODE } }
  & $node --import tsx apps/cli/src/main.ts setup @Rest
  exit $LASTEXITCODE
}

function Get-WinSW {
  New-Item -ItemType Directory -Force -Path $WinDir | Out-Null
  if (Test-Path $WinSWExe) { return }
  if ($env:OPENFACTORY_WINSW) {
    Copy-Item $env:OPENFACTORY_WINSW $WinSWExe
  } else {
    Say "Downloading WinSW 2.12.0 from GitHub..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $WinSWUrl -OutFile $WinSWExe -UseBasicParsing
  }
  $hash = (Get-FileHash $WinSWExe -Algorithm SHA256).Hash
  if ($hash -ne $WinSWSha256) {
    Remove-Item $WinSWExe -Force
    Fail "WinSW SHA-256 does not match ($hash). The service was not installed."
  }
}

function Install-OfService {
  Test-Ready
  if (-not (Test-Admin)) { Fail 'install-service needs a PowerShell console opened as Administrator.' }
  if (Test-ServiceInstalled) { Say 'The service is already installed. To regenerate it: uninstall-service, then install-service.'; return }
  if (Get-BgPid) { Say 'Stopping the background process so the service can take over...'; Stop-Of }
  $node = Get-Node
  Get-WinSW
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  $esc = { param($s) [Security.SecurityElement]::Escape($s) }
  $xml = @"
<service>
  <id>$(& $esc $Service)</id>
  <name>OpenFactory ($(& $esc $Service))</name>
  <description>OpenFactory: REST API compatible with DreamFactory 2.14 ($(& $esc $Root))</description>
  <executable>$(& $esc $node)</executable>
  <arguments>--import tsx $Entry</arguments>
  <workingdirectory>$(& $esc $Root)</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <onfailure action="restart" delay="5 sec"/>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>$StopTimeout sec</stoptimeout>
  <logpath>$(& $esc $WinDir)</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
</service>
"@
  Set-Content -Path $WinSWXml -Value $xml -Encoding UTF8
  & $WinSWExe install
  if ($LASTEXITCODE) { Fail "WinSW could not install the service (code $LASTEXITCODE)." }
  Start-Service -Name $Service
  Say "Windows service '$Service' installed. It starts with the machine and restarts if it crashes."
  if (Wait-Up) { Say "OpenFactory started (PID $(Get-CurrentPid)) at http://${ProbeHost}:$Port" } else { Say "Warning: not answering yet at $StatusUrl. Check: bin\openfactory.cmd logs" }
}

function Uninstall-OfService {
  if (-not (Test-ServiceInstalled)) { Say 'The service is not installed.'; return }
  if (-not (Test-Admin)) { Fail 'uninstall-service needs a PowerShell console opened as Administrator.' }
  if ((Get-OfService).Status -ne 'Stopped') { Stop-Service -Name $Service }
  if (Test-Path $WinSWExe) { & $WinSWExe uninstall } else { & sc.exe delete $Service | Out-Null }
  Say "Service $Service stopped and uninstalled."
}

function Show-Usage {
  @'
Usage: bin\openfactory.cmd <command>

  start              Start OpenFactory in the background (or the service, if installed)
  stop               Stop it gracefully
  restart            stop + start
  status             Show whether it is running (exit code 0 if running, 3 if not)
  logs               Latest startup events, then follow the application log live
  logs startup [n]   History of starts and stops, with the cause of each failure
  setup [options]    First install: .env, APP_KEY, tables and first administrator
                     (--email, --password, --first-name, --last-name)
  install-service    Register the Windows service with WinSW (as Administrator)
  uninstall-service  Remove it
'@ | Write-Host
}

switch ($Command) {
  'start'             { Start-Of }
  'stop'              { Stop-Of }
  'restart'           { Restart-Of }
  'status'            { Show-Status }
  'logs'              { Show-Logs }
  'setup'             { Invoke-Setup }
  'install-service'   { Install-OfService }
  'uninstall-service' { Uninstall-OfService }
  { $_ -in @('help', '-h', '--help', '') } { Show-Usage }
  default             { Show-Usage; exit 2 }
}
