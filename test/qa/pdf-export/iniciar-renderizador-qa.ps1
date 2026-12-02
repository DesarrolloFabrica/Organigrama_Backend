# QA del exportador PDF (fase 6) · Renderizador independiente en Docker, endurecido.
#
# Mismo aislamiento que se propone para Cloud Run, en lo que Docker local permite:
#   - solo escucha en 127.0.0.1:3040 (nunca expuesto a la red);
#   - sistema de archivos de solo lectura + /tmp en memoria (noexec, 512 MB);
#   - sin capacidades de Linux, sin escalada de privilegios, máx. 256 procesos;
#   - 2 GiB de memoria (sin swap) y 2 CPU;
#   - usuario sin privilegios (`node`), sin credenciales, sin base de datos;
#   - identidad: solo la clave PÚBLICA local (la privada la usa el backend QA y
#     nunca entra al contenedor ni a Git).
#
# Uso (PowerShell):  .\test\qa\pdf-export\iniciar-renderizador-qa.ps1 [-Construir]
param(
  [switch]$Construir,
  [string]$Claves = 'C:\dev\Organigrama\_integracion\qa-pdf-servicio\claves'
)
$ErrorActionPreference = 'Stop'
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$imagen = 'organigrama-renderizador-pdf:fase6'
$nombre = 'organigrama-renderizador-qa'

if (-not (Test-Path (Join-Path $Claves 'publica.pem'))) { throw "Falta $Claves\publica.pem (ver README de QA, fase 6)." }
if ($Construir) { docker build -t $imagen (Join-Path $raiz 'servicios\renderizador-pdf') ; if ($LASTEXITCODE) { throw 'docker build falló' } }

docker rm -f $nombre 2>$null | Out-Null
docker run -d --name $nombre `
  -p 127.0.0.1:3040:8080 `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=512m `
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 `
  --memory 2g --memory-swap 2g --cpus 2 `
  -e RENDER_AUTH_MODO=clave-local `
  -e RENDER_AUTH_AUDIENCIA=http://renderizador-qa.local `
  -e RENDER_AUTH_INVOCADORES=organigrama-backend@qa.local `
  -e RENDER_AUTH_CLAVE_PUBLICA=/claves/publica.pem `
  -e RENDER_PERMITIR_DIAGNOSTICO=true `
  -v "$(Join-Path $Claves 'publica.pem'):/claves/publica.pem:ro" `
  $imagen | Out-Null
if ($LASTEXITCODE) { throw 'docker run falló' }

for ($i = 0; $i -lt 30; $i++) {
  try { $s = Invoke-RestMethod http://127.0.0.1:3040/salud -TimeoutSec 2; Write-Output "Renderizador QA listo: $($s | ConvertTo-Json -Compress)"; exit 0 } catch { Start-Sleep -Milliseconds 500 }
}
docker logs $nombre
throw 'El renderizador no respondió en 15 s.'
