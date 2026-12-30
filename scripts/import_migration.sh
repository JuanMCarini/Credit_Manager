#!/usr/bin/env bash
set -eu
if (set -o pipefail) 2>/dev/null; then
  set -o pipefail
fi

umask 077

DUMP_FILE="${DUMP_FILE:-}"
DATA_ARCHIVE="${DATA_ARCHIVE:-}"
TARGET_DATA_DIR="${TARGET_DATA_DIR:-./data}"
DB_CONTAINER="${DB_CONTAINER:-}"
BACKEND_CONTAINER="${BACKEND_CONTAINER:-}"
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-credit_manager}"
DB_PASSWORD="${DB_PASSWORD:-${PGPASSWORD:-}}"
VERIFY_SHA256="${VERIFY_SHA256:-}"
ASSUME_YES=0

TMP_EXTRACT=""
CONTAINER_TMP_DUMP=""

usage() {
  cat <<'EOF'
Uso: import_migration.sh [opciones]

Restaura en Linux VPS el dump PostgreSQL y el paquete data_migration.tar.gz exportados desde Windows,
aplicando permisos 10001:10001 (appuser) y chmod 750 sobre data/certs/arca.

Opciones:
  --dump <archivo>              Archivo .dump (custom), .sql o .sql.gz de PostgreSQL
  --data-archive <archivo>      Archivo data_migration.tar.gz
  --target-data-dir <ruta>      Directorio destino data/ en el host (default: ./data)
  --db-container <nombre>       Nombre del contenedor PostgreSQL (usa docker exec)
  --backend-container <nombre>  Nombre del contenedor backend para verificar que este detenido
  --db-host <host>              Host PostgreSQL si no se usa --db-container (default: localhost)
  --db-port <puerto>            Puerto PostgreSQL si no se usa --db-container (default: 5432)
  --db-user <usuario>           Usuario PostgreSQL (default: postgres)
  --db-name <base>              Nombre de la base de datos (default: credit_manager)
  --db-password <clave>         Contrasena PostgreSQL (o usar env DB_PASSWORD / PGPASSWORD)
  --verify-sha256 <archivo>     Archivo SHA256SUMS.txt para verificar integridad antes de restaurar
  --yes                         Confirmar sin preguntar interactivamente
  -h, --help                    Mostrar esta ayuda
EOF
}

cleanup() {
  if [ -n "$TMP_EXTRACT" ] && [ -d "$TMP_EXTRACT" ]; then
    rm -rf "$TMP_EXTRACT"
  fi
  if [ -n "$CONTAINER_TMP_DUMP" ] && [ -n "$DB_CONTAINER" ]; then
    docker exec "$DB_CONTAINER" rm -f "$CONTAINER_TMP_DUMP" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dump)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --dump" >&2; exit 1; }
      DUMP_FILE="$2"
      shift 2
      ;;
    --data-archive)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --data-archive" >&2; exit 1; }
      DATA_ARCHIVE="$2"
      shift 2
      ;;
    --target-data-dir)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --target-data-dir" >&2; exit 1; }
      TARGET_DATA_DIR="$2"
      shift 2
      ;;
    --db-container)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-container" >&2; exit 1; }
      DB_CONTAINER="$2"
      shift 2
      ;;
    --backend-container)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --backend-container" >&2; exit 1; }
      BACKEND_CONTAINER="$2"
      shift 2
      ;;
    --db-host)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-host" >&2; exit 1; }
      DB_HOST="$2"
      shift 2
      ;;
    --db-port)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-port" >&2; exit 1; }
      DB_PORT="$2"
      shift 2
      ;;
    --db-user)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-user" >&2; exit 1; }
      DB_USER="$2"
      shift 2
      ;;
    --db-name)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-name" >&2; exit 1; }
      DB_NAME="$2"
      shift 2
      ;;
    --db-password)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --db-password" >&2; exit 1; }
      DB_PASSWORD="$2"
      shift 2
      ;;
    --verify-sha256)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --verify-sha256" >&2; exit 1; }
      VERIFY_SHA256="$2"
      shift 2
      ;;
    --yes)
      ASSUME_YES=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Opcion desconocida: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [ "$(id -u)" -eq 0 ]; then
  :
else
  echo "ERROR: Este script debe ejecutarse como root (sudo) para aplicar chown -R 10001:10001 en '$TARGET_DATA_DIR'." >&2
  exit 1
fi

if [ -z "$DUMP_FILE" ] && [ -z "$DATA_ARCHIVE" ]; then
  echo "ERROR: Debe especificar al menos --dump y/o --data-archive." >&2
  usage >&2
  exit 1
fi

if [ -n "$DUMP_FILE" ] && [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: No existe el archivo de dump: $DUMP_FILE" >&2
  exit 1
fi

if [ -n "$DATA_ARCHIVE" ] && [ ! -f "$DATA_ARCHIVE" ]; then
  echo "ERROR: No existe el archivo de datos: $DATA_ARCHIVE" >&2
  exit 1
fi

verify_checksum() {
  vc_file="$1"
  vc_sums="$2"
  vc_base="$(basename "$vc_file")"
  vc_expected="$(awk -v f="$vc_base" '$2 == f || $2 == ("./" f) { print tolower($1); exit }' "$vc_sums")"
  if [ -z "$vc_expected" ]; then
    echo "ERROR: No se encontro hash SHA256 para '$vc_base' en '$vc_sums'." >&2
    exit 1
  fi
  vc_actual="$(sha256sum "$vc_file" | awk '{print tolower($1)}')"
  if [ "$vc_actual" != "$vc_expected" ]; then
    echo "ERROR: Checksum SHA256 invalido para '$vc_file'." >&2
    echo "  Esperado: $vc_expected" >&2
    echo "  Actual  : $vc_actual" >&2
    exit 1
  fi
  echo "OK SHA256: $vc_base"
}

if [ -n "$VERIFY_SHA256" ]; then
  if [ ! -f "$VERIFY_SHA256" ]; then
    echo "ERROR: No existe el archivo de checksums: $VERIFY_SHA256" >&2
    exit 1
  fi
  if [ -n "$DUMP_FILE" ]; then
    verify_checksum "$DUMP_FILE" "$VERIFY_SHA256"
  fi
  if [ -n "$DATA_ARCHIVE" ]; then
    verify_checksum "$DATA_ARCHIVE" "$VERIFY_SHA256"
  fi
fi

# Verificar que backend este detenido antes de pg_restore --clean --if-exists
if [ -n "$DUMP_FILE" ] && command -v docker >/dev/null 2>&1; then
  if [ -n "$BACKEND_CONTAINER" ]; then
    if docker ps --format '{{.Names}}' | grep -Fxq "$BACKEND_CONTAINER"; then
      echo "ERROR: El contenedor backend '$BACKEND_CONTAINER' esta en ejecucion." >&2
      echo "Detenga el servicio backend antes de ejecutar pg_restore --clean --if-exists (ej.: docker compose stop backend)." >&2
      exit 1
    fi
  elif [ -n "$DB_CONTAINER" ]; then
    case "$DB_CONTAINER" in
      *-db-*|*_db_*)
        inferred_prefix="$(printf '%s' "$DB_CONTAINER" | sed -E 's/([-_])db([-_][0-9]+)?$/\1/')"
        running_backend="$(docker ps --format '{{.Names}}' | grep -E "^${inferred_prefix}backend([-_][0-9]+)?$" || true)"
        if [ -n "$running_backend" ]; then
          echo "ERROR: Se detecto el contenedor backend activo '$running_backend'." >&2
          echo "Detenga el servicio backend antes de ejecutar pg_restore --clean --if-exists (ej.: docker compose stop backend)." >&2
          exit 1
        fi
        ;;
    esac
  fi
fi

if [ "$ASSUME_YES" -ne 1 ]; then
  echo "ADVERTENCIA: Asegurese de haber detenido el contenedor 'backend' antes de restaurar la base de datos (pg_restore --clean --if-exists)."
  echo "Destino datos : $TARGET_DATA_DIR"
  if [ -n "$DUMP_FILE" ]; then
    echo "Dump DB       : $DUMP_FILE -> base '$DB_NAME'"
  fi
  if [ -n "$DATA_ARCHIVE" ]; then
    echo "Archivo datos : $DATA_ARCHIVE"
  fi
  printf "Desea continuar con la importacion? [y/N]: "
  read -r reply
  case "$reply" in
    y|Y|yes|YES|s|S|si|SI)
      ;;
    *)
      echo "Importacion cancelada por el usuario."
      exit 0
      ;;
  esac
fi

if [ -n "$DUMP_FILE" ]; then
  if [ -z "$DB_PASSWORD" ]; then
    printf "Ingrese la contrasena de PostgreSQL para '%s': " "$DB_USER"
    stty -echo 2>/dev/null || true
    read -r DB_PASSWORD
    stty echo 2>/dev/null || true
    printf "\n"
  fi

  if [ -z "$DB_PASSWORD" ]; then
    echo "ERROR: Contrasena PostgreSQL vacia." >&2
    exit 1
  fi

  echo "[1/3] Restaurando base de datos '$DB_NAME'..."
  if [ -n "$DB_CONTAINER" ]; then
    if ! command -v docker >/dev/null 2>&1; then
      echo "ERROR: Se indico --db-container pero 'docker' no esta disponible." >&2
      exit 1
    fi
    case "$DUMP_FILE" in
      *.sql.gz)
        gzip -dc "$DUMP_FILE" | docker exec -i -e "PGPASSWORD=$DB_PASSWORD" "$DB_CONTAINER" \
          psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME"
        ;;
      *.sql)
        docker exec -i -e "PGPASSWORD=$DB_PASSWORD" "$DB_CONTAINER" \
          psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" < "$DUMP_FILE"
        ;;
      *)
        CONTAINER_TMP_DUMP="/tmp/import_restore_$$.dump"
        docker cp "$DUMP_FILE" "${DB_CONTAINER}:${CONTAINER_TMP_DUMP}"
        docker exec -e "PGPASSWORD=$DB_PASSWORD" "$DB_CONTAINER" \
          pg_restore --clean --if-exists --no-owner --no-acl -U "$DB_USER" -d "$DB_NAME" "$CONTAINER_TMP_DUMP"
        docker exec "$DB_CONTAINER" rm -f "$CONTAINER_TMP_DUMP" >/dev/null 2>&1 || true
        CONTAINER_TMP_DUMP=""
        ;;
    esac
  else
    export PGPASSWORD="$DB_PASSWORD"
    case "$DUMP_FILE" in
      *.sql.gz)
        gzip -dc "$DUMP_FILE" | psql -h "$DB_HOST" -p "$DB_PORT" -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME"
        ;;
      *.sql)
        psql -h "$DB_HOST" -p "$DB_PORT" -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -f "$DUMP_FILE"
        ;;
      *)
        pg_restore -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
          --clean --if-exists --no-owner --no-acl "$DUMP_FILE"
        ;;
    esac
  fi
  echo "Base de datos restaurada."
fi

if [ -n "$DATA_ARCHIVE" ]; then
  echo "[2/3] Extrayendo y fusionando carpetas permitidas en '$TARGET_DATA_DIR'..."
  TMP_EXTRACT="$(mktemp -d)"
  tar -xzf "$DATA_ARCHIVE" -C "$TMP_EXTRACT"

  # Descartar defensivamente archivos efimeros o secretos de desarrollo
  find "$TMP_EXTRACT" \( -name "*.lock" -o -name ".jwt_secret_key" -o -name "*.db" \) -exec rm -f {} + 2>/dev/null || true

  mkdir -p "$TARGET_DATA_DIR"
  for d in uploads certs papeleria public legajos; do
    if [ -d "$TMP_EXTRACT/$d" ]; then
      mkdir -p "$TARGET_DATA_DIR/$d"
      cp -a "$TMP_EXTRACT/$d/." "$TARGET_DATA_DIR/$d/"
      echo "  - Fusionado: $d -> $TARGET_DATA_DIR/$d"
    fi
  done
fi

echo "[3/3] Aplicando estructura base y permisos Linux (10001:10001)..."
mkdir -p \
  "$TARGET_DATA_DIR/uploads" \
  "$TARGET_DATA_DIR/public" \
  "$TARGET_DATA_DIR/papeleria" \
  "$TARGET_DATA_DIR/legajos" \
  "$TARGET_DATA_DIR/certs/arca/.locks"

chown -R 10001:10001 "$TARGET_DATA_DIR"
chmod 750 "$TARGET_DATA_DIR/certs/arca"
find "$TARGET_DATA_DIR/certs/arca" -maxdepth 2 -type f -name '*.key' -exec chmod 600 {} + 2>/dev/null || true

echo "Importacion completada exitosamente en '$TARGET_DATA_DIR'."
