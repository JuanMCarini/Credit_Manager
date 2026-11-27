import { createSeedData } from './seedData.js';
import { DEFAULT_ADMIN_USER } from './auth.js';

const EMPTY_TOKEN = '__EMPTY__';
const INGRESO_TYPES = new Set(['Ingreso', 'Rescate FCI', 'Egresos de plazo fijo']);

function isEmptyVal(val) {
  return val === null || val === undefined || String(val).trim() === '' || String(val).trim() === '-';
}

function splitTokens(param) {
  if (!param) return [];
  return String(param)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchesMultiToken(val, tokens) {
  if (!tokens || tokens.length === 0) return true;
  const empty = isEmptyVal(val);
  if (empty) return tokens.includes(EMPTY_TOKEN);
  return tokens.includes(String(val));
}

function matchesNumericRange(val, minStr, maxStr) {
  const num = Number(val ?? 0);
  if (minStr !== null && minStr !== undefined && minStr !== '') {
    const min = Number(minStr);
    if (!Number.isNaN(min) && num < min) return false;
  }
  if (maxStr !== null && maxStr !== undefined && maxStr !== '') {
    const max = Number(maxStr);
    if (!Number.isNaN(max) && num > max) return false;
  }
  return true;
}

function sortRows(rows, sortBy, sortDir, getterMap = {}) {
  if (!sortBy) return rows;
  const dir = sortDir === 'desc' ? -1 : 1;
  const getter = getterMap[sortBy] || ((row) => row[sortBy]);
  return [...rows].sort((a, b) => {
    const va = getter(a);
    const vb = getter(b);
    if (va === vb) return 0;
    if (va === null || va === undefined || va === '') return 1;
    if (vb === null || vb === undefined || vb === '') return -1;
    if (typeof va === 'number' && typeof vb === 'number') {
      return (va - vb) * dir;
    }
    return String(va).localeCompare(String(vb), 'es', { sensitivity: 'base', numeric: true }) * dir;
  });
}

function collectAvailable(rows, getter) {
  const set = new Set();
  let hasEmpty = false;
  for (const row of rows) {
    const val = getter(row);
    if (isEmptyVal(val)) {
      hasEmpty = true;
    } else {
      set.add(String(val));
    }
  }
  const sorted = Array.from(set).sort();
  if (hasEmpty) sorted.push(EMPTY_TOKEN);
  return sorted;
}

export async function installMockApi(page, options = {}) {
  const seed = options.seed || createSeedData();
  const capturedRequests = [];

  function filterCobranzas(rows, params, ignoreKey = null) {
    const procesoIds = splitTokens(params.get('proceso_id'));
    const idCobranza = params.get('id_cobranza');
    const cuil = params.get('cuil');
    const creditoIds = splitTokens(params.get('credito_id'));
    const cuotaNros = splitTokens(params.get('cuota_nro'));
    const tipos = splitTokens(params.get('tipo'));
    const vtoDates = splitTokens(params.get('vto_dates'));
    const pagoDates = splitTokens(params.get('pago_dates'));

    return rows.filter((row) => {
      if (ignoreKey !== 'proceso_id' && !matchesMultiToken(row['Proceso ID'], procesoIds)) return false;
      if (ignoreKey !== 'id_cobranza' && idCobranza && !String(row.ID).includes(idCobranza)) return false;
      if (ignoreKey !== 'cuil' && cuil && !String(row['Cliente CUIL'] || '').toLowerCase().includes(cuil.toLowerCase())) return false;
      if (ignoreKey !== 'credito_id' && !matchesMultiToken(row['Credito ID'], creditoIds)) return false;
      if (ignoreKey !== 'cuota_nro' && !matchesMultiToken(row['Cuota Nro'], cuotaNros)) return false;
      if (ignoreKey !== 'tipo' && !matchesMultiToken(row.Tipo, tipos)) return false;
      if (ignoreKey !== 'vto_dates' && !matchesMultiToken(row['Fecha Vencimiento'], vtoDates)) return false;
      if (ignoreKey !== 'pago_dates' && !matchesMultiToken(row['Fecha Emision'], pagoDates)) return false;
      if (ignoreKey !== 'capital' && !matchesNumericRange(row.Capital, params.get('capital_min'), params.get('capital_max'))) return false;
      if (ignoreKey !== 'interes' && !matchesNumericRange(row.Interes, params.get('interes_min'), params.get('interes_max'))) return false;
      if (ignoreKey !== 'iva' && !matchesNumericRange(row.IVA, params.get('iva_min'), params.get('iva_max'))) return false;
      if (ignoreKey !== 'total' && !matchesNumericRange(row.Total, params.get('total_min'), params.get('total_max'))) return false;
      return true;
    });
  }

  function isMovIngreso(mov) {
    return INGRESO_TYPES.has(mov.concepto?.tipo_movimiento);
  }

  function filterMovimientos(rows, params, ignoreKey = null) {
    const cuentaId = params.get('cuenta_id');
    const fechaDesde = params.get('fecha_desde');
    const fechaHasta = params.get('fecha_hasta');
    const fechas = splitTokens(params.get('fechas'));
    const conceptos = splitTokens(params.get('concepto_nombre'));
    const clasificaciones = splitTokens(params.get('clasificacion_nombre'));
    const nroComp = params.get('nro_comprobante');
    const descripcion = params.get('descripcion');
    const infoAdicional = params.get('info_adicional');
    const ingresoMin = params.get('ingreso_min');
    const ingresoMax = params.get('ingreso_max');
    const egresoMin = params.get('egreso_min');
    const egresoMax = params.get('egreso_max');
    const ingresoStr = params.get('ingreso_str');
    const egresoStr = params.get('egreso_str');

    return rows.filter((row) => {
      if (cuentaId && String(row.cuenta_id) !== String(cuentaId)) return false;
      if (fechaDesde && row.fecha && row.fecha < fechaDesde) return false;
      if (fechaHasta && row.fecha && row.fecha > fechaHasta) return false;
      if (ignoreKey !== 'fechas' && !matchesMultiToken(row.fecha, fechas)) return false;
      if (ignoreKey !== 'concepto' && !matchesMultiToken(row.concepto?.name ?? null, conceptos)) return false;
      if (ignoreKey !== 'clasificacion' && !matchesMultiToken(row.concepto?.clasificacion?.name ?? null, clasificaciones)) return false;
      if (ignoreKey !== 'nro_comprobante' && nroComp && !String(row.nro_comprobante || '').toLowerCase().includes(nroComp.toLowerCase())) return false;
      if (ignoreKey !== 'descripcion' && descripcion && !String(row.descripcion || '').toLowerCase().includes(descripcion.toLowerCase())) return false;
      if (ignoreKey !== 'info_adicional' && infoAdicional && !String(row.info_adicional || '').toLowerCase().includes(infoAdicional.toLowerCase())) return false;

      const ing = isMovIngreso(row) ? Number(row.monto || 0) : 0;
      const egr = !isMovIngreso(row) ? Number(row.monto || 0) : 0;

      if (ignoreKey !== 'ingreso' && (ingresoMin || ingresoMax)) {
        if (!isMovIngreso(row)) return false;
        if (!matchesNumericRange(ing, ingresoMin, ingresoMax)) return false;
      }
      if (ignoreKey !== 'egreso' && (egresoMin || egresoMax)) {
        if (isMovIngreso(row)) return false;
        if (!matchesNumericRange(egr, egresoMin, egresoMax)) return false;
      }
      if (ignoreKey !== 'ingreso' && ingresoStr && !String(ing).includes(ingresoStr)) return false;
      if (ignoreKey !== 'egreso' && egresoStr && !String(egr).includes(egresoStr)) return false;

      return true;
    });
  }

  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const params = url.searchParams;

    capturedRequests.push({
      method,
      pathname,
      search: url.search,
      params: Object.fromEntries(params.entries()),
    });

    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    // Auth
    if (pathname === '/api/auth/login' && method === 'POST') {
      const postData = request.postData() || '';
      const form = new URLSearchParams(postData);
      const username = form.get('username');
      const password = form.get('password');
      if (!username || !password || password === 'invalid') {
        return json({ detail: 'Credenciales inválidas' }, 401);
      }
      return json({
        access_token: 'e2e-mock-jwt-token',
        token_type: 'bearer',
        user: { ...DEFAULT_ADMIN_USER, email: username },
      });
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      return json({ ok: true });
    }
    if (pathname === '/api/auth/refresh' && method === 'POST') {
      return json({ access_token: 'e2e-mock-jwt-token', user: DEFAULT_ADMIN_USER });
    }

    // MainLayout & System boot
    if (pathname === '/api/v1/health') return json({ status: 'ok' });
    if (pathname === '/api/v1/system/modules') {
      return json({ modulos: { creditos: true, cheques: true, inversores: true, finanzas: true } });
    }
    if (pathname === '/api/v1/system/arca/status') {
      return json({ alerta_vencimiento: false });
    }
    if (pathname === '/api/v1/system/company') {
      return json(seed.company);
    }
    if (pathname === '/api/v1/system/logo' || pathname === '/api/v1/system/favicon') {
      return route.fulfill({ status: 404, body: '' });
    }

    // Auxiliary 18 endpoints
    if (pathname === '/api/v1/auxiliares/provincias') return json(seed.provincias);
    if (pathname === '/api/v1/auxiliares/empleadores') return json(seed.empleadores);
    if (pathname === '/api/v1/auxiliares/socios') return json(seed.socios);
    if (pathname === '/api/v1/auxiliares/tasas_y_comisiones') return json(seed.tasasYComisiones);
    if (pathname === '/api/v1/auxiliares/relaciones') return json(seed.relaciones);
    if (pathname === '/api/v1/auxiliares/comercializadores') return json(seed.comercializadores);
    if (pathname === '/api/v1/auxiliares/comisiones_deuda') return json(seed.comisionesDeuda);
    if (pathname === '/api/v1/auxiliares/nacionalidades') return json(seed.nacionalidades);
    if (pathname === '/api/v1/auxiliares/factores_riesgo') return json(seed.factoresRiesgo);
    if (pathname === '/api/v1/auxiliares/multiplicadores_riesgo') return json(seed.multiplicadoresRiesgo);
    if (pathname === '/api/v1/auxiliares/reglas_perfiles_transaccionales') return json(seed.reglasPerfilesTransaccionales);
    if (pathname === '/api/v1/auxiliares/penalties') return json(seed.penalties);
    if (pathname === '/api/v1/auxiliares/politicas_crediticias') return json(seed.politicasCrediticias);

    if (pathname === '/api/cheques/operadores') return json(seed.operadores);
    if (pathname === '/api/finanzas/bancos') return json(seed.bancos);
    if (pathname === '/api/finanzas/cuentas') return json(seed.cuentas);
    if (pathname === '/api/finanzas/conceptos') return json(seed.conceptos);
    if (pathname === '/api/finanzas/clasificaciones') return json(seed.clasificaciones);

    // Papeleria
    if (pathname === '/api/v1/papeleria/' || pathname === '/api/v1/papeleria') {
      const cat = params.get('categoria');
      const docs = cat ? seed.papeleria.filter((d) => d.categoria === cat) : seed.papeleria;
      return json(docs);
    }
    if (pathname === '/api/v1/papeleria/system_fields') {
      return json(seed.papeleriaSystemFields);
    }

    // Creditos, Clientes, Balances, Processes
    if (pathname === '/api/v1/creditos') {
      const items = options.emptyCreditos ? [] : seed.creditos;
      return json({ items, total: items.length });
    }
    if (pathname === '/api/v1/creditos/procesos/upload-batch' && method === 'POST') {
      return json(seed.batchUploadResult);
    }
    if (pathname === '/api/v1/creditos/importacion-masiva' && method === 'POST') {
      return json(seed.batchUploadResult);
    }
    if (pathname === '/api/v1/clientes') {
      const items = options.emptyClientes ? [] : seed.clientes;
      return json({ items, total: items.length });
    }
    if (/^\/api\/v1\/clientes\/[^/]+\/cuenta_corriente$/.test(pathname)) {
      return json(seed.cuentaCorriente);
    }
    if (pathname === '/api/v1/reports/balances') {
      const isGrouped = params.get('agrupar') === 'true';
      return json(isGrouped ? seed.balancesGrouped : seed.balancesUngrouped);
    }

    // Cheques & Comprobantes
    if (pathname === '/api/cheques/' || pathname === '/api/cheques') {
      return json(seed.cheques);
    }
    if (pathname === '/api/finanzas/comprobantes') return json(seed.comprobantes);
    if (pathname === '/api/finanzas/proveedores') return json(seed.proveedores);
    if (pathname === '/api/finanzas/planes') return json(seed.planes);

    // Carteras & Liquidaciones
    if (pathname === '/api/v1/carteras') return json(seed.carteras);
    if (pathname === '/api/v1/carteras/venta/preview' && method === 'POST') {
      return json(seed.ventaPreview);
    }
    if (pathname === '/api/v1/carteras/compra/preview' && method === 'POST') {
      return json(seed.compraPreview);
    }
    if (/^\/api\/v1\/carteras\/compra\/[^/]+\/preview$/.test(pathname)) {
      return json(seed.compraPreview);
    }
    if (pathname === '/api/v1/liquidaciones' || pathname === '/api/v1/liquidaciones/') {
      return json(seed.liquidaciones);
    }
    if (pathname === '/api/v1/liquidaciones/compradores') {
      return json(seed.liquidacionCompradores);
    }
    if (pathname === '/api/v1/liquidaciones/preview' && method === 'POST') {
      return json(seed.liquidacionPreview);
    }

    // Facturacion & ARCA
    if (pathname === '/api/v1/facturacion/pendientes') {
      return json({ items: seed.facturacionPendientes, total: seed.facturacionPendientes.length });
    }
    if (pathname === '/api/v1/facturacion/ultima-fecha') {
      return json({ ultima_fecha: '2026-03-05', fecha: '2026-03-05' });
    }
    if (pathname === '/api/v1/facturacion/emitidas') {
      return json({
        items: seed.facturacionEmitidas,
        kpis: { total_emitido: 185000, cantidad: seed.facturacionEmitidas.length, total_iva: 31500, total_neto: 153500 },
      });
    }
    if (pathname === '/api/v1/facturacion/tipos-comprobante') {
      return json(seed.facturacionTiposComprobante);
    }
    if (pathname === '/api/v1/facturacion/receptores') {
      return json(seed.facturacionReceptores);
    }

    // Inversores, Series, Movimientos Deuda, Cuentas Comitentes
    if (pathname === '/api/v1/inversores/series') {
      return json({ items: seed.series, total: seed.series.length });
    }
    if (/^\/api\/v1\/inversores\/series\/[^/]+\/resumen$/.test(pathname)) {
      return json(seed.serieResumen);
    }
    if (pathname === '/api/v1/inversores' || pathname === '/api/v1/inversores/') {
      return json({ items: seed.inversores, total: seed.inversores.length });
    }
    if (pathname === '/api/v1/inversores/movimientos') {
      return json({ items: seed.movimientosDeuda, total: seed.movimientosDeuda.length });
    }
    if (pathname === '/api/v1/inversores/cuentas') {
      return json({ items: seed.cuentasComitentes, total: seed.cuentasComitentes.length });
    }

    // Procesos & Usuarios
    if (pathname === '/api/v1/procesos') return json(seed.procesos);
    if (pathname === '/api/v1/usuarios' || pathname === '/api/usuarios') return json(seed.usuarios);
    if (pathname === '/api/v1/usuarios/roles' || pathname === '/api/usuarios/roles') return json(seed.roles);

    // Server-side Cobranzas (R4 + PROJECT.md contract)
    if (pathname === '/api/v1/cobranzas') {
      const skip = Number(params.get('skip') || 0);
      const limit = Number(params.get('limit') || 1000);
      const filtered = filterCobranzas(seed.cobranzas, params);
      const sorted = sortRows(filtered, params.get('sort_by'), params.get('sort_dir'), {
        ID: (r) => Number(r.ID),
        id: (r) => Number(r.ID),
        'Proceso ID': (r) => Number(r['Proceso ID']),
        proceso_id: (r) => Number(r['Proceso ID']),
        'Cliente CUIL': (r) => r['Cliente CUIL'],
        cliente_cuil: (r) => r['Cliente CUIL'],
        'Credito ID': (r) => Number(r['Credito ID']),
        credito_id: (r) => Number(r['Credito ID']),
        'Cuota Nro': (r) => Number(r['Cuota Nro']),
        cuota_nro: (r) => Number(r['Cuota Nro']),
        'Fecha Vencimiento': (r) => r['Fecha Vencimiento'],
        fecha_vencimiento: (r) => r['Fecha Vencimiento'],
        Tipo: (r) => r.Tipo,
        tipo: (r) => r.Tipo,
        Capital: (r) => Number(r.Capital || 0),
        capital: (r) => Number(r.Capital || 0),
        Interes: (r) => Number(r.Interes || 0),
        interes: (r) => Number(r.Interes || 0),
        IVA: (r) => Number(r.IVA || 0),
        iva: (r) => Number(r.IVA || 0),
        Total: (r) => Number(r.Total || 0),
        total: (r) => Number(r.Total || 0),
        'Fecha Emision': (r) => r['Fecha Emision'],
        fecha_emision: (r) => r['Fecha Emision'],
        fecha_pago: (r) => r['Fecha Emision'],
      });
      const global_totals = filtered.reduce(
        (acc, r) => ({
          capital: acc.capital + (Number(r.Capital) || 0),
          interes: acc.interes + (Number(r.Interes) || 0),
          iva: acc.iva + (Number(r.IVA) || 0),
          total: acc.total + (Number(r.Total) || 0),
        }),
        { capital: 0, interes: 0, iva: 0, total: 0 },
      );

      const available_tipos = collectAvailable(filterCobranzas(seed.cobranzas, params, 'tipo'), (r) => r.Tipo);
      const available_vto_dates = collectAvailable(filterCobranzas(seed.cobranzas, params, 'vto_dates'), (r) => r['Fecha Vencimiento']);
      const available_pago_dates = collectAvailable(filterCobranzas(seed.cobranzas, params, 'pago_dates'), (r) => r['Fecha Emision']);
      const available_credito_ids = collectAvailable(filterCobranzas(seed.cobranzas, params, 'credito_id'), (r) => r['Credito ID']);
      const available_proceso_ids = collectAvailable(filterCobranzas(seed.cobranzas, params, 'proceso_id'), (r) => r['Proceso ID']);

      return json({
        items: sorted.slice(skip, skip + limit),
        total: filtered.length,
        available_tipos,
        available_vto_dates,
        available_pago_dates,
        available_credito_ids,
        available_proceso_ids,
        global_totals,
      });
    }

    // Server-side Bancos KPIs & Movimientos (R4 + PROJECT.md contract)
    if (/^\/api\/finanzas\/cuentas\/[^/]+\/kpis$/.test(pathname)) {
      return json({ saldo: 120000, saldo_fci: 0, saldo_plazo_fijo: 0, fecha_desde: null, fecha_hasta: null });
    }
    if (pathname === '/api/finanzas/movimientos') {
      const skip = Number(params.get('skip') || 0);
      const limit = Number(params.get('limit') || 1000);
      const filtered = filterMovimientos(seed.movimientos, params);
      const sorted = sortRows(filtered, params.get('sort_by'), params.get('sort_dir'), {
        fecha: (r) => r.fecha,
        concepto: (r) => r.concepto?.name ?? '',
        concepto_nombre: (r) => r.concepto?.name ?? '',
        clasificacion: (r) => r.concepto?.clasificacion?.name ?? '',
        clasificacion_nombre: (r) => r.concepto?.clasificacion?.name ?? '',
        nro_comprobante: (r) => r.nro_comprobante ?? '',
        descripcion: (r) => r.descripcion ?? '',
        info_adicional: (r) => r.info_adicional ?? '',
        ingreso: (r) => (isMovIngreso(r) ? Number(r.monto || 0) : 0),
        egreso: (r) => (!isMovIngreso(r) ? Number(r.monto || 0) : 0),
      });
      const global_totals = filtered.reduce(
        (acc, r) => ({
          ingresos: acc.ingresos + (isMovIngreso(r) ? Number(r.monto || 0) : 0),
          egresos: acc.egresos + (!isMovIngreso(r) ? Number(r.monto || 0) : 0),
        }),
        { ingresos: 0, egresos: 0 },
      );

      const available_dates = collectAvailable(filterMovimientos(seed.movimientos, params, 'fechas'), (r) => r.fecha);
      const available_conceptos = collectAvailable(filterMovimientos(seed.movimientos, params, 'concepto'), (r) => r.concepto?.name ?? null);
      const available_clasificaciones = collectAvailable(filterMovimientos(seed.movimientos, params, 'clasificacion'), (r) => r.concepto?.clasificacion?.name ?? null);

      return json({
        items: sorted.slice(skip, skip + limit),
        total: filtered.length,
        available_dates,
        available_conceptos,
        available_clasificaciones,
        global_totals,
      });
    }

    // Safe fallback for any other API GET calls
    if (method === 'GET') {
      return json([]);
    }
    return json({ ok: true });
  });

  return {
    seed,
    capturedRequests,
    getRequests(pathFragment) {
      return capturedRequests.filter((r) => r.pathname.includes(pathFragment));
    },
    getLastRequest(pathFragment) {
      const matches = capturedRequests.filter((r) => r.pathname.includes(pathFragment));
      return matches[matches.length - 1] || null;
    },
    clearRequests() {
      capturedRequests.length = 0;
    },
  };
}
