<#
.SYNOPSIS
    Exporta la base de datos PostgreSQL local y las carpetas operativas de data/ para migracion a VPS Linux.

.DESCRIPTION
    Exporta:
      1. Dump de PostgreSQL en formato custom (--format=custom --no-owner --no-acl) -> credit_manager.dump
      2. Archivo tar.gz con unicamente las subcarpetas operativas permitidas de data/:
         uploads, certs, papeleria, public, legajos.
         Excluye cualquier otra subcarpeta no operativa y archivos efimeros (*.lock, .jwt_secret_key, *.db).
      3. Archivo SHA256SUMS.txt compatible con sha256sum -c en Linux.

    Soporta ejecucion con pg_dump.exe local o mediante fallback con docker exec hacia el contenedor db.
#>
[CmdletBinding()]
param(
    [string]$DbHost = "localhost",
    [int]$DbPort = 5433,
    [string]$DbName = "credit_manager",
    [string]$DbUser = "postgres",
    [string]$DbPassword = $env:PGPASSWORD,
    [string]$DataDir = "",
    [string]$OutputDir = "",
    [string]$DockerDbContainer = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if ([string]::IsNullOrWhiteSpace($DataDir)) {
    $DataDir = Join-Path $RepoRoot "data"
}
if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $OutputDir = Join-Path $RepoRoot "migration_export"
}

function Resolve-DbPassword {
    param(
        [string]$ExplicitPassword,
        [string]$EnvFilePath
    )

    if (-not [string]::IsNullOrEmpty($ExplicitPassword)) {
        return $ExplicitPassword
    }

    if (Test-Path -LiteralPath $EnvFilePath -PathType Leaf) {
        foreach ($line in Get-Content -LiteralPath $EnvFilePath -Encoding UTF8) {
            $trimmed = $line.Trim()
            if ($trimmed -eq "" -or $trimmed.StartsWith("#")) {
                continue
            }
            if ($trimmed -match '^(?:export\s+)?DB_PASSWORD\s*=\s*(.*)$') {
                $val = $Matches[1].Trim()
                if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
                    if ($val.Length -ge 2) {
                        $val = $val.Substring(1, $val.Length - 2)
                    }
                }
                if (-not [string]::IsNullOrEmpty($val)) {
                    return $val
                }
            }
        }
    }

    $securePwd = Read-Host -Prompt "Ingrese la contrasena de PostgreSQL para el usuario '$DbUser'" -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
    try {
        return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    }
    finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Find-LocalPgDump {
    $cmd = Get-Command "pg_dump.exe" -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    $cmdNoExt = Get-Command "pg_dump" -ErrorAction SilentlyContinue
    if ($cmdNoExt) {
        return $cmdNoExt.Source
    }

    $pgCandidates = @(Get-ChildItem -Path "C:\Program Files\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending)
    if ($pgCandidates.Count -gt 0) {
        return $pgCandidates[0].FullName
    }
    return $null
}

function Find-DockerDbContainer {
    param([string]$RequestedContainer)

    if (-not [string]::IsNullOrWhiteSpace($RequestedContainer)) {
        return $RequestedContainer.Trim()
    }

    $dockerCmd = Get-Command "docker.exe" -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        $dockerCmd = Get-Command "docker" -ErrorAction SilentlyContinue
    }
    if (-not $dockerCmd) {
        return $null
    }

    $running = @(& $dockerCmd.Source ps --format "{{.Names}}" 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($LASTEXITCODE -ne 0 -or $running.Count -eq 0) {
        return $null
    }

    foreach ($name in $running) {
        if ($name -match '(^|[-_])db([-_]\d+)?$') {
            return $name.Trim()
        }
    }
    return $null
}

Write-Host "=== Credit Manager - Exportacion para Migracion ===" -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $DataDir -PathType Container)) {
    throw "No se encontro el directorio de datos: $DataDir"
}

if (-not (Test-Path -LiteralPath $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}
$ResolvedOutputDir = (Resolve-Path -LiteralPath $OutputDir).Path
$ResolvedDataDir = (Resolve-Path -LiteralPath $DataDir).Path

$EnvPath = Join-Path $RepoRoot ".env"
$ResolvedPassword = Resolve-DbPassword -ExplicitPassword $DbPassword -EnvFilePath $EnvPath
if ([string]::IsNullOrEmpty($ResolvedPassword)) {
    throw "No se pudo obtener la contrasena de PostgreSQL (ni -DbPassword, ni PGPASSWORD, ni DB_PASSWORD en .env, ni entrada manual)."
}

$DumpFilePath = Join-Path $ResolvedOutputDir "credit_manager.dump"
$DataArchivePath = Join-Path $ResolvedOutputDir "data_migration.tar.gz"
$ChecksumsPath = Join-Path $ResolvedOutputDir "SHA256SUMS.txt"

# 1. Exportar base de datos PostgreSQL
$LocalPgDump = Find-LocalPgDump
if ($LocalPgDump -and [string]::IsNullOrWhiteSpace($DockerDbContainer)) {
    Write-Host "[1/3] Exportando PostgreSQL via pg_dump local ($DbHost`:$DbPort/$DbName)..." -ForegroundColor Yellow
    $hadPgPassword = Test-Path Env:PGPASSWORD
    $prevPgPassword = $env:PGPASSWORD
    try {
        $env:PGPASSWORD = $ResolvedPassword
        & $LocalPgDump `
            -h $DbHost `
            -p $DbPort `
            -U $DbUser `
            -d $DbName `
            --format=custom `
            --no-owner `
            --no-acl `
            -f $DumpFilePath
        if ($LASTEXITCODE -ne 0) {
            throw "pg_dump local fallo con codigo de salida $LASTEXITCODE."
        }
    }
    finally {
        if ($hadPgPassword) {
            $env:PGPASSWORD = $prevPgPassword
        }
        else {
            Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
        }
    }
}
else {
    $ContainerName = Find-DockerDbContainer -RequestedContainer $DockerDbContainer
    if ([string]::IsNullOrWhiteSpace($ContainerName)) {
        throw "No se encontro pg_dump.exe local ni un contenedor Docker PostgreSQL activo. Instale PostgreSQL client tools o indique -DockerDbContainer."
    }

    $dockerCmd = Get-Command "docker.exe" -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        $dockerCmd = Get-Command "docker" -ErrorAction Stop
    }

    $InternalPort = 5432
    $ContainerTmpDump = "/tmp/credit_manager.dump"
    Write-Host "[1/3] Exportando PostgreSQL via docker exec en '$ContainerName' (puerto interno $InternalPort/$DbName)..." -ForegroundColor Yellow

    try {
        & $dockerCmd.Source exec `
            -e "PGPASSWORD=$ResolvedPassword" `
            $ContainerName `
            pg_dump -h localhost -p $InternalPort -U $DbUser -d $DbName --format=custom --no-owner --no-acl -f $ContainerTmpDump
        if ($LASTEXITCODE -ne 0) {
            throw "pg_dump dentro del contenedor '$ContainerName' fallo con codigo $LASTEXITCODE."
        }

        & $dockerCmd.Source cp "$($ContainerName):$ContainerTmpDump" $DumpFilePath
        if ($LASTEXITCODE -ne 0) {
            throw "docker cp desde '$ContainerName' hacia '$DumpFilePath' fallo con codigo $LASTEXITCODE."
        }
    }
    finally {
        & $dockerCmd.Source exec $ContainerName rm -f $ContainerTmpDump 2>$null | Out-Null
    }
}

if (-not (Test-Path -LiteralPath $DumpFilePath -PathType Leaf) -or ((Get-Item -LiteralPath $DumpFilePath).Length -le 0)) {
    throw "El dump de base de datos no se genero correctamente o esta vacio: $DumpFilePath"
}

# 2. Empaquetar unicamente carpetas operativas permitidas (lista blanca estricta, sin archivos efimeros)
Write-Host "[2/3] Empaquetando carpetas operativas de '$ResolvedDataDir'..." -ForegroundColor Yellow
$AllowedDirs = @("uploads", "certs", "papeleria", "public", "legajos")
$ExistingDirs = @()

foreach ($dirName in $AllowedDirs) {
    $candidate = Join-Path $ResolvedDataDir $dirName
    if (Test-Path -LiteralPath $candidate -PathType Container) {
        $ExistingDirs += $dirName
    }
    else {
        Write-Host "   - Aviso: subcarpeta opcional no encontrada, se omite: $dirName" -ForegroundColor DarkYellow
    }
}

if ($ExistingDirs.Count -eq 0) {
    throw "No se encontro ninguna de las carpetas permitidas ($($AllowedDirs -join ', ')) dentro de '$ResolvedDataDir'."
}

$TarCmd = Get-Command "tar.exe" -ErrorAction SilentlyContinue
if (-not $TarCmd) {
    $TarCmd = Get-Command "tar" -ErrorAction SilentlyContinue
}
if (-not $TarCmd) {
    throw "No se encontro tar.exe en el sistema para generar $DataArchivePath."
}

if (Test-Path -LiteralPath $DataArchivePath) {
    Remove-Item -LiteralPath $DataArchivePath -Force
}

$TarArgs = @(
    "-czf", $DataArchivePath,
    "-C", $ResolvedDataDir,
    "--exclude=*.lock",
    "--exclude=.jwt_secret_key",
    "--exclude=*.db"
) + $ExistingDirs

& $TarCmd.Source @TarArgs
if ($LASTEXITCODE -ne 0) {
    throw "tar.exe fallo al empaquetar las carpetas ($($ExistingDirs -join ', ')) con codigo $LASTEXITCODE."
}

# Verificacion defensiva: confirmar que todas las entradas pertenezcan exclusivamente a la lista blanca
$TarContents = @(& $TarCmd.Source -tzf $DataArchivePath)
if ($LASTEXITCODE -ne 0) {
    throw "No se pudo verificar el contenido de '$DataArchivePath'."
}
foreach ($entry in $TarContents) {
    $cleanEntry = ($entry -replace '^\.[\\/]', '').Trim()
    if ([string]::IsNullOrWhiteSpace($cleanEntry)) {
        continue
    }
    $topDir = ($cleanEntry -split '[\\/]')[0]
    if ($AllowedDirs -notcontains $topDir) {
        Remove-Item -LiteralPath $DataArchivePath -Force -ErrorAction SilentlyContinue
        throw "Error de seguridad: se detecto una carpeta fuera de la lista blanca ('$topDir') dentro de '$DataArchivePath'. Archivo eliminado."
    }
}

# 3. Generar SHA256SUMS.txt compatible con sha256sum -c
Write-Host "[3/3] Generando SHA256SUMS.txt..." -ForegroundColor Yellow
$DumpHash = (Get-FileHash -LiteralPath $DumpFilePath -Algorithm SHA256).Hash.ToLowerInvariant()
$DataHash = (Get-FileHash -LiteralPath $DataArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()

$ChecksumLines = @(
    "$DumpHash  credit_manager.dump",
    "$DataHash  data_migration.tar.gz"
)
# Escribir en UTF-8 sin BOM y saltos LF para compatibilidad directa con Linux sha256sum -c
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ChecksumsPath, (($ChecksumLines -join "`n") + "`n"), $Utf8NoBom)

Write-Host ""
Write-Host "Exportacion completada exitosamente:" -ForegroundColor Green
Write-Host "  - Dump DB : $DumpFilePath"
Write-Host "  - Datos   : $DataArchivePath (lista blanca operativa: $($ExistingDirs -join ', '))"
Write-Host "  - Hashes  : $ChecksumsPath"
