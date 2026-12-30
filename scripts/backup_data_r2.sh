#!/usr/bin/env bash
set -eu
if (set -o pipefail) 2>/dev/null; then
  set -o pipefail
fi

umask 077

ENV_FILE=""
DATA_DIR="${DATA_DIR:-}"
TERMINAL_ID="${TERMINAL_ID:-}"
R2_BUCKET="${R2_BUCKET:-}"
R2_ACCOUNT_ID="${R2_ACCOUNT_ID:-}"
R2_ENDPOINT_URL="${R2_ENDPOINT_URL:-}"
R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:-}"
R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:-}"
R2_RETENTION_DAYS="${R2_RETENTION_DAYS:-30}"
BACKUP_MODE="${BACKUP_MODE:-both}"
DRY_RUN=0

TMP_DIR=""

usage() {
  cat <<'EOF'
Uso: backup_data_r2.sh [opciones]

Respalda unicamente las carpetas operativas de data/ (uploads, certs, papeleria, public, legajos)
hacia Cloudflare R2, excluyendo subcarpetas no operativas y archivos efimeros (*.lock, .jwt_secret_key, *.tmp).

Opciones:
  --env-file <archivo>      Archivo .env con variables R2_*, TERMINAL_ID y DATA_DIR
  --data-dir <ruta>         Ruta al directorio data/ de la terminal
  --terminal-id <id>        Identificador de la terminal (ej. t-empresa1)
  --retention-days <dias>   Dias de retencion para snapshots .tar.gz en R2 (default: 30)
  --mode <both|sync|snapshot>
                            Modo de backup (default: both)
  --dry-run                 Simula la subida y borrado sin modificar R2
  -h, --help                Mostrar esta ayuda
EOF
}

cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT INT TERM

# Parseo previo para detectar --env-file antes de aplicar overrides CLI
CLI_DATA_DIR=""
CLI_TERMINAL_ID=""
CLI_RETENTION_DAYS=""
CLI_MODE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --env-file" >&2; exit 1; }
      ENV_FILE="$2"
      shift 2
      ;;
    --data-dir)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --data-dir" >&2; exit 1; }
      CLI_DATA_DIR="$2"
      shift 2
      ;;
    --terminal-id)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --terminal-id" >&2; exit 1; }
      CLI_TERMINAL_ID="$2"
      shift 2
      ;;
    --retention-days)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --retention-days" >&2; exit 1; }
      CLI_RETENTION_DAYS="$2"
      shift 2
      ;;
    --mode)
      [ "$#" -ge 2 ] || { echo "ERROR: Falta valor para --mode" >&2; exit 1; }
      CLI_MODE="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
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

if [ -n "$ENV_FILE" ]; then
  if [ ! -f "$ENV_FILE" ]; then
    echo "ERROR: No existe --env-file: $ENV_FILE" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

# Los flags explicitos de CLI tienen prioridad sobre variables de entorno / --env-file
if [ -n "$CLI_DATA_DIR" ]; then
  DATA_DIR="$CLI_DATA_DIR"
elif [ -z "${DATA_DIR:-}" ] && [ -n "${TERMINAL_DATA_DIR:-}" ]; then
  DATA_DIR="$TERMINAL_DATA_DIR"
fi
if [ -n "$CLI_TERMINAL_ID" ]; then
  TERMINAL_ID="$CLI_TERMINAL_ID"
fi
if [ -n "$CLI_RETENTION_DAYS" ]; then
  R2_RETENTION_DAYS="$CLI_RETENTION_DAYS"
fi
if [ -n "$CLI_MODE" ]; then
  BACKUP_MODE="$CLI_MODE"
fi

if [ -z "${R2_ENDPOINT_URL:-}" ] && [ -n "${R2_ACCOUNT_ID:-}" ]; then
  R2_ENDPOINT_URL="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
fi

for req_var in TERMINAL_ID DATA_DIR R2_BUCKET R2_ENDPOINT_URL R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  eval "req_val=\${$req_var:-}"
  if [ -z "$req_val" ]; then
    echo "ERROR: Variable requerida faltante: $req_var" >&2
    exit 1
  fi
done

case "$R2_RETENTION_DAYS" in
  ''|*[!0-9]*)
    echo "ERROR: R2_RETENTION_DAYS debe ser un entero positivo (recibido: '$R2_RETENTION_DAYS')." >&2
    exit 1
    ;;
esac
if [ "$R2_RETENTION_DAYS" -lt 1 ]; then
  echo "ERROR: R2_RETENTION_DAYS debe ser >= 1 (recibido: '$R2_RETENTION_DAYS')." >&2
  exit 1
fi

case "$BACKUP_MODE" in
  both|sync|snapshot)
    ;;
  *)
    echo "ERROR: BACKUP_MODE invalido '$BACKUP_MODE'. Use: both | sync | snapshot." >&2
    exit 1
    ;;
esac

if [ ! -d "$DATA_DIR" ]; then
  echo "ERROR: No existe el directorio de datos '$DATA_DIR'." >&2
  exit 1
fi

# Lock de concurrencia para evitar solapamientos de cron
LOCK_FILE="/tmp/creditmanager_backup_${TERMINAL_ID}.lock"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "ERROR: Ya existe otro proceso de backup activo para '$TERMINAL_ID' ($LOCK_FILE)." >&2
    exit 1
  fi
fi

# Filtrar dinamicamente subdirectorios existentes de la lista blanca
EXISTING_DIRS=""
for d in uploads certs papeleria public legajos; do
  if [ -d "$DATA_DIR/$d" ]; then
    if [ -z "$EXISTING_DIRS" ]; then
      EXISTING_DIRS="$d"
    else
      EXISTING_DIRS="$EXISTING_DIRS $d"
    fi
  fi
done

if [ -z "$EXISTING_DIRS" ]; then
  echo "ERROR: No se encontro ninguna subcarpeta operativa (uploads, certs, papeleria, public, legajos) en '$DATA_DIR'." >&2
  exit 1
fi

BACKEND_TOOL=""
if command -v rclone >/dev/null 2>&1; then
  BACKEND_TOOL="rclone"
elif command -v aws >/dev/null 2>&1; then
  BACKEND_TOOL="aws"
else
  echo "ERROR: Se requiere 'rclone' o 'aws' CLI instalado para subir backups a Cloudflare R2." >&2
  exit 1
fi

TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
SNAPSHOT_PREFIX="terminals/${TERMINAL_ID}/snapshots"
LATEST_PREFIX="terminals/${TERMINAL_ID}/latest"

echo "=== Backup R2 Credit Manager ($TERMINAL_ID) ==="
echo "Origen      : $DATA_DIR ($EXISTING_DIRS)"
echo "Destino R2  : ${R2_BUCKET} ($R2_ENDPOINT_URL)"
echo "Herramienta : $BACKEND_TOOL | Modo: $BACKUP_MODE | Dry-run: $DRY_RUN"

run_snapshot() {
  TMP_DIR="$(mktemp -d)"
  ARCHIVE_NAME="data_${TERMINAL_ID}_${TIMESTAMP}.tar.gz"
  ARCHIVE_PATH="$TMP_DIR/$ARCHIVE_NAME"

  echo "[Snapshot] Empaquetando $EXISTING_DIRS (excluyendo *.lock, .jwt_secret_key, *.tmp)..."
  # shellcheck disable=SC2086
  tar -czf "$ARCHIVE_PATH" -C "$DATA_DIR" \
    --exclude='*.lock' \
    --exclude=.jwt_secret_key \
    --exclude='*.tmp' \
    $EXISTING_DIRS

  if [ "$BACKEND_TOOL" = "rclone" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
      rclone copyto "$ARCHIVE_PATH" "r2:${R2_BUCKET}/${SNAPSHOT_PREFIX}/${ARCHIVE_NAME}" --dry-run
      rclone delete "r2:${R2_BUCKET}/${SNAPSHOT_PREFIX}/" --min-age "${R2_RETENTION_DAYS}d" --dry-run
    else
      rclone copyto "$ARCHIVE_PATH" "r2:${R2_BUCKET}/${SNAPSHOT_PREFIX}/${ARCHIVE_NAME}"
      rclone delete "r2:${R2_BUCKET}/${SNAPSHOT_PREFIX}/" --min-age "${R2_RETENTION_DAYS}d"
    fi
  else
    if [ "$DRY_RUN" -eq 1 ]; then
      aws s3 cp "$ARCHIVE_PATH" "s3://${R2_BUCKET}/${SNAPSHOT_PREFIX}/${ARCHIVE_NAME}" \
        --endpoint-url "$R2_ENDPOINT_URL" --dryrun
    else
      aws s3 cp "$ARCHIVE_PATH" "s3://${R2_BUCKET}/${SNAPSHOT_PREFIX}/${ARCHIVE_NAME}" \
        --endpoint-url "$R2_ENDPOINT_URL"
      cleanup_aws_retention
    fi
  fi
}

cleanup_aws_retention() {
  cutoff_iso="$(date -u -d "${R2_RETENTION_DAYS} days ago" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || true)"
  if [ -z "$cutoff_iso" ] && command -v python3 >/dev/null 2>&1; then
    cutoff_iso="$(python3 -c "import datetime; print((datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=${R2_RETENTION_DAYS})).strftime('%Y-%m-%dT%H:%M:%SZ'))")"
  fi
  if [ -z "$cutoff_iso" ]; then
    echo "AVISO: No se pudo calcular fecha de corte para retencion con aws cli; se omite limpieza." >&2
    return 0
  fi

  old_keys="$(aws s3api list-objects-v2 \
    --bucket "$R2_BUCKET" \
    --prefix "${SNAPSHOT_PREFIX}/" \
    --endpoint-url "$R2_ENDPOINT_URL" \
    --query "Contents[?LastModified<='${cutoff_iso}'].Key" \
    --output text 2>/dev/null || true)"

  if [ -n "$old_keys" ] && [ "$old_keys" != "None" ]; then
    for key in $old_keys; do
      aws s3 rm "s3://${R2_BUCKET}/${key}" --endpoint-url "$R2_ENDPOINT_URL"
    done
  fi
}

run_sync() {
  echo "[Sync] Sincronizacion incremental hacia ${LATEST_PREFIX}/..."
  for d in $EXISTING_DIRS; do
    if [ "$BACKEND_TOOL" = "rclone" ]; then
      if [ "$DRY_RUN" -eq 1 ]; then
        rclone sync "$DATA_DIR/$d" "r2:${R2_BUCKET}/${LATEST_PREFIX}/$d" \
          --exclude "*.lock" \
          --exclude ".jwt_secret_key" \
          --exclude "*.tmp" \
          --dry-run
      else
        rclone sync "$DATA_DIR/$d" "r2:${R2_BUCKET}/${LATEST_PREFIX}/$d" \
          --exclude "*.lock" \
          --exclude ".jwt_secret_key" \
          --exclude "*.tmp"
      fi
    else
      if [ "$DRY_RUN" -eq 1 ]; then
        aws s3 sync "$DATA_DIR/$d" "s3://${R2_BUCKET}/${LATEST_PREFIX}/$d" \
          --endpoint-url "$R2_ENDPOINT_URL" \
          --delete \
          --exclude "*.lock" \
          --exclude ".jwt_secret_key" \
          --exclude "*.tmp" \
          --dryrun
      else
        aws s3 sync "$DATA_DIR/$d" "s3://${R2_BUCKET}/${LATEST_PREFIX}/$d" \
          --endpoint-url "$R2_ENDPOINT_URL" \
          --delete \
          --exclude "*.lock" \
          --exclude ".jwt_secret_key" \
          --exclude "*.tmp"
      fi
    fi
  done
}

if [ "$BACKEND_TOOL" = "rclone" ]; then
  export RCLONE_CONFIG_R2_TYPE="s3"
  export RCLONE_CONFIG_R2_PROVIDER="Cloudflare"
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT_URL"
  export RCLONE_CONFIG_R2_ACL="private"
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET="true"
else
  export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
  export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
  export AWS_DEFAULT_REGION="auto"
fi

case "$BACKUP_MODE" in
  both)
    run_snapshot
    run_sync
    ;;
  snapshot)
    run_snapshot
    ;;
  sync)
    run_sync
    ;;
esac

echo "Backup R2 completado para '$TERMINAL_ID'."
