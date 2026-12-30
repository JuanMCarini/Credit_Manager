"""
Black-box acceptance and regression tests for Production Stealth Deployment,
Migration/Backup scripts, Spanish Deploy Guide, and Local Windows Dev intactness.
"""

from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent


def _parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        assert "=" in line, f"Línea inválida en {path.name}: {raw_line}"
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and ((val[0] == val[-1] == '"') or (val[0] == val[-1] == "'")):
            val = val[1:-1]
        values[key] = val
    return values


def _check_nginx_syntax(conf_text: str) -> list[tuple[int, str]]:
    """
    Tokenizador/validador estructural de nginx.conf.
    Verifica balance de llaves {}, comillas cerradas, terminación de directivas (;/}/)
    y retorna una lista de (profundidad_de_bloque, texto_directiva).
    """
    depth = 0
    in_quote: str | None = None
    escape = False
    current_stmt: list[str] = []
    statements: list[tuple[int, str]] = []

    i = 0
    n = len(conf_text)
    while i < n:
        ch = conf_text[i]
        if in_quote is not None:
            current_stmt.append(ch)
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == in_quote:
                in_quote = None
            i += 1
            continue

        if ch == "#":
            while i < n and conf_text[i] != "\n":
                i += 1
            continue

        if ch in ('"', "'"):
            in_quote = ch
            current_stmt.append(ch)
        elif ch == "{":
            stmt = "".join(current_stmt).strip()
            assert stmt, "Bloque '{' inesperado sin cabecera de bloque en nginx.conf"
            statements.append((depth, stmt + " {"))
            current_stmt.clear()
            depth += 1
        elif ch == "}":
            leftover = "".join(current_stmt).strip()
            assert not leftover, f"Directiva sin ';' antes de '}}' en nginx.conf: {leftover!r}"
            depth -= 1
            assert depth >= 0, "Llave '}' de cierre desbalanceada en nginx.conf"
            current_stmt.clear()
        elif ch == ";":
            stmt = "".join(current_stmt).strip()
            assert stmt, "Punto y coma ';' vacío inesperado en nginx.conf"
            statements.append((depth, stmt + ";"))
            current_stmt.clear()
        else:
            current_stmt.append(ch)
        i += 1

    assert in_quote is None, f"Comilla {in_quote} sin cerrar en nginx.conf"
    assert depth == 0, f"Llaves '{{}}' desbalanceadas en nginx.conf (depth={depth})"
    trailing = "".join(current_stmt).strip()
    assert not trailing, f"Texto sin ';' al final de nginx.conf: {trailing!r}"
    return statements


class _MetaRobotsParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_head = False
        self.head_meta_robots: list[str] = []

    def handle_starttag(self, tag, attrs):
        tag_lower = tag.lower()
        if tag_lower == "head":
            self.in_head = True
        elif tag_lower == "meta" and self.in_head:
            attr_map = {k.lower(): (v or "") for k, v in attrs}
            if attr_map.get("name", "").strip().lower() == "robots":
                self.head_meta_robots.append(attr_map.get("content", "").strip().lower())

    def handle_endtag(self, tag):
        if tag.lower() == "head":
            self.in_head = False


# =====================================================================
# 1. Producción Compose & .env.prod.example & Ignores
# =====================================================================

def test_production_compose_and_env_example_contracts():
    compose_path = REPO_ROOT / "docker-compose.prod.yml"
    env_example_path = REPO_ROOT / ".env.prod.example"

    assert compose_path.is_file(), "Falta docker-compose.prod.yml"
    assert env_example_path.is_file(), "Falta .env.prod.example"

    compose_raw = compose_path.read_text(encoding="utf-8")
    compose_data = yaml.safe_load(compose_raw)
    assert isinstance(compose_data, dict)
    assert "version" not in compose_data, "docker-compose.prod.yml no debe usar atributo obsoleto 'version'"

    services = compose_data.get("services", {})
    assert {"db", "backend", "frontend", "stealth-catchall"}.issubset(services.keys())

    # Sin container_name fijo ni volumen con name fijo
    for svc_name, svc in services.items():
        assert "container_name" not in svc, f"El servicio '{svc_name}' no debe tener container_name fijo"
        assert "no-new-privileges:true" in svc.get("security_opt", [])

    volumes = compose_data.get("volumes", {})
    assert "postgres_data" in volumes
    if isinstance(volumes["postgres_data"], dict):
        assert "name" not in volumes["postgres_data"], "postgres_data no debe fijar name:"

    # Redes: dokploy-network external + red interna aislada
    networks = compose_data.get("networks", {})
    assert networks.get("dokploy-network", {}).get("external") is True
    assert "internal" in networks
    assert not networks["internal"].get("external", False)

    # Aislamiento de red y sin puertos publicados al host
    for isolated_svc in ("db", "backend"):
        svc_nets = services[isolated_svc].get("networks", [])
        assert "internal" in svc_nets
        assert "dokploy-network" not in svc_nets
        assert "ports" not in services[isolated_svc]

    frontend_nets = services["frontend"].get("networks", [])
    assert "internal" in frontend_nets and "dokploy-network" in frontend_nets
    assert "ports" not in services["frontend"]

    # Backend env & volumen de datos
    backend_env = services["backend"].get("environment", {})
    if isinstance(backend_env, list):
        backend_env = dict(item.split("=", 1) for item in backend_env if "=" in item)
    assert "${ENV:-production}" in str(backend_env.get("ENV", "")) or backend_env.get("ENV") == "production"
    assert backend_env.get("DB_HOST") == "db"
    assert str(backend_env.get("DB_PORT")) == "5432"
    backend_vols = " ".join(str(v) for v in services["backend"].get("volumes", []))
    assert ":/app/data" in backend_vols

    # Traefik labels parametrizadas por TERMINAL_ID y wildcard *.creditmanager.com.ar
    fe_labels_text = "\n".join(str(x) for x in services["frontend"].get("labels", []))
    assert "traefik.enable=true" in fe_labels_text
    assert "traefik.docker.network=dokploy-network" in fe_labels_text
    assert "${TERMINAL_ID" in fe_labels_text
    assert "${TERMINAL_SUBDOMAIN" in fe_labels_text
    assert "creditmanager.com.ar" in fe_labels_text
    assert "*.${APP_DOMAIN" in fe_labels_text or "*.creditmanager.com.ar" in fe_labels_text
    assert "certresolver" in fe_labels_text
    assert "loadbalancer.server.port=80" in fe_labels_text

    # Catch-all 404 con perfil catchall
    catchall = services["stealth-catchall"]
    assert "catchall" in catchall.get("profiles", [])
    assert "dokploy-network" in catchall.get("networks", [])
    catchall_text = yaml.dump(catchall)
    assert "return 404" in catchall_text
    assert "X-Robots-Tag" in catchall_text
    assert "stealth-catchall" in catchall_text
    assert "HostRegexp" in catchall_text
    assert "$$" in compose_raw, "HostRegexp debe escapar $ como $$ en docker-compose.prod.yml"

    # .env.prod.example checks
    env_vals = _parse_env_file(env_example_path)
    assert env_vals.get("ENV") == "production"
    assert int(env_vals["API_MAX_SINGLE_FILE_MB"]) > 100
    origins = json.loads(env_vals["API_ALLOWED_ORIGINS"])
    assert isinstance(origins, list) and len(origins) >= 1
    assert all(isinstance(o, str) and o.startswith("https://") for o in origins)
    assert env_vals.get("APP_DOMAIN") == "creditmanager.com.ar"
    for req_key in ("COMPOSE_PROJECT_NAME", "TERMINAL_ID", "TERMINAL_SUBDOMAIN", "TERMINAL_DATA_DIR"):
        assert env_vals.get(req_key), f"Falta {req_key} en .env.prod.example"

    # Sin secretos reales en .env.prod.example
    for secret_key in (
        "API_SECRET_KEY",
        "DB_PASSWORD",
        "INITIAL_ADMIN_PASSWORD",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
    ):
        if secret_key in env_vals and env_vals[secret_key]:
            val_upper = env_vals[secret_key].upper()
            assert (
                "<" in env_vals[secret_key]
                or "CAMBIAR" in val_upper
                or "GENERAR" in val_upper
                or "REEMPLAZAR" in val_upper
                or "PLACEHOLDER" in val_upper
                or "TU_" in val_upper
            ), f"{secret_key} en .env.prod.example parece contener un valor real y no un placeholder"

    # Validación con docker-compose.exe (config -q y valores interpolados)
    dc_bin = shutil.which("docker-compose.exe") or shutil.which("docker-compose")
    assert dc_bin, "docker-compose.exe debe estar disponible para validar Compose"
    for extra_args in ([], ["--profile", "catchall"]):
        res = subprocess.run(
            [dc_bin, "--env-file", str(env_example_path), *extra_args, "-f", str(compose_path), "config"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, f"docker-compose config falló ({extra_args}): {res.stderr}"
        rendered = yaml.safe_load(res.stdout)
        rendered_be_env = rendered["services"]["backend"]["environment"]
        assert int(rendered_be_env["API_MAX_SINGLE_FILE_MB"]) > 100
        parsed_origins = json.loads(rendered_be_env["API_ALLOWED_ORIGINS"])
        assert isinstance(parsed_origins, list) and len(parsed_origins) >= 1

    # .gitignore y .dockerignore permiten !.env.prod.example
    for ignore_name in (".gitignore", ".dockerignore"):
        lines = [ln.strip() for ln in (REPO_ROOT / ignore_name).read_text(encoding="utf-8").splitlines()]
        assert "!.env.prod.example" in lines, f"{ignore_name} debe incluir !.env.prod.example"


# =====================================================================
# 2. Frontend Nginx, robots.txt e index.html
# =====================================================================

def test_frontend_anti_indexing_and_nginx_contracts():
    nginx_path = REPO_ROOT / "frontend" / "nginx.conf"
    robots_path = REPO_ROOT / "frontend" / "public" / "robots.txt"
    index_path = REPO_ROOT / "frontend" / "index.html"

    assert nginx_path.is_file()
    assert robots_path.is_file()
    assert index_path.is_file()

    nginx_text = nginx_path.read_text(encoding="utf-8")
    stmts = _check_nginx_syntax(nginx_text)

    assert any(depth == 0 and s.startswith("server ") for depth, s in stmts), "Falta bloque server {}"

    # X-Robots-Tag a nivel server (depth == 1) y NINGÚN add_header dentro de location (depth >= 2)
    server_level_robots = [
        s for depth, s in stmts
        if depth == 1 and "add_header" in s and "X-Robots-Tag" in s
    ]
    assert server_level_robots, "Falta add_header X-Robots-Tag a nivel server en frontend/nginx.conf"
    for line in server_level_robots:
        for token in ("noindex", "nofollow", "noarchive", "nosnippet", "always"):
            assert token in line, f"Falta '{token}' en X-Robots-Tag: {line}"

    nested_add_headers = [
        s for depth, s in stmts
        if depth >= 2 and s.lstrip().startswith("add_header ")
    ]
    assert nested_add_headers == [], (
        f"No debe haber add_header dentro de bloques location (rompe herencia): {nested_add_headers}"
    )

    # Límites para subidas >100 MB y cabeceras existentes
    assert "client_max_body_size 10G;" in nginx_text
    assert "proxy_request_buffering off;" in nginx_text
    for expected in (
        "server_tokens off;",
        "Strict-Transport-Security",
        "Permissions-Policy",
        "Content-Security-Policy",
    ):
        assert expected in nginx_text

    # robots.txt cerrado
    robots_lines = [ln.strip() for ln in robots_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    assert "User-agent: *" in robots_lines
    assert "Disallow: /" in robots_lines
    assert not any(ln.lower().startswith("allow:") for ln in robots_lines)

    # index.html meta robots
    parser = _MetaRobotsParser()
    parser.feed(index_path.read_text(encoding="utf-8"))
    assert any("noindex" in c and "nofollow" in c for c in parser.head_meta_robots), (
        f"Falta <meta name='robots' content='noindex, nofollow'> en <head> de frontend/index.html: {parser.head_meta_robots}"
    )


# =====================================================================
# 3. Backend ENV=production Stealth en subproceso aislado (ASGI directo)
# =====================================================================

_ASGI_PROBE_SCRIPT = r"""
import asyncio
import json
from src.api.main import app

async def call_asgi(path: str):
    events = []
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "https",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": [],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
    }
    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}
    async def send(msg):
        events.append(msg)
    await app(scope, receive, send)
    start = next(e for e in events if e["type"] == "http.response.start")
    headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in start.get("headers", [])}
    return start["status"], headers

async def main():
    results = {}
    for path in ("/docs", "/redoc", "/openapi.json", "/api/v1/health"):
        status, headers = await call_asgi(path)
        results[path] = {"status": status, "x_robots_tag": headers.get("x-robots-tag", "")}
    print(json.dumps({
        "docs_url": app.docs_url,
        "redoc_url": app.redoc_url,
        "openapi_url": app.openapi_url,
        "routes": results,
    }))

asyncio.run(main())
"""


def _probe_backend_in_subprocess(env_mode: str) -> dict:
    env = os.environ.copy()
    env["ENV"] = env_mode
    env["API_ENV"] = env_mode
    env["API_SECRET_KEY"] = "test_prod_stealth_secret_key_minimum_32_characters_987654"
    env["API_ALLOWED_ORIGINS"] = '["https://t-01.creditmanager.com.ar"]'
    res = subprocess.run(
        [sys.executable, "-c", _ASGI_PROBE_SCRIPT],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"Subproceso backend ({env_mode}) falló:\n{res.stderr}\n{res.stdout}"
    return json.loads(res.stdout.strip().splitlines()[-1])


def test_backend_production_stealth_and_dev_mode_preserved():
    prod = _probe_backend_in_subprocess("production")
    assert prod["docs_url"] is None
    assert prod["redoc_url"] is None
    assert prod["openapi_url"] is None
    assert prod["routes"]["/docs"]["status"] == 404
    assert prod["routes"]["/redoc"]["status"] == 404
    assert prod["routes"]["/openapi.json"]["status"] == 404
    assert prod["routes"]["/api/v1/health"]["status"] == 200
    assert prod["routes"]["/api/v1/health"]["x_robots_tag"] == "noindex, nofollow, noarchive, nosnippet"

    dev = _probe_backend_in_subprocess("development")
    assert dev["docs_url"] == "/docs"
    assert dev["redoc_url"] == "/redoc"
    assert dev["openapi_url"] == "/openapi.json"
    assert dev["routes"]["/docs"]["status"] == 200
    assert dev["routes"]["/openapi.json"]["status"] == 200


# =====================================================================
# 4. Scripts de Migración y Backup (PowerShell + POSIX Shell)
# =====================================================================

def test_export_migration_ps1_ast_and_contracts():
    ps_script = REPO_ROOT / "scripts" / "export_migration.ps1"
    assert ps_script.is_file(), "Falta scripts/export_migration.ps1"

    ps_bin = shutil.which("powershell.exe") or shutil.which("powershell")
    assert ps_bin, "powershell.exe requerido para validar AST de export_migration.ps1"

    ast_cmd = (
        f"$errors = $null; $tokens = $null; "
        f"[void][System.Management.Automation.Language.Parser]::ParseFile('{ps_script}', [ref]$tokens, [ref]$errors); "
        f"if ($errors -and $errors.Count -gt 0) {{ $errors | ForEach-Object {{ Write-Error $_.Message }}; exit 1 }}"
    )
    res = subprocess.run([ps_bin, "-NoProfile", "-Command", ast_cmd], capture_output=True, text=True, check=False)
    assert res.returncode == 0, f"Errores de sintaxis PowerShell en export_migration.ps1:\n{res.stderr}"

    content = ps_script.read_text(encoding="utf-8")
    for expected_default in ("localhost", "5433", "credit_manager"):
        assert expected_default in content
    for allowed_dir in ("uploads", "certs", "papeleria", "public", "legajos"):
        assert allowed_dir in content
    assert "$AllowedDirs -notcontains" in content, "Debe validar defensivamente contra la lista blanca operativa"
    assert "5432" in content, "Fallback docker exec debe usar el puerto interno 5432"
    assert "docker cp" in content, "Fallback docker exec debe copiar el dump binario con docker cp (sin redirección >)"


def test_export_migration_ps1_single_pg_dump_strict_mode_regression(tmp_path):
    """Regresión Bug #1: Find-LocalPgDump bajo Set-StrictMode -Version Latest con un único pg_dump.exe."""
    ps_script = REPO_ROOT / "scripts" / "export_migration.ps1"
    ps_bin = shutil.which("powershell.exe") or shutil.which("powershell")
    assert ps_bin

    # Directorio temporal simulando un único C:\Program Files\PostgreSQL\15\bin\pg_dump.exe
    single_pg = tmp_path / "15" / "bin" / "pg_dump.exe"
    single_pg.parent.mkdir(parents=True)
    single_pg.write_bytes(b"")

    empty_root = tmp_path / "empty"
    empty_root.mkdir()

    # Extrae la función Find-LocalPgDump del AST real y sustituye únicamente la ruta de búsqueda
    # y Get-Command para ejercitar la rama Get-ChildItem con un FileInfo escalar bajo StrictMode.
    ps_probe = f"""
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile('{ps_script}', [ref]$tokens, [ref]$errors)
if ($errors -and $errors.Count -gt 0) {{ throw "AST errors" }}
$fnAst = $ast.FindAll({{ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Find-LocalPgDump' }}, $true) | Select-Object -First 1
if (-not $fnAst) {{ throw "No se encontró Find-LocalPgDump en export_migration.ps1" }}
$fnText = $fnAst.Extent.Text

function Get-Command {{ param([string]$Name, $ErrorAction) return $null }}

$fnSingle = $fnText.Replace('C:\\Program Files\\PostgreSQL\\*\\bin\\pg_dump.exe', '{tmp_path}\\*\\bin\\pg_dump.exe')
Invoke-Expression $fnSingle
$resSingle = Find-LocalPgDump
if ($resSingle -ne '{single_pg}') {{ throw "Esperado '{single_pg}', obtenido '$resSingle'" }}

$fnEmpty = $fnText.Replace('C:\\Program Files\\PostgreSQL\\*\\bin\\pg_dump.exe', '{empty_root}\\*\\bin\\pg_dump.exe')
Invoke-Expression $fnEmpty
$resEmpty = Find-LocalPgDump
if ($null -ne $resEmpty) {{ throw "Esperado null en directorio vacío, obtenido '$resEmpty'" }}
Write-Output $resSingle
"""
    res = subprocess.run(
        [ps_bin, "-NoProfile", "-Command", ps_probe],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    assert res.returncode == 0, (
        f"Find-LocalPgDump falló bajo Set-StrictMode con un único pg_dump.exe:\n{res.stderr}\n{res.stdout}"
    )
    assert str(single_pg) in res.stdout


@pytest.mark.parametrize("script_name", ["import_migration.sh", "backup_data_r2.sh"])
def test_shell_scripts_lf_posix_and_syntax(script_name: str):
    script_path = REPO_ROOT / "scripts" / script_name
    assert script_path.is_file(), f"Falta scripts/{script_name}"

    raw_bytes = script_path.read_bytes()
    assert b"\r\n" not in raw_bytes, f"scripts/{script_name} debe usar finales de línea LF (no CRLF)"
    text = raw_bytes.decode("utf-8")
    first_line = text.splitlines()[0]
    assert first_line in ("#!/usr/bin/env bash", "#!/bin/bash", "#!/bin/sh")

    # Validar portabilidad POSIX básica (sin [[ ... ]] ni declare -a)
    assert "[[" not in text and "]]" not in text, f"Evitar '[[' en {script_name} para compatibilidad sh/bash"
    assert not re.search(r"\bdeclare\s+-[aA]", text), f"Evitar arrays declare -a en {script_name}"

    # Si un shell POSIX operativo está accesible fuera de bloqueo de sandbox, ejecutar -n
    for shell_name in ("bash", "sh"):
        shell_bin = shutil.which(shell_name)
        if not shell_bin:
            continue
        probe = subprocess.run(
            [shell_bin, "-c", "exit 0"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if probe.returncode == 0:
            chk = subprocess.run(
                [shell_bin, "-n", str(script_path)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            assert chk.returncode == 0, f"{shell_name} -n falló en {script_name}: {chk.stderr}"


def test_import_and_backup_scripts_functional_contracts():
    import_text = (REPO_ROOT / "scripts" / "import_migration.sh").read_text(encoding="utf-8")
    assert "10001:10001" in import_text
    assert "chmod 750" in import_text
    assert "certs/arca" in import_text
    assert "pg_restore" in import_text
    for allowed_dir in ("uploads", "certs", "papeleria", "public", "legajos"):
        assert allowed_dir in import_text

    backup_text = (REPO_ROOT / "scripts" / "backup_data_r2.sh").read_text(encoding="utf-8")
    for allowed_dir in ("uploads", "certs", "papeleria", "public", "legajos"):
        assert allowed_dir in backup_text
    assert "r2.cloudflarestorage.com" in backup_text or "R2_ENDPOINT_URL" in backup_text
    assert "rclone" in backup_text or "aws" in backup_text
    assert "sync" in backup_text


def test_no_client_company_identifiers_leaked_in_repo_files():
    """Garantiza que los scripts, configs de producción y guía permanezcan genéricos sin nombres/subdominios de clientes."""
    checked_paths = [
        REPO_ROOT / "docker-compose.prod.yml",
        REPO_ROOT / ".env.prod.example",
        REPO_ROOT / "docs" / "DEPLOY_GUIDE.md",
        REPO_ROOT / "scripts" / "activar_notebook_online.ps1",
        REPO_ROOT / "scripts" / "export_migration.ps1",
        REPO_ROOT / "scripts" / "import_migration.sh",
        REPO_ROOT / "scripts" / "backup_data_r2.sh",
    ]
    for path in checked_paths:
        lower_text = path.read_text(encoding="utf-8").lower()
        assert "neocredit" not in lower_text, f"Identificador de empresa cliente filtrado en {path.name}"
        assert "nct-web" not in lower_text, f"Subdominio privado de cliente filtrado en {path.name}"


# =====================================================================
# 5. Guía Operativa en Español (docs/DEPLOY_GUIDE.md)
# =====================================================================

def test_deploy_guide_exists_in_spanish_and_covers_all_8_stages():
    guide_path = REPO_ROOT / "docs" / "DEPLOY_GUIDE.md"
    assert guide_path.is_file(), "Falta docs/DEPLOY_GUIDE.md"

    text = guide_path.read_text(encoding="utf-8")
    assert len(text) > 3000, "docs/DEPLOY_GUIDE.md es demasiado breve para cubrir las 8 etapas"

    # Marcadores en español
    text_lower = text.lower()
    for spanish_word in ("paso", "configuración", "despliegue", "migración", "respaldo", "terminal"):
        assert spanish_word in text_lower or spanish_word.replace("ó", "o") in text_lower

    # Cobertura de las 8 etapas de R3
    required_markers = [
        # 1. NIC.ar
        "NIC.ar",
        "Clave Fiscal",
        "creditmanager.com.ar",
        # 2. Cloudflare DNS + R2 + DNS-01
        "Cloudflare",
        "nube gris",
        "R2",
        "DNS-01",
        # 3. Hetzner VPS + Firewall
        "Hetzner",
        "Ashburn",
        "Ubuntu 24.04",
        "80 GB",
        "3000",
        # 4. Dokploy + ops-xxxx + Wildcard SSL
        "Dokploy",
        "ops-",
        "*.creditmanager.com.ar",
        # 5. Repo privado + compose prod
        "JuanMCarini/Credit_Manager",
        "docker-compose.prod.yml",
        ".env.prod.example",
        # 6. Migración inicial
        "localhost:5433",
        "export_migration.ps1",
        "import_migration.sh",
        # 7. Backups diarios R2
        "backup_data_r2.sh",
        "cron",
        # 8. Alta de segunda empresa/terminal aislada
        "t-",
        "5 minutos",
    ]
    missing = [m for m in required_markers if m.lower() not in text_lower]
    assert missing == [], f"Faltan referencias clave en docs/DEPLOY_GUIDE.md: {missing}"


def test_deploy_guide_docker_ps_no_repeated_name_filter_regression():
    """Regresión Bug #2: docker ps no debe repetir --filter 'name=...' y debe usar --format '{{.Names}}'."""
    text = (REPO_ROOT / "docs" / "DEPLOY_GUIDE.md").read_text(encoding="utf-8")
    lines = text.splitlines()

    for lineno, line in enumerate(lines, start=1):
        if "docker ps" in line:
            name_filters = re.findall(r'--filter\s+["\']?name=', line)
            assert len(name_filters) <= 1, (
                f"Línea {lineno} de docs/DEPLOY_GUIDE.md repite --filter 'name=' en docker ps: {line}"
            )

    backend_lines = [ln for ln in lines if "BACKEND_CONTAINER=" in ln]
    db_lines = [ln for ln in lines if "DB_CONTAINER=" in ln]
    assert backend_lines, "Falta asignación BACKEND_CONTAINER= en docs/DEPLOY_GUIDE.md"
    assert db_lines, "Falta asignación DB_CONTAINER= en docs/DEPLOY_GUIDE.md"
    for assign_line in (*backend_lines, *db_lines):
        assert "--format" in assign_line and "{{.Names}}" in assign_line, (
            f"La identificación de contenedor debe usar --format '{{{{.Names}}}}': {assign_line}"
        )


# =====================================================================
# 6. Entorno Local de Desarrollo en Windows Intacto
# =====================================================================

def test_local_windows_dev_compose_files_remain_valid_and_intact():
    base_compose = REPO_ROOT / "docker-compose.yml"
    dev_compose = REPO_ROOT / "docker-compose.dev.yml"
    assert base_compose.is_file()
    assert dev_compose.is_file()

    base_text = base_compose.read_text(encoding="utf-8")
    dev_text = dev_compose.read_text(encoding="utf-8")

    assert "127.0.0.1:${HOST_PORT_DB:-5432}:5432" in base_text
    assert "127.0.0.1:${HOST_PORT_BACKEND:-8000}:8000" in base_text
    assert "uvicorn src.api.main:app" in dev_text
    assert "${HOST_PORT_FRONTEND_DEV:-5173}:5173" in dev_text

    dc_bin = shutil.which("docker-compose.exe") or shutil.which("docker-compose")
    assert dc_bin
    for args in (
        ["-f", str(base_compose), "config", "-q"],
        ["-f", str(base_compose), "-f", str(dev_compose), "config", "-q"],
    ):
        res = subprocess.run([dc_bin, *args], cwd=str(REPO_ROOT), capture_output=True, text=True, check=False)
        assert res.returncode == 0, f"Validación compose local falló ({args}): {res.stderr}"
