param(
    [Parameter(Mandatory = $true, HelpMessage = "Codigo del subdominio privado de la terminal (ej. t-01)")]
    [string]$Subdomain,
    [string]$Domain = "creditmanager.com.ar"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$fullOrigin = "https://$Subdomain.$Domain"
Write-Host "=== Preparando Notebook como servidor para $fullOrigin ===" -ForegroundColor Cyan

# 1. Actualizar .env en UTF-8 sin BOM (preservando secretos existentes)
$envPath = Join-Path $repoRoot ".env"
if (-not (Test-Path $envPath)) {
    throw "No se encontro el archivo .env en $repoRoot"
}

$lines = [System.IO.File]::ReadAllLines($envPath)
$hasEnv = $false
$hasOrigins = $false
$newOrigins = "API_ALLOWED_ORIGINS=[`"http://localhost`",`"http://127.0.0.1`",`"http://localhost:5173`",`"http://127.0.0.1:5173`",`"$fullOrigin`"]"

$updated = New-Object System.Collections.Generic.List[string]
foreach ($line in $lines) {
    if ($line -match '^\s*ENV=') {
        $updated.Add("ENV=production")
        $hasEnv = $true
    } elseif ($line -match '^\s*API_ALLOWED_ORIGINS=') {
        $updated.Add($newOrigins)
        $hasOrigins = $true
    } else {
        $updated.Add($line)
    }
}

if (-not $hasEnv) {
    $updated.Insert(0, "ENV=production")
}
if (-not $hasOrigins) {
    $updated.Add($newOrigins)
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envPath, $updated, $utf8NoBom)
Write-Host "[OK] .env actualizado (ENV=production y CORS habilitado para $fullOrigin)" -ForegroundColor Green

# 2. Evitar que la notebook entre en suspension mientras este enchufada al cargador
try {
    powercfg /change standby-timeout-ac 0 | Out-Null
    Write-Host "[OK] Suspension automatica desactivada cuando la notebook esta enchufada." -ForegroundColor Green
} catch {
    Write-Host "[AVISO] No se pudo ajustar el plan de energia automaticamente." -ForegroundColor Yellow
}

# 3. Instalar cloudflared si no esta instalado
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
    Write-Host "Instalando Cloudflare Tunnel (cloudflared) con winget..." -ForegroundColor Cyan
    winget install --id Cloudflare.cloudflared --accept-package-agreements --accept-source-agreements -e
} else {
    Write-Host "[OK] cloudflared ya esta instalado." -ForegroundColor Green
}

# 4. Levantar stack de produccion en Docker (Nginx en puerto 80 + Gunicorn + misma BD postgres_data)
Write-Host "Construyendo y levantando contenedores de produccion en puerto 80..." -ForegroundColor Cyan
docker compose -f docker-compose.yml up -d --build

Write-Host ""
Write-Host "=== Stack local listo en http://localhost:80 ===" -ForegroundColor Green
Write-Host "Ahora ejecuta el comando 'cloudflared.exe service install <TOKEN>' en PowerShell como Administrador." -ForegroundColor Yellow
