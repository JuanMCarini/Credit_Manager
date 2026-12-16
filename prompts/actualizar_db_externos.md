# Prompt: Actualización segura de Base de Datos (Módulo Externos / Originación)

> Copiá y pegá este prompt en el agente dentro de cada copia del proyecto **después** de haber realizado el `git pull` / `git merge` de los cambios de la rama `externos`.

---

```markdown
Necesito actualizar de forma segura e idempotente la base de datos de **esta instancia específica** del proyecto tras haber incorporado los cambios del módulo de originación y acceso externo (rama `externos`), preservando todos los datos existentes y **sin modificar el código ni el repositorio git**.

Reglas obligatorias durante todo el proceso:
- **No imprimas ni expongas secretos** del `.env` (`DB_PASSWORD`, `API_SECRET_KEY`, contraseñas, tokens).
- **Prohibido ejecutar acciones destructivas** (`DROP`, `TRUNCATE`, `DELETE` masivos o scripts como `scripts/reset_and_seed_db.py`).
- **Frená y consultame** ante cualquier error, warning en consola o discrepancia inesperada.

Seguí exactamente estos pasos en orden:

---

### Paso 1 — Identificación de la instancia y backup obligatorio (multi-instancia)
1. Inspeccioná `.env` (sin mostrar contraseñas/claves) y `docker-compose.yml` para confirmar a qué instancia pertenece esta carpeta:
   - `COMPOSE_PROJECT_NAME`
   - `COMPANY_RAZON_SOCIAL`
   - `DB_NAME`, `DB_USER`, `DB_HOST`, `DB_PORT`, `HOST_PORT_DB`
2. Verificá cómo está corriendo esta copia:
   - Si usa Docker Compose, corré `docker compose ps` y confirmá el estado de los servicios `db` y `backend`.
   - Si corre en entorno local, verificá el `venv` activo y si usa PostgreSQL o SQLite (`DATABASE_SETTINGS.database_url`).
3. **Advertencia multi-instancia:** Confirmá explícitamente que la conexión apunta **únicamente** a la base de datos de esta instancia (verificando `COMPOSE_PROJECT_NAME`, `DB_NAME` y `HOST_PORT_DB` / `DB_PORT`) para evitar impactar otra copia corriendo en el mismo equipo.
4. **Backup obligatorio antes de tocar la base de datos:**
   - **PostgreSQL en Docker:**
     `docker compose exec -T db pg_dump -U <DB_USER> -d <DB_NAME> -F c > backup_pre_externos_YYYYMMDD_HHMM.dump`
     (reemplazando `<DB_USER>`, `<DB_NAME>` y la fecha/hora real; verificá que el archivo `.dump` exista y tenga tamaño `> 0`).
   - **PostgreSQL local:** ejecutá el `pg_dump` equivalente apuntando a `DB_HOST` y `HOST_PORT_DB` (o `DB_PORT`), verificando que el archivo exista y tenga tamaño `> 0`.
   - **SQLite:** hacé una copia física del archivo `.db` con timestamp antes de continuar.

---

### Paso 2 — Diagnóstico previo del esquema (solo lectura)
Antes de aplicar cambios, inspeccioná el estado actual de la base de datos y reportámelo:
1. **Enums en PostgreSQL** (`pg_type` + `pg_enum` para `tiporolenum`, `modoalcanceexternoenum`, `estadocredito`, `estadocuota`):
   - Verificá específicamente si `tiporolenum` almacena **nombres** (`ADMINISTRADOR`, `GERENTE`, etc.) o **valores/etiquetas** (`Administrador`, `Gerente`, etc.).
2. **Columnas actuales** de las tablas `usuarios`, `creditos` y `documentos_legajo`.
3. **Existencia de tablas N:M**: `usuarios_socios` y `usuarios_comercializadores_asignados`.
4. **Filas actuales en `roles`**.
5. **Conteo previo de cuotas elegibles**: cuántas cuotas de créditos en estado `RECHAZADO` (sin cobranzas, sin liquidaciones, sin cesiones `VENTA` y con `estado_cesion` en `NO_VENDIDA`/`NO_COMPRADA`) pasarían a `ANULADA`.

---

### Paso 3 — Ejecución de la migración idempotente (usando el código ya mergeado)
1. Verificá primero en el código local que existan y estén actualizados:
   - `ensure_auth_schema` en `src/database/models/auth.py`
   - `ensure_creditos_schema` en `src/database/models/creditos/creditos.py`
   - Confirmá que ambos incluyan el `conn.commit()` explícito tras `ALTER TYPE` / `CREATE TYPE` bajo `AUTOCOMMIT` (necesario para `pg8000`).
   - **Si falta alguno o no tiene el fix de `pg8000`, frená y avisame antes de ejecutar nada contra la DB.**
2. Ejecutá la migración desde el entorno correcto de esta instancia (dentro de `docker compose exec backend python ...` si corre en Docker, o con el `venv` local apuntando a la DB de esta copia), ejecutando en este orden exacto:
   1. `Base.metadata.create_all(bind=engine)` (de `src.database.connection`)
   2. `ensure_auth_schema(engine)` (de `src.database.models.auth`)
   3. `ensure_creditos_schema(engine)` (de `src.database.models.creditos.creditos`)
   4. `seed_admin()` (de `src.database.seed_admin`) — solo para insertar los roles faltantes en `roles` sin modificar usuarios existentes ni pisar contraseñas del admin si ya existe.
3. **Checklist exacto de cambios esperados** (verificá que todos se hayan aplicado sin warnings; si alguno fallara, informame antes de aplicar DDL manual):
   - **Enums PostgreSQL** (en `AUTOCOMMIT` + `commit()` explícito):
     - `tiporolenum`: agregados los 3 roles externos respetando la convención detectada en el Paso 2 (`GERENTE_EXTERNO` / `ANALISTA_EXTERNO` / `COMERCIALIZADOR` o `'Gerente Externo'` / `'Analista Externo'` / `'Comercializador'`).
     - `modoalcanceexternoenum`: creado con `'PROPIO'`, `'SUBGRUPO'`, `'TODO_SOCIO'` (o actualizados sus valores faltantes).
     - `estadocredito`: agregados `'CARGANDO'`, `'PENDIENTE_ANALISIS'`, `'OBSERVADO'`, `'ANALIZADO'`.
     - `estadocuota`: agregado `'ANULADA'`.
   - **Columnas e índices nuevos:**
     - `usuarios.supervisor_id` (`INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL`) + índice `ix_usuarios_supervisor_id`.
     - `usuarios.comercializador_id` (`INTEGER NULL REFERENCES comercializadores(id) ON DELETE SET NULL`) + índice `ix_usuarios_comercializador_id`.
     - `usuarios.modo_alcance` (`modoalcanceexternoenum NULL` en PostgreSQL; `VARCHAR(50) NULL` en SQLite).
     - `creditos.creado_por_usuario_id` (`INTEGER NULL REFERENCES usuarios(id) ON DELETE SET NULL`) + índice `ix_creditos_creado_por_usuario_id`.
     - `documentos_legajo.es_legajo_firmado` (`BOOLEAN NOT NULL DEFAULT FALSE`).
   - **Tablas nuevas N:M:**
     - `usuarios_socios` (`usuario_id` FK `usuarios.id` `ON DELETE CASCADE`, `socio_comercial_id` FK `socios_comerciales.id` `ON DELETE CASCADE`, PK compuesta).
     - `usuarios_comercializadores_asignados` (`analista_usuario_id` FK `usuarios.id` `ON DELETE CASCADE`, `comercializador_usuario_id` FK `usuarios.id` `ON DELETE CASCADE`, PK compuesta).
   - **Datos y seeds:**
     - Tabla `roles`: los 10 roles de `TipoRolEnum` presentes (los 7 anteriores intactos + los 3 nuevos).
     - Tabla `cuotas`: cuotas de créditos `RECHAZADO` elegibles alineadas a `ANULADA`.

---

### Paso 4 — Verificación post-actualización
1. Re-inspeccioná `pg_enum`, columnas, índices, tablas N:M y filas de `roles` para confirmar que el 100% del checklist del Paso 3 está presente.
2. Ejecutá una prueba de lectura de solo lectura vía SQLAlchemy consultando `Rol`, `Usuario`, `Credito` y `DocumentoLegajo` para confirmar que no hay `LookupError` ni errores de deserialización de enums y que los registros existentes siguen íntegros.
3. Verificá que `src/api/main.py` invoque `ensure_auth_schema(engine)` antes de `ensure_creditos_schema(engine)` dentro de `lifespan`.
4. **No reinicies servicios ni contenedores productivos sin mi confirmación.** Cuando termines la verificación, preguntame si querés reiniciar/reconstruir (por ejemplo `docker compose up -d --build backend frontend` si corre con Docker).

---

### Paso 5 — Resumen final obligatorio
Entregame un reporte breve con:
1. Instancia (`COMPOSE_PROJECT_NAME` / `COMPANY_RAZON_SOCIAL`) y base de datos (`DB_NAME`, host/puerto) actualizada.
2. Ruta y tamaño del backup generado.
3. Comparativa antes vs. después (enums, columnas, índices, tablas N:M y filas de `roles`).
4. Cantidad de cuotas de créditos `RECHAZADO` actualizadas a `ANULADA`.
5. Resultado de la verificación de lectura ORM y confirmación de que no hubo errores ni pérdida de datos.
```
