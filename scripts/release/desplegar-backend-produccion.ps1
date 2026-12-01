<#
.SYNOPSIS
  Construye y despliega SIN TRÁFICO el backend de producción con el
  procedimiento obligatorio (cloudbuild.production.yaml).

.DESCRIPTION
  1. Verifica que el commit exista en origin (publicado en GitHub).
  2. Valida el inventario de fotografías manuales y corre sus pruebas.
  3. Extrae un `git archive` limpio del commit (sin fotos, sin .env).
  4. Lanza Cloud Build: descarga las fotos del bucket privado, verifica
     SHA256, construye, comprueba el contenedor final, publica la imagen y
     crea la revisión `organigrama-backend-robusto-<sha7>` SIN TRÁFICO.
  NO mueve tráfico: eso se hace después de validar (docs/DEPLOY_PRODUCCION.md).

.EXAMPLE
  .\scripts\release\desplegar-backend-produccion.ps1 -TrafficTag fotos -Commit HEAD
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z][a-z0-9-]{0,40}$')]
  [string]$TrafficTag,

  [string]$Commit = 'HEAD',
  [string]$Project = 'it-fab-contenido-edu-5',
  [string]$Region = 'us-central1'
)

$ErrorActionPreference = 'Stop'

# En Windows PowerShell 5.1, lo que un ejecutable escribe en stderr (git y
# gcloud informan progreso por ahí) se vuelve error terminante con 'Stop'.
# Los comandos nativos se evalúan por su código de salida.
function Invoke-Nativo([scriptblock]$Bloque) {
  $previa = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Bloque 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previa }
}

$repo = (git rev-parse --show-toplevel).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Ejecutar dentro del repositorio del backend.' }
Set-Location $repo

$sha = (git rev-parse --verify "$Commit^{commit}").Trim()
if ($sha -notmatch '^[0-9a-f]{40}$') { throw "Commit inválido: $Commit" }
$corto = $sha.Substring(0, 7)

Invoke-Nativo { git fetch origin --quiet }
if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar origin.' }
$remotas = git branch -r --contains $sha
if (-not $remotas) {
  throw "El commit $corto no está publicado en origin. Publicar la rama antes de desplegar."
}

Write-Host "== Inventario de fotografías manuales"
node release-assets/verify-profile-photos.cjs --check-manifest
if ($LASTEXITCODE -ne 0) { throw 'Inventario inválido.' }
node --test test/release-assets/verify-profile-photos.test.cjs
if ($LASTEXITCODE -ne 0) { throw 'Fallan las pruebas del verificador.' }

$staging = Join-Path $env:TEMP "organigrama-backend-release-$corto"
if (Test-Path $staging) {
  if ($staging -notlike '*\organigrama-backend-release-*') { throw "Ruta inesperada: $staging" }
  Remove-Item -Recurse -Force -Confirm:$false $staging
}
New-Item -ItemType Directory -Force $staging | Out-Null
$zip = "$staging.zip"
# Sin conversión CRLF: Cloud Build ejecuta bash en Linux.
Invoke-Nativo { git -c core.autocrlf=false archive --format=zip -o $zip $sha }
if ($LASTEXITCODE -ne 0) { throw 'git archive falló.' }
Expand-Archive -Path $zip -DestinationPath $staging
Remove-Item -Force -Confirm:$false $zip

Write-Host "== Cloud Build ($corto, tag $TrafficTag): fotos del bucket privado + verificación + revisión sin tráfico"
Invoke-Nativo {
  gcloud builds submit $staging `
    --project=$Project `
    --region=$Region `
    --config="$staging\cloudbuild.production.yaml" `
    --substitutions="_GIT_SHA=$sha,_TRAFFIC_TAG=$TrafficTag"
}
$codigo = $LASTEXITCODE

if ($staging -like '*\organigrama-backend-release-*') {
  Remove-Item -Recurse -Force -Confirm:$false $staging
}
if ($codigo -ne 0) { throw "Cloud Build falló (código $codigo). No se creó ninguna revisión." }

Write-Host ""
Write-Host "Revisión creada SIN TRÁFICO: organigrama-backend-robusto-$corto (tag $TrafficTag)."
Write-Host "Validar según docs/DEPLOY_PRODUCCION.md (fotos indexadas: 6, salud, 401, dev-login 404) y luego:"
Write-Host "  gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-$corto=100 --region=$Region --project=$Project"
