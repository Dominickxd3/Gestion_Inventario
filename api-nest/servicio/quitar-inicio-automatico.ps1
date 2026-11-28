<#
  Quita el arranque automático de ScanGP (tarea programada "ScanGP"). Ejecutar como administrador.
  No borra datos ni configuración; las empresas encendidas siguen hasta que se reinicie el servidor.
#>
$ErrorActionPreference = 'Stop'
$identidad = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identidad.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abre PowerShell como administrador y vuelve a ejecutar este script.'
}
if (Get-ScheduledTask -TaskName 'ScanGP' -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName 'ScanGP' -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName 'ScanGP' -Confirm:$false
  Write-Host 'Arranque automático de ScanGP quitado.' -ForegroundColor Green
} else {
  Write-Host 'No había arranque automático de ScanGP.'
}
