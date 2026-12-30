# Guía Operativa de Despliegue en Producción (Modo Stealth) — `creditmanager.com.ar`

Guía paso a paso desde cero para desplegar **Credit Manager** en producción bajo arquitectura **Stealth**, con certificado SSL Wildcard (`*.creditmanager.com.ar`), soporte para carga de archivos y ZIPs mayores a **100 MB**, aislamiento estricto por empresa/terminal (`t-xxxx.creditmanager.com.ar`), migración inicial desde Windows, backups diarios automáticos en **Cloudflare R2** y alta rápida de nuevas terminales.

---

## Arquitectura Objetivo y Principios de Seguridad

```text
Internet (DNS Nube Gris / DNS Only en Cloudflare — sin límite de 100 MB)
   │
   ├── creditmanager.com.ar            ──► Traefik ──► stealth-catchall (HTTP 404 + X-Robots-Tag)
   ├── subdominio-random.creditmanager ──► Traefik ──► stealth-catchall (HTTP 404 + X-Robots-Tag)
   ├── ops-xxxx.creditmanager.com.ar   ──► Traefik (SSL Wildcard) ──► Panel Dokploy (puerto 3000 cerrado al exterior)
   │
   ├── t-empresa1.creditmanager.com.ar ──► Traefik (SSL Wildcard) ──► [Stack 1: frontend Nginx -> backend -> db]
   └── t-empresa2.creditmanager.com.ar ──► Traefik (SSL Wildcard) ──► [Stack 2: frontend Nginx -> backend -> db]
```

* **Modo Stealth y Anti-Indexación**:
  * La raíz `creditmanager.com.ar` y cualquier subdominio inexistente devuelven **HTTP 404** sin exponer la aplicación (servicio `stealth-catchall` en `docker-compose.prod.yml`).
  * `frontend/nginx.conf` inyecta globalmente `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` (`always`), `frontend/public/robots.txt` bloquea rastreadores (`Disallow: /`), `frontend/index.html` incluye `<meta name="robots" content="noindex, nofollow">` y `src/api/main.py` con `ENV=production` devuelve **404** en `/docs`, `/redoc` y `/openapi.json`.
* **Subidas > 100 MB**:
  * Los subdominios operativos usan **DNS Only (nube gris)** en Cloudflare para evitar el límite rígido de 100 MB por petición del proxy naranja de Cloudflare.
  * El tráfico fluye directo al VPS: `Traefik` → `Nginx` (`client_max_body_size 10G`, `proxy_request_buffering off`) → `Gunicorn` (`--timeout 600`) → `FastAPI` (`API_MAX_SINGLE_FILE_MB=500`).
* **Aislamiento Multi-Terminal**:
  * Cada empresa tiene su propio stack Docker Compose (`COMPOSE_PROJECT_NAME`), su propia base PostgreSQL (`postgres_data` aislado), su propia carpeta persistente en host (`/opt/creditmanager/terminals/<TERMINAL_ID>/data`), sus propios secretos y su propio subdominio privado `t-xxxx.creditmanager.com.ar`.
  * Solo `frontend` (y `stealth-catchall` en el stack principal) se conectan a `dokploy-network`; `backend` y `db` permanecen aislados en la red `internal` de cada stack.

---

## Resumen de Etapas

1. [Etapa 1 — Registro de `creditmanager.com.ar` en NIC.ar con Clave Fiscal](#etapa-1--registro-de-creditmanagercomar-en-nicar-con-clave-fiscal)
2. [Etapa 2 — Configuración en Cloudflare (DNS Nube Gris, Bucket R2 y Token DNS-01)](#etapa-2--configuración-en-cloudflare-dns-nube-gris-bucket-r2-y-token-dns-01)
3. [Etapa 3 — Provisión del VPS en Hetzner Cloud, Firewall y Directorios](#etapa-3--provisión-del-vps-en-hetzner-cloud-firewall-y-directorios)
4. [Etapa 4 — Instalación de Dokploy, Subdominio Privado y SSL Wildcard DNS-01](#etapa-4--instalación-de-dokploy-subdominio-privado-y-ssl-wildcard-dns-01)
5. [Etapa 5 — Despliegue de la Primera Terminal desde GitHub Privado](#etapa-5--despliegue-de-la-primera-terminal-desde-github-privado)
6. [Etapa 6 — Migración Inicial desde Windows (`localhost:5433`) al VPS](#etapa-6--migración-inicial-desde-windows-localhost5433-al-vps)
7. [Etapa 7 — Backups Diarios Automáticos en Cloudflare R2 y Prueba de Restore](#etapa-7--backups-diarios-automáticos-en-cloudflare-r2-y-prueba-de-restore)
8. [Etapa 8 — Alta de una Segunda Empresa/Terminal Aislada en 5 Minutos](#etapa-8--alta-de-una-segunda-empresaterminal-aislada-en-5-minutos)

---

## Etapa 1 — Registro de `creditmanager.com.ar` en NIC.ar con Clave Fiscal

1. Ingresá a **[nic.ar](https://nic.ar/)** haciendo clic en **Ingresar** → **Trámites a Distancia (TAD)** e iniciá sesión con tu **CUIT/CUIL y Clave Fiscal (nivel 3 o superior)** de ARCA/AFIP.
2. En el buscador de dominios de NIC.ar, verificá la disponibilidad de `creditmanager.com.ar`.
3. Seleccioná **Registrar**, completá los datos del titular (persona humana o jurídica), aceptá los términos y aboná el arancel correspondiente (VEP / tarjeta / PagoMisCuentas).
4. Esperá la confirmación de alta en tu panel de **Dominios** dentro de NIC.ar (suele acreditarse en minutos con pago electrónico).
5. **No delegues DNS todavía**: primero vamos a dar de alta la zona en Cloudflare en la Etapa 2 para obtener los dos servidores de nombres (`nameservers`) asignados, y luego volveremos a NIC.ar para completar la delegación.

---

## Etapa 2 — Configuración en Cloudflare (DNS Nube Gris, Bucket R2 y Token DNS-01)

> [!IMPORTANT]
> **¿Por qué nube gris (DNS Only) y NO nube naranja (Proxied)?**  
> El plan gratuito y Pro de Cloudflare Proxy (nube naranja) bloquea con **HTTP 413 Payload Too Large** cualquier carga superior a **100 MB**. En Credit Manager se suben archivos ZIP masivos de legajos y documentación que superan ese límite. Configurando todos los registros en **nube gris (`DNS Only`)**, Cloudflare resuelve el DNS y permite la validación **ACME DNS-01** para SSL Wildcard, pero el tráfico TLS viaja directamente al servidor Hetzner/Traefik sin el límite de 100 MB.

### 2.1. Alta de la zona y delegación DNS desde NIC.ar

1. Iniciá sesión en **[dash.cloudflare.com](https://dash.cloudflare.com/)**, seleccioná **Add a domain** / **Onboard a domain**, ingresá `creditmanager.com.ar` y elegí el plan **Free**.
2. Cloudflare te mostrará dos **Cloudflare Nameservers** (por ejemplo: `lola.ns.cloudflare.com` y `walt.ns.cloudflare.com`). Copialos exactamente.
3. Volvé al panel de **NIC.ar** → **Mis Dominios** → `creditmanager.com.ar` → **Delegar**:
   * Eliminá cualquier nameserver previo.
   * Agregá ambos nameservers de Cloudflare como Host 1 y Host 2 y guardá los cambios.
4. En Cloudflare, hacé clic en **Check nameservers now**. La propagación en `.com.ar` suele demorar entre **15 minutos y 2 horas**.

*(Nota: Todavía no tenés la IP del VPS. Podés avanzar a la Etapa 3 para crear el VPS, obtener la IPv4 pública y luego volver aquí a cargar los registros A, o crearlos apenas tengas la IP).*

### 2.2. Registros DNS en nube gris (`DNS Only`)

Una vez obtenida la **IPv4 pública del VPS Hetzner** (en la Etapa 3), creá los siguientes registros en Cloudflare (**DNS → Records**), verificando en **todos** que el ícono de la nube esté en **gris (`DNS Only`)**:

| Tipo | Nombre (`Name`) | Contenido (`IPv4 address`) | Proxy status | TTL | Propósito |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `A` | `@` | `<IP_VPS_HETZNER>` | **DNS Only (Nube gris)** | Auto | Raíz `creditmanager.com.ar` → captura `stealth-catchall` devolviendo **404**. |
| `A` | `*` | `<IP_VPS_HETZNER>` | **DNS Only (Nube gris)** | Auto | Wildcard `*.creditmanager.com.ar` → cualquier subdominio inexistente devuelve **404** con SSL válido. |
| `A` | `ops-xxxx` *(elegí un sufijo aleatorio, ej. `ops-9f4k`)* | `<IP_VPS_HETZNER>` | **DNS Only (Nube gris)** | Auto | Panel privado de administración **Dokploy**. |
| `A` | `t-empresa1` *(ej. `t-7a2m` o nombre interno privado)* | `<IP_VPS_HETZNER>` | **DNS Only (Nube gris)** | Auto | Primera terminal productiva aislada (`t-xxxx.creditmanager.com.ar`). |

> [!TIP]
> Aunque el registro wildcard `*` ya resuelve cualquier subdominio, declarar explícitamente los registros `A` de `ops-xxxx` y `t-empresa1` en **DNS Only (nube gris)** evita ambigüedades y te permite auditar cada terminal activa en Cloudflare.

### 2.3. Creación del Bucket en Cloudflare R2 y credenciales S3

Usaremos un único bucket privado en Cloudflare R2 con prefijos separados para Dokploy (bases PostgreSQL) y archivos (`terminals/<TERMINAL_ID>/...`):

1. En el panel izquierdo de Cloudflare (a nivel de cuenta, fuera de la zona DNS), entrá en **R2 Object Storage**.
2. Hacé clic en **Create bucket**:
   * **Bucket name**: `creditmanager-backups` (o el nombre único que elijas).
   * **Location**: Automatic (o `ENAM` / Eastern North America para máxima cercanía con Hetzner Ashburn).
   * **Storage class**: Standard.
   * Mantené el acceso público **deshabilitado** (bucket 100% privado).
3. En la pantalla principal de **R2 Object Storage**, anotá tu **Account ID** (visible arriba a la derecha o en la URL del endpoint S3: `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`).
4. Hacé clic en **Manage R2 API Tokens** → **Create API token**:
   * **Token name**: `creditmanager-vps-backups`
   * **Permissions**: **Object Read & Write**
   * **Specify bucket(s)**: Apply to specific buckets only → seleccioná `creditmanager-backups`.
   * **TTL**: Forever (o rotación programada según política interna).
5. Guardá en un gestor de contraseñas seguro (se muestran una sola vez):
   * `R2_ACCOUNT_ID`
   * `R2_BUCKET` (`creditmanager-backups`)
   * `R2_ENDPOINT_URL` (`https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`)
   * `R2_ACCESS_KEY_ID`
   * `R2_SECRET_ACCESS_KEY`

### 2.4. Creación del API Token para validación ACME DNS-01 (SSL Wildcard)

Traefik necesita permiso para crear y borrar temporalmente registros `_acme-challenge.creditmanager.com.ar` al emitir y renovar el certificado Wildcard `*.creditmanager.com.ar`:

1. En Cloudflare, arriba a la derecha hacé clic en el ícono de perfil → **My Profile** → **API Tokens** → **Create Token**.
2. Elegí la plantilla **Edit zone DNS** (**Use template**).
3. Configurá:
   * **Token name**: `traefik-acme-dns01-creditmanager`
   * **Permissions**: `Zone` | `DNS` | `Edit`
   * **Zone Resources**: `Include` | `Specific zone` | `creditmanager.com.ar`
4. Creá el token y guardá el valor (`CF_DNS_API_TOKEN`) de forma segura.

---

## Etapa 3 — Provisión del VPS en Hetzner Cloud, Firewall y Directorios

### 3.1. Creación de llave SSH local (si aún no tenés una)

En tu PC Windows (PowerShell):

```powershell
ssh-keygen -t ed25519 -C "ops@creditmanager.com.ar"
Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub"
```

Copiá la línea completa `ssh-ed25519 ...` para cargarla en Hetzner.

### 3.2. Creación del servidor en Hetzner Cloud

1. Ingresá a **[console.hetzner.cloud](https://console.hetzner.cloud/)** y creá o abrí tu proyecto (ej. `CreditManager-Prod`).
2. Hacé clic en **Add Server** con las siguientes especificaciones exactas:
   * **Location**: **Ashburn, VA (EE.UU. Este / `us-east`)** — baja latencia hacia Argentina y cercanía con R2 `ENAM`.
   * **Image**: **Ubuntu 24.04 LTS**
   * **Type / Specs**: **4 vCPU, 8 GB RAM, 80 GB NVMe** (arquitectura x86_64/AMD64, ideal para imágenes LibreOffice + PostgreSQL + múltiples terminales).
   * **Networking**: Public IPv4 habilitada.
   * **SSH keys**: Pegá tu llave pública `id_ed25519.pub`.
   * **Name**: `cm-prod-ash-01`
3. Opcional recomendado: habilitá **Backups** automáticos de disco completo en Hetzner (20% adicional) como red de seguridad adicional a nivel de hipervisor.
4. Creá el servidor, anotá su **IPv4 pública** y volvé a la [Etapa 2.2](#22-registros-dns-en-nube-gris-dns-only) para cargar los registros DNS en Cloudflare con nube gris.

### 3.3. Hetzner Cloud Firewall (Capa Externa)

En Hetzner Cloud Console → **Firewalls** → **Create Firewall** (`fw-cm-prod`) y asocialo al servidor `cm-prod-ash-01`:

* **Inbound Rules (Reglas de Entrada)**:
  * **TCP `22`** (SSH) — restringido idealmente a tu IP fija o `0.0.0.0/0` (solo autenticación por llave SSH).
  * **TCP `80`** (HTTP) — `0.0.0.0/0` y `::/0` (redirección a HTTPS / catchall).
  * **TCP `443`** (HTTPS) — `0.0.0.0/0` y `::/0` (tráfico Traefik SSL Wildcard).
  * **Puerto `3000` (Dokploy)**: **NO abrirlo** (debe quedar bloqueado externamente).
* **Outbound Rules**: Permitir todo (necesario para consultar ARCA/AFIP, BCRA, RePET, GitHub, Docker Hub y Cloudflare R2).

### 3.4. Conexión SSH, UFW y preparación de directorios del host

Conectate al VPS desde Windows PowerShell:

```powershell
ssh root@<IP_VPS_HETZNER>
```

Actualizá el sistema, endurecé SSH (deshabilitando login por contraseña), configurá **UFW** respetando exactamente los puertos 22, 80, 443 y bloqueando el puerto 3000 externamente, y prepará la estructura de directorios para la primera terminal con el UID/GID `10001:10001` (`appuser` definido en `Dockerfile.backend`):

```bash
# 1. Actualizar paquetes y utilidades base
apt-get update && apt-get upgrade -y
apt-get install -y ufw curl jq openssl ca-certificates tar rsync apache2-utils

# 2. Configurar zona horaria
timedatectl set-timezone America/Argentina/Buenos_Aires

# 3. Configurar UFW (puertos 22, 80, 443 abiertos; 3000 bloqueado externamente)
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP Traefik'
ufw allow 443/tcp comment 'HTTPS Traefik'
ufw deny 3000/tcp comment 'Bloquear panel Dokploy directo'
ufw --force enable
ufw status verbose

# 4. Endurecer SSH (solo llave pública, sin PasswordAuthentication)
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?KbdInteractiveAuthentication.*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh

# 5. Crear estructura de datos de la primera terminal (UID/GID 10001:10001 de appuser)
mkdir -p /opt/creditmanager/terminals/t-empresa1/data/{uploads,public,papeleria,legajos,certs/arca/.locks}
mkdir -p /opt/creditmanager/backups
chown -R 10001:10001 /opt/creditmanager/terminals/t-empresa1/data
chmod 750 /opt/creditmanager/terminals/t-empresa1/data/certs/arca
```

---

## Etapa 4 — Instalación de Dokploy, Subdominio Privado y SSL Wildcard DNS-01

### 4.1. Instalación de Dokploy

En la sesión SSH del VPS:

```bash
curl -sSL https://dokploy.com/install.sh | sh
```

Al finalizar, Dokploy habrá levantado su panel interno escuchando en el puerto `3000` y Traefik v3 conectado a la red Docker `dokploy-network`.

Verificá que `dokploy-network` exista:

```bash
docker network ls | grep dokploy-network
```

### 4.2. Túnel SSH temporal al puerto `3000` para setup inicial

Como el puerto `3000` está **bloqueado externamente** en Hetzner Firewall y UFW, abrí un túnel SSH seguro desde tu PC Windows (en una nueva ventana de PowerShell) para completar la configuración inicial de Dokploy:

```powershell
ssh -N -L 3000:127.0.0.1:3000 root@<IP_VPS_HETZNER>
```

Mantené esa ventana abierta y entrá en tu navegador local a:

```text
http://127.0.0.1:3000
```

Creá tu cuenta administradora de Dokploy con un correo válido y contraseña robusta (y activá **2FA** en *Profile / Security* apenas ingreses).

### 4.3. Configuración de Traefik ACME DNS-01 Cloudflare (SSL Wildcard)

Desde el panel de Dokploy (`http://127.0.0.1:3000` mientras sigue activo el túnel):

1. Andá a **Web Server** → **Traefik File System** (o **Settings → Traefik / Static Configuration** según versión de Dokploy) y editá la configuración estática de Traefik (`traefik.yml`) para añadir el `certificatesResolvers` llamado **`letsencrypt`** usando **DNS-01** con Cloudflare.
2. Primero inyectá la variable `CF_DNS_API_TOKEN` en el servicio Docker de Traefik (**Web Server → Traefik → Environment / Modify Traefik** o en `/etc/dokploy/traefik/traefik.yml` + variables del contenedor `dokploy-traefik`):
   ```env
   CF_DNS_API_TOKEN=<TU_API_TOKEN_ZONE_DNS_EDIT>
   ```
3. En la configuración estática `/etc/dokploy/traefik/traefik.yml` (o desde la UI de Dokploy en *Traefik File System*), asegurá que `certificatesResolvers.letsencrypt` use `dnsChallenge` en lugar de `httpChallenge`:
   ```yaml
   entryPoints:
     web:
       address: ":80"
     websecure:
       address: ":443"

   providers:
     docker:
       exposedByDefault: false
       network: dokploy-network
     file:
       directory: /etc/dokploy/traefik/dynamic
       watch: true

   certificatesResolvers:
     letsencrypt:
       acme:
         email: tu-email-operativo@creditmanager.com.ar
         storage: /etc/dokploy/traefik/acme.json
         dnsChallenge:
           provider: cloudflare
           delayBeforeCheck: 15
           resolvers:
             - "1.1.1.1:53"
             - "8.8.8.8:53"
   ```
4. Guardá y reiniciá Traefik desde Dokploy (**Reload / Restart Traefik**), o verificá por SSH que el contenedor `dokploy-traefik` arrancó sin errores:
   ```bash
   docker logs --tail 50 dokploy-traefik
   ```

> [!NOTE]
> El nombre del resolver (`letsencrypt`) coincide exactamente con el default `TRAEFIK_CERT_RESOLVER=letsencrypt` configurado en `docker-compose.prod.yml` y `.env.prod.example`. Si usás otro nombre en Traefik, ajustá `TRAEFIK_CERT_RESOLVER` en el `.env` de cada terminal.

### 4.4. Exposición segura del panel Dokploy en `ops-xxxx.creditmanager.com.ar` y cierre del túnel `3000`

1. En Dokploy, entrá a **Settings → Web Server** (o **Server Domain**):
   * **Domain**: `ops-xxxx.creditmanager.com.ar` (el subdominio privado que creaste en Cloudflare nube gris).
   * **HTTPS**: Activado (`Let's Encrypt` / resolver `letsencrypt`).
2. Guardá los cambios y esperá ~30–60 segundos a que Traefik complete el desafío DNS-01 y emita el certificado SSL.
3. Probá abrir en tu navegador:
   ```text
   https://ops-xxxx.creditmanager.com.ar
   ```
4. Confirmá que el acceso directo por IP y puerto 3000 **sigue bloqueado** desde fuera (`http://<IP_VPS_HETZNER>:3000` debe dar timeout) y cerrá el túnel SSH temporal en Windows (`Ctrl + C`).

*(Opcional recomendado para mayor sigilo en `ops-xxxx`)*: Podés agregar un middleware `basicAuth` en `/etc/dokploy/traefik/dynamic/` sobre el router de Dokploy o restringir `ops-xxxx` por IP mediante middleware `ipAllowList`.

---

## Etapa 5 — Despliegue de la Primera Terminal desde GitHub Privado

### 5.1. Vincular el repositorio privado `JuanMCarini/Credit_Manager` en Dokploy

Podés conectar GitHub mediante **GitHub App** (recomendado) o **Deploy Key SSH** en Dokploy:

* **Opción A — GitHub App (en Dokploy: Settings → Git → GitHub)**:
  1. Seguí el asistente de Dokploy para registrar la GitHub App en tu cuenta `JuanMCarini` otorgando acceso únicamente al repositorio `JuanMCarini/Credit_Manager`.
* **Opción B — Deploy Key SSH (en Dokploy: Settings → SSH Keys)**:
  1. Generá una llave SSH en Dokploy (`Generate Ed25519`).
  2. Copiá la clave pública y cargala en GitHub → `JuanMCarini/Credit_Manager` → **Settings → Deploy keys → Add deploy key** (solo lectura).

### 5.2. Crear el proyecto y stack Compose de la Terminal 1

1. En Dokploy, hacé clic en **Projects → Create Project**:
   * **Name**: `CreditManager-Prod`
2. Dentro del proyecto, creá un servicio: **Create Service → Compose**:
   * **Name**: `terminal-empresa1`
   * **Compose Type**: `Docker Compose`
   * **Source / Provider**: GitHub → `JuanMCarini/Credit_Manager`, rama `main`.
   * **Compose Path**: `docker-compose.prod.yml`

### 5.3. Generar secretos y cargar variables de entorno (`.env`)

En el VPS (por SSH), generá una clave JWT segura de 64 caracteres hexadecimales para esta terminal:

```bash
openssl rand -hex 32
```

En Dokploy, abrí la pestaña **Environment** del servicio `terminal-empresa1` y pegá la configuración basada en `.env.prod.example` (reemplazando cada placeholder por los datos reales de la primera empresa):

```env
# --- Identidad y Aislamiento de Terminal ---
COMPOSE_PROJECT_NAME=cm_t_empresa1
TERMINAL_ID=t-empresa1
TERMINAL_SUBDOMAIN=t-empresa1
APP_DOMAIN=creditmanager.com.ar
APP_DOMAIN_REGEX=creditmanager\.com\.ar
TRAEFIK_CERT_RESOLVER=letsencrypt
TERMINAL_DATA_DIR=/opt/creditmanager/terminals/t-empresa1/data

# Activar stealth-catchall SOLO en UN stack por VPS (devuelve 404 en raíz y subdominios inexistentes)
COMPOSE_PROFILES=catchall

# --- Entorno y Seguridad API ---
ENV=production
API_SECRET_KEY=<PEGAR_SALIDA_DE_openssl_rand_hex_32>
API_ACCESS_TOKEN_EXPIRE_MINUTES=120
API_MAX_SINGLE_FILE_MB=500
API_MAX_ZIP_FILES=15000
API_ALLOWED_ORIGINS=["https://t-empresa1.creditmanager.com.ar"]
INITIAL_ADMIN_EMAIL=admin@creditmanager.com.ar
INITIAL_ADMIN_PASSWORD=<PASSWORD_ADMIN_ROBUSTO>

# --- Base de Datos PostgreSQL aislada del stack ---
DB_USER=cm_empresa1_user
DB_PASSWORD=<PASSWORD_DB_ROBUSTO>
DB_NAME=cm_empresa1_db
DB_HOST=db
DB_PORT=5432

# --- Datos de la Empresa (CompanyConfig) ---
COMPANY_RAZON_SOCIAL="Empresa Inicial S.A."
COMPANY_CUIT=30000000000
COMPANY_DOMICILIO="Domicilio Legal, Ciudad, Provincia"
COMPANY_EMAIL_CONTACTO="administracion@empresa1.com.ar"
COMPANY_TELEFONO="+54 9 11 0000-0000"
COMPANY_BANK_ACCOUNT="CC $ 00000000"
COMPANY_BANK_NAME="Banco Operativo"
COMPANY_CBU="0000000000000000000000"
COMPANY_DIA_CORTE=28
```

> [!CAUTION]
> **Formato obligatorio de `API_ALLOWED_ORIGINS`**:  
> `pydantic-settings` (`src/config.py`) parsea `API_ALLOWED_ORIGINS` como JSON **antes** del validador. Debe escribirse exactamente como un **JSON array válido con comillas dobles**, por ejemplo:  
> `API_ALLOWED_ORIGINS=["https://t-empresa1.creditmanager.com.ar"]`  
> Nunca lo dejes vacío ni separado por comas sin corchetes, ya que impediría el arranque del contenedor `backend`.

> [!WARNING]
> **Un único `COMPOSE_PROFILES=catchall` por servidor**:  
> Dejá `COMPOSE_PROFILES=catchall` activo únicamente en este primer stack. Cuando despliegues la segunda terminal (Etapa 8), **no** incluyas `COMPOSE_PROFILES=catchall` en su `.env` para evitar colisión de routers Traefik sobre la raíz y el wildcard.

### 5.4. Desplegar y verificar Modo Stealth + Anti-Indexación + Salud

1. Hacé clic en **Deploy** en Dokploy y seguí los logs de construcción (el primer build de `Dockerfile.backend` incluye LibreOffice y puede tardar 3–5 minutos).
2. Una vez que todos los servicios (`db`, `backend`, `frontend`, `stealth-catchall`) figuren saludables (**Healthy / Running**), ejecutá las siguientes verificaciones desde tu terminal (o desde el VPS):

```bash
# 1. Raíz creditmanager.com.ar -> DEBE devolver 404 + X-Robots-Tag
curl -i https://creditmanager.com.ar/

# 2. Subdominio inexistente -> DEBE devolver 404 + X-Robots-Tag (con certificado SSL Wildcard válido)
curl -i https://no-existe-test.creditmanager.com.ar/

# 3. Terminal activa -> DEBE devolver 200 y cabecera X-Robots-Tag: noindex, nofollow, noarchive, nosnippet
curl -I https://t-empresa1.creditmanager.com.ar/

# 4. robots.txt -> DEBE devolver User-agent: * / Disallow: /
curl -i https://t-empresa1.creditmanager.com.ar/robots.txt

# 5. Meta tag en index.html
curl -s https://t-empresa1.creditmanager.com.ar/ | grep -i "robots"

# 6. Endpoints de documentación Swagger/OpenAPI ocultos en producción -> DEBEN devolver 404
curl -s -o /dev/null -w "docs:%{http_code}\n" https://t-empresa1.creditmanager.com.ar/docs
curl -s -o /dev/null -w "redoc:%{http_code}\n" https://t-empresa1.creditmanager.com.ar/redoc
curl -s -o /dev/null -w "openapi:%{http_code}\n" https://t-empresa1.creditmanager.com.ar/openapi.json

# 7. Healthcheck API (debe responder 200 y contener X-Robots-Tag)
curl -i https://t-empresa1.creditmanager.com.ar/api/v1/health
```

**Resultados esperados**:
* `https://creditmanager.com.ar/` → `HTTP/2 404` y `x-robots-tag: noindex, nofollow, noarchive, nosnippet`.
* `https://no-existe-test.creditmanager.com.ar/` → `HTTP/2 404` con certificado TLS emitido para `creditmanager.com.ar` / `*.creditmanager.com.ar`.
* `https://t-empresa1.creditmanager.com.ar/robots.txt` → `User-agent: *` y `Disallow: /`.
* `/docs`, `/redoc`, `/openapi.json` → `404`.
* Prueba funcional recomendada: iniciá sesión en `https://t-empresa1.creditmanager.com.ar` y verificá la subida de un ZIP/archivo de prueba **> 100 MB** (por ejemplo 120–150 MB) para confirmar extremo a extremo que la nube gris + Nginx + Gunicorn + `API_MAX_SINGLE_FILE_MB=500` operan sin HTTP 413 ni timeouts.

---

## Etapa 6 — Migración Inicial desde Windows (`localhost:5433`) al VPS

Este procedimiento exporta la base PostgreSQL local de Windows (`localhost:5433` / `credit_manager`) y únicamente la lista blanca de carpetas operativas de `data/` (`uploads`, `certs`, `papeleria`, `public`, `legajos`), **excluyendo automáticamente cualquier carpeta ajena o de importación histórica** y archivos efímeros (`*.lock`, `.jwt_secret_key`, `*.db`).

### 6.1. Exportación en Windows (`scripts/export_migration.ps1`)

Abrí PowerShell en `d:\Repositorios\Credit_Manager` (con el PostgreSQL local encendido en `localhost:5433`):

```powershell
# Si pg_dump.exe está instalado en Windows (PostgreSQL client tools):
.\scripts\export_migration.ps1 `
  -DbHost localhost `
  -DbPort 5433 `
  -DbName credit_manager `
  -DbUser postgres `
  -OutputDir .\migration_export
```

Si **no** tenés `pg_dump.exe` instalado en Windows pero la base corre en Docker local, pasá el nombre del contenedor de PostgreSQL con `-DockerDbContainer` (el script ejecutará `pg_dump` dentro del contenedor por el puerto interno `5432`, sin corrupción binaria de PowerShell):

```powershell
# Ejemplo usando el contenedor local de PostgreSQL (verificá el nombre con: docker ps)
.\scripts\export_migration.ps1 `
  -DbName credit_manager `
  -DbUser postgres `
  -DockerDbContainer <NOMBRE_CONTENEDOR_DB_LOCAL> `
  -OutputDir .\migration_export
```

Verificá los archivos generados en `.\migration_export`:
* `credit_manager.dump` (dump PostgreSQL en formato custom)
* `data_migration.tar.gz` (solo la lista blanca operativa: `uploads`, `certs`, `papeleria`, `public`, `legajos`)
* `SHA256SUMS.txt` (hashes de integridad)

Podés confirmar qué carpetas raíz quedaron incluidas en el archivo empaquetado:

```powershell
tar -tzf .\migration_export\data_migration.tar.gz | ForEach-Object { ($_ -split '/')[0] } | Select-Object -Unique
# Solo debe listar subcarpetas dentro de: uploads, certs, papeleria, public, legajos
```

### 6.2. Transferencia segura al VPS (`scp`)

Desde PowerShell en `d:\Repositorios\Credit_Manager`:

```powershell
ssh root@<IP_VPS_HETZNER> "mkdir -p /root/migration_import && chmod 700 /root/migration_import"

scp .\migration_export\credit_manager.dump `
    .\migration_export\data_migration.tar.gz `
    .\migration_export\SHA256SUMS.txt `
    root@<IP_VPS_HETZNER>:/root/migration_import/
```

### 6.3. Restauración en el VPS (`scripts/import_migration.sh`)

Conectate por SSH al VPS:

```bash
ssh root@<IP_VPS_HETZNER>
```

1. Identificá los nombres exactos de los contenedores `backend` y `db` de la terminal (`cm_t_empresa1`) y el path del script dentro del repo clonado por Dokploy (o copiá `scripts/import_migration.sh` a `/opt/creditmanager/scripts/`):

```bash
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"
```

2. **Detené el contenedor `backend`** antes de restaurar la base de datos (evita conexiones activas que bloqueen `DROP/RESTORE` durante `pg_restore --clean --if-exists`):

```bash
BACKEND_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E '^cm_t_empresa1[-_]backend([-_][0-9]+)?$' | head -n1)
DB_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E '^cm_t_empresa1[-_]db([-_][0-9]+)?$' | head -n1)

echo "Backend: $BACKEND_CONTAINER | DB: $DB_CONTAINER"
docker stop "$BACKEND_CONTAINER"
```

3. Descargá/ubicá `import_migration.sh` en `/opt/creditmanager/scripts/` (o desde el código del proyecto en `/etc/dokploy/compose/.../code/scripts/import_migration.sh`), dale permisos de ejecución y ejecutalo como `root`:

```bash
# Ejemplo ubicando el script en /opt/creditmanager/scripts/import_migration.sh
chmod +x /opt/creditmanager/scripts/import_migration.sh

/opt/creditmanager/scripts/import_migration.sh \
  --dump /root/migration_import/credit_manager.dump \
  --data-archive /root/migration_import/data_migration.tar.gz \
  --target-data-dir /opt/creditmanager/terminals/t-empresa1/data \
  --db-container "$DB_CONTAINER" \
  --db-user cm_empresa1_user \
  --db-name cm_empresa1_db \
  --verify-sha256 /root/migration_import/SHA256SUMS.txt
```

El script realiza automáticamente:
* Validación de checksums `SHA256SUMS.txt`.
* Restauración con `pg_restore --clean --if-exists --no-owner --no-acl` dentro de la base aislada de la terminal.
* Extracción limpia fusionando únicamente las carpetas de la lista blanca operativa sin anidar subdirectorios ajenos.
* Aplicación estricta de permisos Linux:
  * `chown -R 10001:10001 /opt/creditmanager/terminals/t-empresa1/data`
  * `chmod 750 /opt/creditmanager/terminals/t-empresa1/data/certs/arca`
  * `chmod 600 /opt/creditmanager/terminals/t-empresa1/data/certs/arca/*.key` (si existen llaves privadas ARCA).

4. Verificá los permisos y reiniciá el contenedor `backend` (y `frontend` por si depende de la salud del backend):

```bash
ls -ld /opt/creditmanager/terminals/t-empresa1/data
ls -ld /opt/creditmanager/terminals/t-empresa1/data/certs/arca
ls -la /opt/creditmanager/terminals/t-empresa1/data/certs/arca

docker start "$BACKEND_CONTAINER"
```

5. Limpiá los archivos temporales sensibles de `/root/migration_import` una vez validado el acceso en `https://t-empresa1.creditmanager.com.ar`:

```bash
rm -rf /root/migration_import
```

---

## Etapa 7 — Backups Diarios Automáticos en Cloudflare R2 y Prueba de Restore

La estrategia de respaldo combina **dos capas complementarias**:
1. **Base de datos PostgreSQL**: Backup nativo programado desde **Dokploy** hacia Cloudflare R2.
2. **Archivos persistentes (`data/`)**: Cron diario en el VPS con **`scripts/backup_data_r2.sh`** usando **`rclone`** (legajos PDF, uploads, papelería, logo/archivos públicos y certificados ARCA, excluyendo carpetas no operativas y locks).

### 7.1. Backup diario nativo de PostgreSQL desde Dokploy hacia R2

1. En Dokploy, andá a **Settings → Destinations → Add Destination** (S3 Compatible):
   * **Name**: `cloudflare-r2-creditmanager`
   * **Provider / Type**: `S3` / `Cloudflare R2`
   * **Access Key ID**: `<R2_ACCESS_KEY_ID>`
   * **Secret Access Key**: `<R2_SECRET_ACCESS_KEY>`
   * **Bucket**: `creditmanager-backups`
   * **Region**: `auto`
   * **Endpoint**: `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`
2. Guardá y usá **Test Connection** para confirmar conectividad con R2.
3. Entrá al proyecto `CreditManager-Prod` → servicio `terminal-empresa1` → pestaña **Backups** → **Add Backup**:
   * **Destination**: `cloudflare-r2-creditmanager`
   * **Database Type**: `Postgres`
   * **Service Name**: `db` (nombre del servicio Postgres en `docker-compose.prod.yml`)
   * **Database Name**: `cm_empresa1_db`
   * **Database User**: `cm_empresa1_user`
   * **Prefix**: `terminals/t-empresa1/postgres/`
   * **Schedule (Cron)**: `0 3 * * *` *(todos los días a las 03:00 AM hora local)*
   * **Keep Latest Count**: `30` (retención de 30 días)
   * **Enabled**: Activado.
4. Ejecutá un **Manual Backup** inmediato y verificá en Cloudflare R2 que aparezca el archivo bajo `terminals/t-empresa1/postgres/`.

### 7.2. Instalación de `rclone` y configuración del script `backup_data_r2.sh`

En el VPS por SSH:

```bash
# 1. Instalar rclone oficial
curl -fsSL https://rclone.org/install.sh | bash
rclone version

# 2. Copiar o vincular scripts/backup_data_r2.sh en /opt/creditmanager/scripts/
mkdir -p /opt/creditmanager/scripts /etc/creditmanager /var/log/creditmanager
# (Copiá scripts/backup_data_r2.sh desde el repo o mediante scp a /opt/creditmanager/scripts/backup_data_r2.sh)
chmod 750 /opt/creditmanager/scripts/backup_data_r2.sh
```

Creá el archivo de credenciales protegido por terminal (`/etc/creditmanager/r2-t-empresa1.env`):

```bash
cat << 'EOF' > /etc/creditmanager/r2-t-empresa1.env
TERMINAL_ID=t-empresa1
DATA_DIR=/opt/creditmanager/terminals/t-empresa1/data
R2_ACCOUNT_ID=<R2_ACCOUNT_ID>
R2_BUCKET=creditmanager-backups
R2_ENDPOINT_URL=https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<R2_ACCESS_KEY_ID>
R2_SECRET_ACCESS_KEY=<R2_SECRET_ACCESS_KEY>
R2_RETENTION_DAYS=30
BACKUP_MODE=both
EOF

chmod 600 /etc/creditmanager/r2-t-empresa1.env
```

> [!NOTE]
> `scripts/backup_data_r2.sh` configura `rclone` al vuelo mediante variables de entorno `RCLONE_CONFIG_R2_*`, sin requerir editar `~/.config/rclone/rclone.conf`. Subirá un snapshot comprimido fechado a `terminals/t-empresa1/snapshots/data_t-empresa1_YYYYMMDD_HHMMSS.tar.gz` (con retención `R2_RETENTION_DAYS`) y sincronizará incrementalmente `uploads`, `certs`, `papeleria`, `public` y `legajos` en `terminals/t-empresa1/latest/`.

### 7.3. Prueba manual (`--dry-run` y real) y alta del Cron diario

```bash
# Simulación sin subir cambios
/opt/creditmanager/scripts/backup_data_r2.sh --env-file /etc/creditmanager/r2-t-empresa1.env --dry-run

# Primera ejecución real
/opt/creditmanager/scripts/backup_data_r2.sh --env-file /etc/creditmanager/r2-t-empresa1.env
```

Agregá la tarea programada diaria en `/etc/cron.d/creditmanager-backups` (a las 03:30 AM, después del dump de PostgreSQL de las 03:00 AM):

```bash
cat << 'EOF' > /etc/cron.d/creditmanager-backups
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

30 3 * * * root /opt/creditmanager/scripts/backup_data_r2.sh --env-file /etc/creditmanager/r2-t-empresa1.env >> /var/log/creditmanager/backup-t-empresa1.log 2>&1
EOF

chmod 644 /etc/cron.d/creditmanager-backups
```

### 7.4. Procedimiento de Prueba de Restore (Verificación Obligatoria)

Un backup sin prueba de restauración no garantiza continuidad operativa. Al menos una vez tras el alta (y trimestralmente):

```bash
# 1. Listar snapshots disponibles en R2 usando el archivo de entorno protegido
set -a && source /etc/creditmanager/r2-t-empresa1.env && set +a
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT_URL"
export RCLONE_CONFIG_R2_ACL=private

rclone ls "r2:${R2_BUCKET}/terminals/t-empresa1/snapshots/"
rclone ls "r2:${R2_BUCKET}/terminals/t-empresa1/postgres/"

# 2. Descargar el último snapshot de archivos a un directorio temporal de verificación
mkdir -p /tmp/restore_test
SNAPSHOT=$(rclone lsf "r2:${R2_BUCKET}/terminals/t-empresa1/snapshots/" --files-only | sort | tail -n1)
rclone copy "r2:${R2_BUCKET}/terminals/t-empresa1/snapshots/${SNAPSHOT}" /tmp/restore_test/

# 3. Verificar integridad del .tar.gz y comprobar presencia de certificados ARCA y legajos
tar -tzf "/tmp/restore_test/${SNAPSHOT}" | head -n 30
tar -tzf "/tmp/restore_test/${SNAPSHOT}" | grep "certs/arca"

# 4. Limpiar prueba temporal
rm -rf /tmp/restore_test
```

En caso de desastre real, descargás el último `.dump` de `postgres/` y el último `.tar.gz` de `snapshots/` y ejecutás `scripts/import_migration.sh` apuntando a la terminal a recuperar.

---

## Etapa 8 — Alta de una Segunda Empresa/Terminal Aislada en 5 Minutos

Para incorporar una nueva empresa (ej. **`t-empresa2`**) totalmente aislada en el mismo VPS (sin compartir base de datos, archivos, certificados ARCA ni secretos):

### Checklist rápido (5 minutos)

1. **DNS en Cloudflare (~1 min)**:
   * En `creditmanager.com.ar` → **DNS → Records → Add record**:
     * Tipo: `A` | Name: `t-empresa2` | IPv4: `<IP_VPS_HETZNER>` | Proxy: **DNS Only (Nube gris)**.
2. **Carpeta de datos en el VPS (~1 min)**:
   ```bash
   ssh root@<IP_VPS_HETZNER> "mkdir -p /opt/creditmanager/terminals/t-empresa2/data/{uploads,public,papeleria,legajos,certs/arca/.locks} && chown -R 10001:10001 /opt/creditmanager/terminals/t-empresa2/data && chmod 750 /opt/creditmanager/terminals/t-empresa2/data/certs/arca"
   ```
3. **Generar nuevo secreto JWT (~10 seg)**:
   ```bash
   ssh root@<IP_VPS_HETZNER> "openssl rand -hex 32"
   ```
4. **Crear nuevo Stack Compose en Dokploy (~2 min)**:
   * En el proyecto `CreditManager-Prod` → **Create Service → Compose**:
     * **Name**: `terminal-empresa2`
     * **Source**: GitHub `JuanMCarini/Credit_Manager` (`main`), **Compose Path**: `docker-compose.prod.yml`.
   * En **Environment**, pegá la plantilla de `.env.prod.example` con valores propios y **SIN `COMPOSE_PROFILES=catchall`**:
     ```env
     COMPOSE_PROJECT_NAME=cm_t_empresa2
     TERMINAL_ID=t-empresa2
     TERMINAL_SUBDOMAIN=t-empresa2
     APP_DOMAIN=creditmanager.com.ar
     APP_DOMAIN_REGEX=creditmanager\.com\.ar
     TRAEFIK_CERT_RESOLVER=letsencrypt
     TERMINAL_DATA_DIR=/opt/creditmanager/terminals/t-empresa2/data
     # NO activar COMPOSE_PROFILES=catchall en terminales adicionales

     ENV=production
     API_SECRET_KEY=<NUEVA_SALIDA_DE_openssl_rand_hex_32>
     API_ACCESS_TOKEN_EXPIRE_MINUTES=120
     API_MAX_SINGLE_FILE_MB=500
     API_MAX_ZIP_FILES=15000
     API_ALLOWED_ORIGINS=["https://t-empresa2.creditmanager.com.ar"]
     INITIAL_ADMIN_EMAIL=admin@empresa2.com.ar
     INITIAL_ADMIN_PASSWORD=<PASSWORD_ADMIN_EMPRESA2>

     DB_USER=cm_empresa2_user
     DB_PASSWORD=<PASSWORD_DB_EMPRESA2>
     DB_NAME=cm_empresa2_db
     DB_HOST=db
     DB_PORT=5432

     COMPANY_RAZON_SOCIAL="Segunda Empresa S.A."
     COMPANY_CUIT=30999999999
     COMPANY_DOMICILIO="Domicilio Empresa 2"
     COMPANY_EMAIL_CONTACTO="contacto@empresa2.com.ar"
     COMPANY_TELEFONO="+54 9 11 0000-0000"
     COMPANY_BANK_ACCOUNT="CC $ 00000000"
     COMPANY_BANK_NAME="Banco"
     COMPANY_CBU="0000000000000000000000"
     COMPANY_DIA_CORTE=28
     ```
   * Hacé clic en **Deploy**. Traefik reutilizará automáticamente el certificado SSL Wildcard `*.creditmanager.com.ar` para `https://t-empresa2.creditmanager.com.ar`.
5. **Configurar Backup R2 propio para `t-empresa2` (~1 min)**:
   * En Dokploy → servicio `terminal-empresa2` → **Backups → Add Backup**: Postgres `db` / `cm_empresa2_db`, destino `cloudflare-r2-creditmanager`, prefijo `terminals/t-empresa2/postgres/`, cron `10 3 * * *`, retención `30`.
   * En el VPS, creá `/etc/creditmanager/r2-t-empresa2.env` (copiando `r2-t-empresa1.env` cambiando `TERMINAL_ID=t-empresa2` y `DATA_DIR=/opt/creditmanager/terminals/t-empresa2/data`, `chmod 600`) y sumá su línea al cron `/etc/cron.d/creditmanager-backups`:
     ```cron
     45 3 * * * root /opt/creditmanager/scripts/backup_data_r2.sh --env-file /etc/creditmanager/r2-t-empresa2.env >> /var/log/creditmanager/backup-t-empresa2.log 2>&1
     ```

6. **Verificación final de la nueva terminal**:
   ```bash
   curl -I https://t-empresa2.creditmanager.com.ar/
   curl -i https://t-empresa2.creditmanager.com.ar/robots.txt
   curl -s -o /dev/null -w "docs:%{http_code}\n" https://t-empresa2.creditmanager.com.ar/docs
   ```
   Debe responder `200` con `X-Robots-Tag`, `Disallow: /` en `robots.txt`, `404` en `/docs` y una base de datos completamente vacía lista para operar (o para restaurar una migración propia con `scripts/import_migration.sh`).

---

## Referencia Rápida de Resolución de Problemas (Troubleshooting)

| Síntoma | Causa probable | Solución |
| :--- | :--- | :--- |
| Contenedor `backend` reinicia al arrancar (`ValidationError` en `API_ALLOWED_ORIGINS`) | `API_ALLOWED_ORIGINS` vacío o sin formato JSON array. | Definir `API_ALLOWED_ORIGINS=["https://t-empresaX.creditmanager.com.ar"]`. |
| Contenedor `backend` falla en `ENV=production` por `API_SECRET_KEY` | Clave vacía, `< 32` caracteres o igual a los placeholders inseguros. | Generar con `openssl rand -hex 32` (64 chars). |
| Error `HTTP 413 Request Entity Too Large` al subir ZIP > 100 MB | Registro DNS en Cloudflare está en **nube naranja (Proxied)**. | Cambiar el registro `A` en Cloudflare a **nube gris (`DNS Only`)**. |
| Error `PermissionError` al subir legajos o firmar con ARCA en Linux | La carpeta `data/` en el host pertenece a `root:root` en lugar de `10001:10001`. | Ejecutar `chown -R 10001:10001 /opt/creditmanager/terminals/<TERMINAL_ID>/data` y `chmod 750 .../certs/arca`. |
| Raíz `creditmanager.com.ar` da error de ruta o colisión entre terminales | Falta `COMPOSE_PROFILES=catchall` o está activado en más de un stack. | Activar `COMPOSE_PROFILES=catchall` en **exactamente un** stack del VPS. |
| Certificado SSL no se emite o falla desafío ACME | Token `CF_DNS_API_TOKEN` sin permiso `Zone:DNS:Edit` o nameservers no delegados en NIC.ar. | Verificar delegación en NIC.ar y logs con `docker logs dokploy-traefik`. |
