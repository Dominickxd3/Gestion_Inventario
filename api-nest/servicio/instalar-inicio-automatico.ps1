<#
  ScanGP arranca solo con el servidor.

  Registra la tarea programada "ScanGP" (cuenta SYSTEM, al iniciar Windows, se reinicia si se cae) que ejecuta
  la instalación principal. La principal, a su vez, enciende y vigila las instalaciones de todas las empresas.

  Ejecutar UNA vez en PowerShell **como administrador**, después de compilar:
    cd api-nest;  npm run build
    cd ..\web-react;  npm run build
    cd ..\api-nest;  powershell -ExecutionPolicy Bypass -File servicio\instalar-inicio-automatico.ps1

  Para quitarla: servicio\quitar-inicio-automatico.ps1
  Mientras la tarea esté activa, no ejecutes además "npm run start:dev" en el mismo puerto.
#>
$ErrorActionPreference = 'Stop'

$identidad = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identidad.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abre PowerShell como administrador (clic derecho → Ejecutar como administrador) y vuelve a ejecutar este script.'
}

$api = Split-Path -Parent $PSScriptRoot
$main = Join-Path $api 'dist\src\main.js'
if (-not (Test-Path $main)) { throw "Falta compilar la API: en $api ejecuta 'npm run build'." }
if (-not (Test-Path (Join-Path $api '..\web-react\dist\index.html'))) {
  Write-Warning "La web no está compilada (web-react\dist): la API funcionará, pero sin la web. En web-react ejecuta 'npm run build'."
}
if (-not (Test-Path (Join-Path $api '.env'))) { throw "Falta $api\.env (configuración de la instalación principal)." }

$node = (Get-Command node -ErrorAction Stop).Source

$accion = New-ScheduledTaskAction -Execute $node -Argument "`"$main`"" -WorkingDirectory $api
$disparador = New-ScheduledTaskTrigger -AtStartup
$cuenta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$ajustes = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'ScanGP' -Description 'ScanGP: instalación principal y empresas (Administración → Empresas).' `
  -Action $accion -Trigger $disparador -Principal $cuenta -Settings $ajustes -Force | Out-Null
Start-ScheduledTask -TaskName 'ScanGP'

Write-Host ''
Write-Host 'Listo: ScanGP arranca solo con Windows (tarea programada "ScanGP", cuenta SYSTEM).' -ForegroundColor Green
Write-Host "  Instalación principal: $main"
Write-Host '  Las empresas se encienden solas desde la principal (Administración → Empresas).'
Write-Host '  Ver o detener: Programador de tareas → ScanGP.'
