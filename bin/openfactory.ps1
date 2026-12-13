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
  return Select-String -Path $StartupLog -Pattern 'Arrancando|en marcha|No arrancó|Detenido|Caída|terminado con código|\[script\] ERROR' -Encoding UTF8 |
    Select-Object -Last 1 | ForEach-Object { $_.Line }
}

# Muestra por qué no arrancó: lo que el servidor escribió en startup.log desde el
# intento o, si no alcanzó a escribir nada, la salida del proceso.
function Show-StartFailure($Mark) {
  $new = (Read-Since $StartupLog $Mark.startup) -split "`r?`n" | Where-Object { $_ -and $_ -notmatch '\[script\]' }
  if ($new) {
    [Console]::Error.WriteLine("OpenFactory no arrancó. Del log de arranque ($StartupLog):")
    $new | Select-Object -Last 25 | ForEach-Object { [Console]::Error.WriteLine($_) }
  } else {
    $out = ((Read-Since $ErrFile $Mark.err) + (Read-Since $OutFile $Mark.out)).Trim()
    if (Get-CurrentPid) {
      Write-ScriptLog 'ERROR' "start: el proceso sigue vivo pero $StatusUrl no respondió en 60 s."
      [Console]::Error.WriteLine("OpenFactory no respondió en $StatusUrl en 60 s. Salida del proceso:")
    } else {
      $first = ($out -split "`r?`n" | Where-Object { $_ } | Select-Object -First 1)
      if ($first -and $first.Length -gt 200) { $first = $first.Substring(0, 200) }
      Write-ScriptLog 'ERROR' "start: el proceso terminó antes de registrar su arranque (¿node, dependencias o permisos?). Primera línea de la salida: $first"
      [Console]::Error.WriteLine('OpenFactory terminó antes de poder registrar su arranque. Salida del proceso:')
    }
    if ($out) { ($out -split "`r?`n" | Select-Object -Last 15) | ForEach-Object { [Console]::Error.WriteLine($_) } } else { [Console]::Error.WriteLine('(sin salida)') }
  }
  [Console]::Error.WriteLine('Historial completo: bin\openfactory.cmd logs startup')
}

function Get-Node {
  $n = $env:OPENFACTORY_NODE
  if (-not $n) { $c = Get-Command node -ErrorAction SilentlyContinue; if ($c) { $n = $c.Source } }
  if (-not $n) { Fail 'no se encontró node en el PATH. Instala Node.js 22.12 o superior, o define OPENFACTORY_NODE.' }
  return $n
}

function Test-Ready {
  if (-not (Test-Path (Join-Path $Root 'node_modules'))) { Fail 'faltan las dependencias. Corre primero: pnpm install' }
  if (-not (Test-Path (Join-Path $Root '.env'))) { Fail 'no existe .env. Corre primero: bin\openfactory.cmd setup' }
  if (-not (Get-EnvValue 'APP_KEY')) { Fail 'falta APP_KEY en .env. Corre primero: bin\openfactory.cmd setup' }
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
    if ($Mark -and (Read-Since $StartupLog $Mark.startup) -match 'ERROR No arrancó') { return $false }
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
  if ($cur) { Say "OpenFactory ya está corriendo (PID $cur)."; return }
  if (Invoke-Probe) { Write-ScriptLog 'ERROR' "start: el puerto $Port ya responde, pero no es un OpenFactory iniciado con este script."; Fail "el puerto $Port ya responde, pero no es un OpenFactory iniciado con este script. Revisa qué proceso lo usa." }
  $mark = Get-LogMark
  Write-ScriptLog 'INFO' "start pedido por $env:USERNAME ($(if (Test-ServiceInstalled) { 'servicio' } else { 'segundo plano' }))"
  if (Test-ServiceInstalled) {
    try { Start-Service -Name $Service } catch { Write-ScriptLog 'ERROR' "start: Windows no pudo iniciar el servicio: $($_.Exception.Message)" }
  } else {
    $node = Get-Node
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    Remove-Item $PidFile -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $node -ArgumentList '--import', 'tsx', $Entry -WorkingDirectory $Root `
      -WindowStyle Hidden -RedirectStandardOutput $OutFile -RedirectStandardError $ErrFile -PassThru
    Set-Content -Path $PidFile -Value $p.Id -Encoding ascii
  }
  Say 'Iniciando OpenFactory...'
  if (Wait-Up $mark) {
    Say "OpenFactory iniciado (PID $(Get-CurrentPid)) en http://${ProbeHost}:$Port"
  } else {
    Show-StartFailure $mark
    exit 1
  }
}

function Stop-Of {
  if (Test-ServiceInstalled) {
    if ((Get-OfService).Status -ne 'Running') { Say 'OpenFactory no está corriendo.'; return }
    Write-ScriptLog 'INFO' "stop pedido por $env:USERNAME (servicio)"
    Stop-Service -Name $Service
    Say 'OpenFactory detenido.'
    return
  }
  $id = Get-BgPid
  if (-not $id) { Remove-Item $PidFile -ErrorAction SilentlyContinue; Say 'OpenFactory no está corriendo.'; return }
  Write-ScriptLog 'INFO' "stop pedido por $env:USERNAME (PID $id)"
  Send-CtrlC $id
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and -not $p.WaitForExit($StopTimeout * 1000)) {
    Say "No se detuvo en ${StopTimeout}s; forzando."
    Write-ScriptLog 'WARN' "stop: no se detuvo en ${StopTimeout}s; se forzó el cierre (PID $id)."
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $PidFile -ErrorAction SilentlyContinue
  Say 'OpenFactory detenido.'
}

function Restart-Of {
  if (Test-ServiceInstalled) {
    Test-Ready
    $mark = Get-LogMark
    Write-ScriptLog 'INFO' "restart pedido por $env:USERNAME (servicio)"
    Restart-Service -Name $Service
    Say 'Reiniciando OpenFactory...'
    if (Wait-Up $mark) { Say "OpenFactory iniciado (PID $(Get-CurrentPid)) en http://${ProbeHost}:$Port" } else { Show-StartFailure $mark; exit 1 }
  } else {
    Stop-Of
    Start-Of
  }
}

function Show-Status {
  $mode = if (Test-ServiceInstalled) { "servicio de Windows ($Service)" } else { 'proceso en segundo plano' }
  $id = Get-CurrentPid
  $ev = Get-LastEvent
  if (-not $id) {
    Say "OpenFactory está detenido. Modo: $mode."
    if ($ev -match 'en marcha|Arrancando') { Say '  Aviso: el último arranque no registró su detención; el proceso se cerró a la fuerza o se apagó el equipo.' }
    if ($ev) { Say "  Último evento: $ev" }
    exit 3
  }
  $info = Invoke-Probe
  if ($info) {
    Say "OpenFactory está corriendo. PID $id, puerto $Port. Modo: $mode."
    Say "  /status: $info"
    if ($ev) { Say "  Último evento: $ev" }
    exit 0
  }
  Say "El proceso existe (PID $id) pero $StatusUrl no responde. Puede estar arrancando. Modo: $mode."
  if ($ev) { Say "  Último evento: $ev" }
  exit 4
}

function Show-Logs {
  if ($Rest.Count -gt 0) {
    if ($Rest[0] -notin @('startup', 'arranque')) { Fail 'uso: bin\openfactory.cmd logs [startup [líneas]]' }
    if (-not (Test-Path $StartupLog)) { Fail "todavía no hay log de arranque ($StartupLog)." }
    $n = if ($Rest.Count -gt 1) { [int]$Rest[1] } else { 100 }
    Get-Content $StartupLog -Tail $n -Encoding UTF8
    return
  }
  $dir = $AppLogDir
  $files = @($StartupLog, $OutFile, $ErrFile, (Join-Path $dir 'dreamfactory.log'), (Join-Path $WinDir "$Service-service.out.log"), (Join-Path $WinDir "$Service-service.err.log")) |
    Where-Object { Test-Path $_ }
  if (-not $files) { Fail 'todavía no hay logs.' }
  $main = if (Test-Path (Join-Path $dir 'dreamfactory.log')) { Join-Path $dir 'dreamfactory.log' } else { $files[0] }
  if (Test-Path $StartupLog) { Say '--- Últimos eventos de arranque ---'; Get-Content $StartupLog -Tail 10 -Encoding UTF8; Say '---' }
  Say "Mostrando $main (Ctrl+C para salir). Otros logs: $($files -join ', ')"
  Get-Content $main -Tail 50 -Wait
}

# Igual que df:setup de DreamFactory: .env, APP_KEY, migraciones, semilla y primer administrador.
function Invoke-Setup {
  if (-not (Test-Path (Join-Path $Root 'node_modules'))) { Fail 'faltan las dependencias. Corre primero: pnpm install' }
  $node = Get-Node
  if (-not (Test-Path (Join-Path $Root '.env'))) { Copy-Item (Join-Path $Root '.env.example') (Join-Path $Root '.env'); Say 'Creado .env a partir de .env.example.' }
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
    Say "Descargando WinSW 2.12.0 desde GitHub..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $WinSWUrl -OutFile $WinSWExe -UseBasicParsing
  }
  $hash = (Get-FileHash $WinSWExe -Algorithm SHA256).Hash
  if ($hash -ne $WinSWSha256) {
    Remove-Item $WinSWExe -Force
    Fail "el SHA-256 de WinSW no coincide ($hash). No se instaló el servicio."
  }
}

function Install-OfService {
  Test-Ready
  if (-not (Test-Admin)) { Fail 'install-service necesita una consola de PowerShell abierta como administrador.' }
  if (Test-ServiceInstalled) { Say 'El servicio ya está instalado. Para regenerarlo: uninstall-service y luego install-service.'; return }
  if (Get-BgPid) { Say 'Deteniendo el proceso en segundo plano para pasarlo al servicio...'; Stop-Of }
  $node = Get-Node
  Get-WinSW
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  $esc = { param($s) [Security.SecurityElement]::Escape($s) }
  $xml = @"
<service>
  <id>$(& $esc $Service)</id>
  <name>OpenFactory ($(& $esc $Service))</name>
  <description>OpenFactory: API REST compatible con DreamFactory 2.14 ($(& $esc $Root))</description>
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
  if ($LASTEXITCODE) { Fail "WinSW no pudo instalar el servicio (código $LASTEXITCODE)." }
  Start-Service -Name $Service
  Say "Servicio de Windows '$Service' instalado. Arranca con el equipo y se reinicia si se cae."
  if (Wait-Up) { Say "OpenFactory iniciado (PID $(Get-CurrentPid)) en http://${ProbeHost}:$Port" } else { Say "Aviso: todavía no responde en $StatusUrl. Revisa: bin\openfactory.cmd logs" }
}

function Uninstall-OfService {
  if (-not (Test-ServiceInstalled)) { Say 'El servicio no está instalado.'; return }
  if (-not (Test-Admin)) { Fail 'uninstall-service necesita una consola de PowerShell abierta como administrador.' }
  if ((Get-OfService).Status -ne 'Stopped') { Stop-Service -Name $Service }
  if (Test-Path $WinSWExe) { & $WinSWExe uninstall } else { & sc.exe delete $Service | Out-Null }
  Say "Servicio $Service desinstalado y detenido."
}

function Show-Usage {
  @'
Uso: bin\openfactory.cmd <comando>

  start              Inicia OpenFactory en segundo plano (o el servicio, si está instalado)
  stop               Lo detiene de forma ordenada
  restart            stop + start
  status             Dice si está corriendo (código de salida 0 si corre, 3 si no)
  logs               Últimos eventos de arranque y el log de la aplicación en vivo
  logs startup [n]   Historial de arranques y detenciones, con la causa de cada fallo
  setup [opciones]   Primera instalación: .env, APP_KEY, tablas y primer administrador
                     (--email, --password, --first-name, --last-name)
  install-service    Registra el servicio de Windows con WinSW (como administrador)
  uninstall-service  Lo quita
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
