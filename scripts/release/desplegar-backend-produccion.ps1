<#
.SYNOPSIS
  Procedimiento obligatorio del backend de producción: construye la imagen
  (Cloud Build) y crea revisiones SIN TRÁFICO como operador autorizado.

.DESCRIPTION
  Etapas (-Etapa):

  Construir  1. Verifica que el commit esté publicado en origin.
             2. Valida el inventario de fotografías manuales y las pruebas de release.
             3. Extrae un `git archive` limpio del commit (sin fotos, sin .env).
             4. Cloud Build (cloudbuild.production.yaml) descarga y verifica las fotos,
                construye, comprueba el contenedor final y publica la imagen.
                Cloud Build NO despliega.
             5. Informa el digest registrado por Cloud Build.

  Desplegar  La persona autorizada crea la revisión FINAL sin tráfico:
             - por digest (imagen inmutable), con la cuenta dedicada organigrama-backend@;
             - credenciales desde Secret Manager con versión fijada (nunca valores);
             - conexión privada con el renderizador (PDF_RENDER_*, token de metadatos).
             Antes comprueba P-1, la cuenta dedicada, los secretos y sus lectores.
             Después valida la revisión y que no reciba tráfico (solo nombres).

  Reversion  Crea sin tráfico la revisión de REVERSIÓN: la imagen de la revisión
             productiva anterior (por defecto robusto-06ecd19) con la configuración
             nueva (cuenta dedicada y secretos), sin conexión con el renderizador.
             Volver atrás no reactiva la clave de sesión retirada.

  Completo   Construir + Desplegar.

  -SoloPlan  Muestra los comandos de la etapa sin llamar a gcloud.

  NUNCA mueve tráfico. Ningún valor de secreto aparece en argumentos, archivos ni logs:
  la plantilla del servicio se analiza en memoria y solo se informan nombres.

.EXAMPLE
  .\scripts\release\desplegar-backend-produccion.ps1 -Etapa Construir -Commit <sha>

.EXAMPLE
  .\scripts\release\desplegar-backend-produccion.ps1 -Etapa Desplegar -Commit <sha> `
    -Imagen us-central1-docker.pkg.dev/it-fab-contenido-edu-5/cloud-run-source-deploy/organigrama-backend@sha256:<digest> `
    -TrafficTag pdf-publicacion -VersionSecretoBd 1 -VersionSecretoJwt 1 -VersionSecretoVideo 1

.EXAMPLE
  .\scripts\release\desplegar-backend-produccion.ps1 -Etapa Reversion -TrafficTag reversion-segura `
    -VersionSecretoBd 1 -VersionSecretoJwt 1 -VersionSecretoVideo 1
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Construir', 'Desplegar', 'Reversion', 'Completo')]
  [string]$Etapa,

  [string]$Commit = 'HEAD',

  [ValidatePattern('^$|^[a-z][a-z0-9-]{0,40}$')]
  [string]$TrafficTag = '',

  # Digest que informó la etapa Construir (repositorio@sha256:…). Obligatorio en Desplegar.
  [string]$Imagen = '',

  # Versiones FIJADAS de Secret Manager. 0 en video = el secreto de tickets sigue en texto plano.
  [int]$VersionSecretoBd = 0,
  [int]$VersionSecretoJwt = 0,
  [int]$VersionSecretoVideo = 0,

  [ValidatePattern('^$|^[a-z0-9][a-z0-9-]{0,40}$')]
  [string]$SufijoRevision = '',

  [string]$RevisionOrigenReversion = 'organigrama-backend-robusto-06ecd19',
  [string]$RenderUrl = 'https://organigrama-pdf-renderer-550902908078.us-central1.run.app',

  # Fotos de Google en mayor resolución en el PDF: es la configuración del documento aprobado (fase 8E.2).
  [bool]$VariantesGoogle = $true,

  [switch]$SoloPlan
)

$ErrorActionPreference = 'Stop'
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
$Project = 'it-fab-contenido-edu-5'
$Region = 'us-central1'
$Servicio = 'organigrama-backend'
$Repositorio = "$Region-docker.pkg.dev/$Project/cloud-run-source-deploy/$Servicio"
$CuentaDedicada = "organigrama-backend@$Project.iam.gserviceaccount.com"

# En Windows PowerShell 5.1, lo que un ejecutable escribe en stderr (git y
# gcloud informan progreso por ahí) se vuelve error terminante con 'Stop'.
# Los comandos nativos se evalúan por su código de salida.
function Invoke-Nativo([scriptblock]$Bloque) {
  $previa = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Bloque 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previa }
}

# Ejecuta gcloud y devuelve SOLO stdout, sin mostrarlo (puede contener la
# plantilla del servicio con valores en texto plano: nunca se imprime).
function Invoke-GcloudTexto([string[]]$Argumentos, [switch]$PermitirFallo) {
  $previa = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $salida = & gcloud @Argumentos 2>$null }
  finally { $ErrorActionPreference = $previa }
  if ($LASTEXITCODE -ne 0) {
    if ($PermitirFallo) { return $null }
    throw "gcloud $($Argumentos[0..2] -join ' ') falló (código $LASTEXITCODE)."
  }
  return ($salida -join "`n")
}

# Validaciones y argumentos (scripts/release/despliegue-backend.cjs): reciben JSON
# por stdin y opciones por variable de entorno; responden solo nombres y booleanos.
function Invoke-Herramienta([string]$Comando, $Opciones, [string]$Entrada) {
  $env:DESPLIEGUE_OPCIONES = ($Opciones | ConvertTo-Json -Compress -Depth 8)
  try {
    if ($PSBoundParameters.ContainsKey('Entrada')) { $salida = $Entrada | node $script:Herramienta $Comando }
    else { $salida = node $script:Herramienta $Comando }
  } finally { Remove-Item Env:DESPLIEGUE_OPCIONES -ErrorAction SilentlyContinue }
  if ($LASTEXITCODE -ne 0) { throw "Validación '$Comando' rechazada." }
  return (($salida -join "`n") | ConvertFrom-Json)
}

function Assert-Valido($Resultado, [string]$Que) {
  if (-not $Resultado.ok) {
    foreach ($p in $Resultado.problemas) { Write-Host "  - $p" -ForegroundColor Red }
    throw "${Que}: no superado. No se creó ninguna revisión."
  }
  Write-Host "  OK  $Que"
}

$repo = (git rev-parse --show-toplevel).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Ejecutar dentro del repositorio del backend.' }
Set-Location $repo
$script:Herramienta = Join-Path $repo 'scripts/release/despliegue-backend.cjs'
$fotosEsperadas = @((Get-Content -Raw release-assets/profile-photos.manifest.json | ConvertFrom-Json).photos).Count

Write-Host '== Pruebas del procedimiento de release'
node --test --test-reporter=dot test/release-assets/verify-profile-photos.test.cjs test/release/despliegue-backend.test.cjs test/release/preparar-secretos-backend.test.cjs test/release/cloudbuild-produccion.test.cjs | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Fallan las pruebas del procedimiento de release.' }

function Get-ShaCompleto([string]$Ref) {
  $s = (git rev-parse --verify "$Ref^{commit}").Trim()
  if ($s -notmatch '^[0-9a-f]{40}$') { throw "Commit inválido: $Ref" }
  return $s
}

function Invoke-Construir([string]$Sha) {
  $corto = $Sha.Substring(0, 7)
  Write-Host '== Inventario de fotografías manuales'
  node release-assets/verify-profile-photos.cjs --check-manifest | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Inventario inválido.' }

  if ($SoloPlan) {
    Write-Host "PLAN: git archive de $corto + gcloud builds submit --config=cloudbuild.production.yaml --substitutions=_GIT_SHA=$Sha"
    return "$Repositorio@sha256:$('0' * 64)"
  }

  Invoke-Nativo { git fetch origin --quiet } | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar origin.' }
  if (-not (git branch -r --contains $Sha)) {
    throw "El commit $corto no está publicado en origin. Publicar la rama antes de construir."
  }

  $staging = Join-Path $env:TEMP "organigrama-backend-release-$corto"
  if (Test-Path $staging) {
    if ($staging -notlike '*\organigrama-backend-release-*') { throw "Ruta inesperada: $staging" }
    Remove-Item -Recurse -Force -Confirm:$false $staging
  }
  New-Item -ItemType Directory -Force $staging | Out-Null
  $zip = "$staging.zip"
  # Sin conversión CRLF: Cloud Build ejecuta bash en Linux.
  Invoke-Nativo { git -c core.autocrlf=false archive --format=zip -o $zip $Sha } | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'git archive falló.' }
  Expand-Archive -Path $zip -DestinationPath $staging
  Remove-Item -Force -Confirm:$false $zip

  Write-Host "== Cloud Build ($corto): fotos del bucket privado + verificación + imagen (sin despliegue)"
  $lineas = New-Object System.Collections.Generic.List[string]
  Invoke-Nativo {
    gcloud builds submit $staging `
      --project=$Project `
      --region=$Region `
      --config="$staging\cloudbuild.production.yaml" `
      --substitutions="_GIT_SHA=$Sha"
  } | ForEach-Object { Write-Host $_; $lineas.Add($_) }
  $codigo = $LASTEXITCODE

  if ($staging -like '*\organigrama-backend-release-*') { Remove-Item -Recurse -Force -Confirm:$false $staging }
  if ($codigo -ne 0) { throw "Cloud Build falló (código $codigo). No se publicó ninguna imagen." }

  $id = ($lineas | Select-String -Pattern 'builds/([0-9a-f-]{36})\]' | Select-Object -Last 1).Matches.Groups[1].Value
  if (-not $id) { throw 'No se pudo identificar la compilación.' }
  $digest = Invoke-GcloudTexto @('builds', 'describe', $id, "--project=$Project", "--region=$Region", '--format=value(results.images[0].digest)')
  if ($digest -notmatch '^sha256:[0-9a-f]{64}$') { throw 'Cloud Build no registró el digest de la imagen.' }
  $porEtiqueta = Invoke-GcloudTexto @('artifacts', 'docker', 'images', 'describe', "${Repositorio}:$Sha", "--project=$Project", '--format=value(image_summary.digest)')
  if ($porEtiqueta -ne $digest) { throw 'La etiqueta de la imagen no apunta al digest construido. Detenido.' }

  $img = "$Repositorio@$digest"
  Write-Host ''
  Write-Host "Imagen construida y verificada (compilación $id):"
  Write-Host "  $img"
  return $img
}

function Invoke-Desplegar([string]$Modo, [string]$Img, [string]$CommitCorto, [string]$Sufijo, [string]$Tag) {
  $versiones = @{ bd = $VersionSecretoBd; jwt = $VersionSecretoJwt; video = $VersionSecretoVideo }
  $secretos = @('organigrama-db-password', 'organigrama-auth-jwt-secret')
  if ($VersionSecretoVideo -gt 0) { $secretos += 'organigrama-video-ticket-secret' }
  $versionDe = @{ 'organigrama-db-password' = $VersionSecretoBd; 'organigrama-auth-jwt-secret' = $VersionSecretoJwt; 'organigrama-video-ticket-secret' = $VersionSecretoVideo }
  $sensiblesATrasladar = @('DB_PASSWORD', 'LOGIN_LOGS_DB_PASSWORD', 'AUTH_JWT_SECRET')
  if ($VersionSecretoVideo -gt 0) { $sensiblesATrasladar += 'PERSON_VIDEO_STREAM_TICKET_SECRET' }

  if ($SoloPlan) {
    $retirar = $sensiblesATrasladar
  } else {
    Write-Host "== Comprobaciones previas ($Modo)"
    $cuenta = (Invoke-GcloudTexto @('config', 'get-value', 'account')).Trim()
    if (-not $cuenta -or $cuenta -like '*gserviceaccount.com') { throw 'La cuenta activa de gcloud debe ser una persona autorizada, no una cuenta de servicio.' }
    Write-Host "  OK  operador: $cuenta"

    $pol = Invoke-GcloudTexto @('projects', 'get-iam-policy', $Project, '--format=json')
    Assert-Valido (Invoke-Herramienta 'validar-proyecto' @{} $pol) 'P-1 aplicado y cuenta dedicada sin roles de proyecto'

    $null = Invoke-GcloudTexto @('iam', 'service-accounts', 'describe', $CuentaDedicada, "--project=$Project", '--format=value(email)')
    $polCuenta = Invoke-GcloudTexto @('iam', 'service-accounts', 'get-iam-policy', $CuentaDedicada, "--project=$Project", '--format=json')
    $rc = Invoke-Herramienta 'validar-cuenta' @{} $polCuenta
    Assert-Valido $rc 'Nadie, salvo personas, puede actuar como la cuenta dedicada'

    foreach ($s in $secretos) {
      $v = $versionDe[$s]
      $estado = (Invoke-GcloudTexto @('secrets', 'versions', 'describe', "$v", "--secret=$s", "--project=$Project", '--format=value(state)')).Trim()
      if ($estado -ne 'ENABLED') { throw "La versión $v de $s no está habilitada ($estado)." }
      $polSecreto = Invoke-GcloudTexto @('secrets', 'get-iam-policy', $s, "--project=$Project", '--format=json')
      Assert-Valido (Invoke-Herramienta 'validar-secreto' @{} $polSecreto) "$s v${v}: habilitado y legible solo por la cuenta dedicada"
    }

    $d = (Invoke-GcloudTexto @('artifacts', 'docker', 'images', 'describe', $Img, "--project=$Project", '--format=value(image_summary.digest)')).Trim()
    if (-not $d -or $Img -notlike "*@$d") { throw 'La imagen indicada no existe en el repositorio.' }
    Write-Host '  OK  imagen presente en Artifact Registry'

    $plantilla = Invoke-GcloudTexto @('run', 'services', 'describe', $Servicio, "--project=$Project", "--region=$Region", '--format=json')
    $a = Invoke-Herramienta 'analizar-plantilla' $null $plantilla
    Remove-Variable plantilla
    if ($Modo -eq 'final' -and ($a.salidaVpc -ne 'all-traffic' -or -not $a.conector)) {
      throw 'La salida del backend no pasa toda por el conector VPC: el renderizador (ingreso interno) no sería alcanzable.'
    }
    Write-Host "  OK  plantilla actual: $(@($a.sensiblesEnTextoPlano).Count) variables sensibles en texto plano que pasan a secretos; salida VPC $($a.salidaVpc)"
    $retirar = @($a.sensiblesEnTextoPlano)
  }

  $op = @{
    modo = $Modo; imagen = $Img; tag = $Tag; sufijo = $Sufijo; commitCorto = $CommitCorto
    cuenta = $CuentaDedicada; versiones = $versiones; retirarLiterales = @($retirar)
    renderUrl = $RenderUrl; variantesGoogle = $VariantesGoogle
  }
  [string[]]$argumentos = Invoke-Herramienta 'argumentos' $op
  Write-Host ''
  Write-Host '== Comando (solo nombres de secretos y versiones; ningún valor):'
  Write-Host "  gcloud $($argumentos -join ' ')"
  if ($VersionSecretoVideo -eq 0) { Write-Host '  AVISO: PERSON_VIDEO_STREAM_TICKET_SECRET sigue en texto plano (-VersionSecretoVideo 0).' -ForegroundColor Yellow }
  if ($SoloPlan) { Write-Host '  (SoloPlan: no se ejecutó)'; return }

  Invoke-Nativo { gcloud @argumentos } | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) { throw "gcloud run deploy falló (código $LASTEXITCODE). Si falló antes de crear la revisión, nada cambió." }

  $nombre = "$Servicio-$Sufijo"
  Write-Host "== Verificación de $nombre"
  $rev = Invoke-GcloudTexto @('run', 'revisions', 'describe', $nombre, "--project=$Project", "--region=$Region", '--format=json')
  $esperado = @{ modo = $Modo; imagen = $Img; cuenta = $CuentaDedicada; versiones = $versiones; renderUrl = $RenderUrl; variantesGoogle = $VariantesGoogle }
  $r = Invoke-Herramienta 'validar-revision' $esperado $rev
  Remove-Variable rev
  $r.resumen.secretos | ForEach-Object { Write-Host "      $_" }
  $r.resumen.variablesPdf | ForEach-Object { Write-Host "      $_" }
  Assert-Valido $r 'Revisión: cuenta dedicada, imagen, secretos fijados, nada sensible en texto plano'
  $svc = Invoke-GcloudTexto @('run', 'services', 'describe', $Servicio, "--project=$Project", "--region=$Region", '--format=json')
  $t = Invoke-Herramienta 'validar-trafico' @{ revision = $nombre } $svc
  Remove-Variable svc
  Assert-Valido $t "Sin tráfico (etiqueta $($t.etiquetas -join ','))"

  Write-Host ''
  Write-Host "Revisión creada SIN TRÁFICO: $nombre  →  https://$Tag---organigrama-backend-smazwcaz4a-uc.a.run.app"
  Write-Host "Validar: log de arranque 'Fotos locales indexadas: $fotosEsperadas', salud 200, datos 401, dev-login 404."
  Write-Host 'El tráfico se mueve SOLO con autorización, siguiendo la secuencia de publicación.'
}

switch ($Etapa) {
  'Construir' {
    $sha = Get-ShaCompleto $Commit
    $null = Invoke-Construir $sha
    Write-Host "Siguiente: -Etapa Desplegar -Commit $($sha.Substring(0,7)) -Imagen <digest anterior> -TrafficTag <tag> -VersionSecretoBd N -VersionSecretoJwt N [-VersionSecretoVideo N]"
  }
  { $_ -in 'Desplegar', 'Completo' } {
    if (-not $TrafficTag) { throw 'Indicar -TrafficTag.' }
    $sha = Get-ShaCompleto $Commit
    $corto = $sha.Substring(0, 7)
    if ($Etapa -eq 'Completo') { $Imagen = Invoke-Construir $sha }
    elseif (-not $Imagen) { throw 'Indicar -Imagen con el digest que informó la etapa Construir.' }
    if (-not $SoloPlan -and $Etapa -eq 'Desplegar') {
      # La etiqueta :<sha> la puede mover quien escriba en el repositorio: se exige que coincida con el digest indicado.
      $porEtiqueta = Invoke-GcloudTexto @('artifacts', 'docker', 'images', 'describe', "${Repositorio}:$sha", "--project=$Project", '--format=value(image_summary.digest)')
      if ($Imagen -notlike "*@$porEtiqueta") { throw "La imagen indicada no es la construida para $corto. Detenido." }
    }
    $sufijo = if ($SufijoRevision) { $SufijoRevision } else { "robusto-$corto" }
    Invoke-Desplegar 'final' $Imagen $corto $sufijo $TrafficTag
  }
  'Reversion' {
    $tag = if ($TrafficTag) { $TrafficTag } else { 'reversion-segura' }
    if ($RevisionOrigenReversion -notmatch '^organigrama-backend-robusto-([0-9a-f]{7})$') { throw 'La revisión de origen debe ser organigrama-backend-robusto-<sha7>.' }
    $corto = $Matches[1]
    if ($SoloPlan) {
      if (-not $Imagen) { $Imagen = "$Repositorio@sha256:$('0' * 64)" }
    } else {
      $d = (Invoke-GcloudTexto @('run', 'revisions', 'describe', $RevisionOrigenReversion, "--project=$Project", "--region=$Region", '--format=value(status.imageDigest)')).Trim()
      if ($d -notmatch '@sha256:[0-9a-f]{64}$') { throw "No se obtuvo la imagen de $RevisionOrigenReversion." }
      $Imagen = $d
      Write-Host "Imagen de $RevisionOrigenReversion`: $Imagen"
    }
    $sufijo = if ($SufijoRevision) { $SufijoRevision } else { "robusto-$corto-segura" }
    Invoke-Desplegar 'reversion' $Imagen $corto $sufijo $tag
  }
}
