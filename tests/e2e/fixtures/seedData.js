export function createSeedData() {
  const socios = [
    { id: 1, razon_social: 'Socio Alpha SA', cuit: '30711111111', dia_corte: 10, anticipo_vigente: 0.1 },
    { id: 2, razon_social: 'Socio Beta SRL', cuit: '30722222222', dia_corte: 15, anticipo_vigente: 0.15 },
    { id: 3, razon_social: 'Socio Gamma SA', cuit: '30733333333', dia_corte: 20, anticipo_vigente: 0.05 },
  ];

  const provincias = [
    { id: 1, nombre: 'CABA' },
    { id: 2, nombre: 'Buenos Aires' },
    { id: 3, nombre: 'Córdoba' },
  ];

  const nacionalidades = [
    { id: 1, nombre: 'Argentina', lista_gafi: 'NO_LISTA' },
    { id: 2, nombre: 'Uruguay', lista_gafi: 'NO_LISTA' },
    { id: 3, nombre: 'Panamá', lista_gafi: 'GRIS' },
    { id: 4, nombre: 'Sin Clasificar', lista_gafi: null },
  ];

  const operadores = [
    { cuit: '20111111111', razon_social: 'Operador Uno SA', calificacion: 'EXCELENTE', telefono: '1144441111', email: 'uno@op.com' },
    { cuit: '30701234567', razon_social: 'Emisor SRL', calificacion: 'BUENO', telefono: '1144442222', email: 'emisor@op.com' },
    { cuit: '27222222222', razon_social: 'Operador Dos SRL', calificacion: 'REGULAR', telefono: '1144443333', email: 'dos@op.com' },
    { cuit: '30709999999', razon_social: 'Mi Empresa SA', calificacion: 'EXCELENTE', telefono: '1144449999', email: 'empresa@op.com' },
  ];

  const empleadores = [
    { id: 1, cuit: '30500000001', razon_social: 'Empleador Norte SA', es_pasivo: false, id_provincia: 1, socio_comercial_id: 1 },
    { id: 2, cuit: '30500000002', razon_social: 'Empleador Sur SRL', es_pasivo: true, id_provincia: 2, socio_comercial_id: 2 },
    { id: 3, cuit: '30500000003', razon_social: 'Empleador Centro SA', es_pasivo: false, id_provincia: 3, socio_comercial_id: 3 },
  ];

  const bancos = [
    { id: 1, nombre_banco: 'Banco Galicia', parser_type: 'GALICIA', socio_id: 1 },
    { id: 2, nombre_banco: 'Banco Nación', parser_type: 'NACION', socio_id: 2 },
    { id: 3, nombre_banco: 'Banco Santander', parser_type: 'SANTANDER', socio_id: 3 },
  ];

  const cuentas = [
    {
      id: 1,
      nombre: 'Cuenta Operativa Galicia',
      banco_id: 1,
      nro: '00012345-6',
      cbu: '0070001230001234567890',
      alias: 'OPERATIVA.GALICIA',
      tipo_cuenta: 'Corriente',
      moneda: 'ARS',
      banco: bancos[0],
    },
    {
      id: 2,
      nombre: 'Cuenta Recaudadora Nación',
      banco_id: 2,
      nro: '00098765-4',
      cbu: '0110009830009876543210',
      alias: 'RECAUDADORA.NACION',
      tipo_cuenta: 'Corriente',
      moneda: 'ARS',
      banco: bancos[1],
    },
    {
      id: 3,
      nombre: 'Cuenta Caja Santander',
      banco_id: 3,
      nro: '00055555-1',
      cbu: '0720005530005555511111',
      alias: 'CAJA.SANTANDER',
      tipo_cuenta: 'Caja de Ahorro',
      moneda: 'USD',
      banco: bancos[2],
    },
  ];

  const clasificaciones = [
    { id: 1, name: 'Operativo', descripcion: 'Movimientos operativos' },
    { id: 2, name: 'Impuestos', descripcion: 'Movimientos impositivos' },
    { id: 3, name: 'Financiero', descripcion: 'Movimientos de tesorería' },
  ];

  const conceptos = [
    { id: 10, name: 'Cobranza Clientes', clasificacion_id: 1, tipo_movimiento: 'Ingreso', rol_sistema: null, descripcion: 'Cobranzas', clasificacion: clasificaciones[0] },
    { id: 11, name: 'Honorarios', clasificacion_id: 1, tipo_movimiento: 'Egreso', rol_sistema: null, descripcion: 'Honorarios profesionales', clasificacion: clasificaciones[0] },
    { id: 12, name: 'Retención IIBB', clasificacion_id: 2, tipo_movimiento: 'Egreso', rol_sistema: 'RETENCION_IIBB', descripcion: 'SIRCREB', clasificacion: clasificaciones[1] },
    { id: 13, name: 'Transferencia Sin Clasif', clasificacion_id: null, tipo_movimiento: 'Ingreso', rol_sistema: 'INGRESO_NO_CLASIFICADO', descripcion: null, clasificacion: null },
  ];

  const tasasYComisiones = [
    {
      id: 1, fecha: '2026-01-10', estado: 'ACTIVA', socio_originador_id: 1, socio_intermediario_id: 2,
      colocacion_originador: 0.05, colocacion_intermediario: 0.02, cobranza_originador: 0.01, cobranza_intermediario: 0.005,
      colocacion_propia: 0.03, gasto_1_porcentaje: 0.01, gasto_1_socio_id: 1, gasto_2_porcentaje: 0, gasto_2_socio_id: null,
      porcentaje_sellado: 0.012, plazo: 12, gracia: 0, tna_c_iva: 0.85, multiplicador_punitorio: 1.5,
    },
    {
      id: 2, fecha: '2026-02-15', estado: 'INACTIVA', socio_originador_id: 2, socio_intermediario_id: 3,
      colocacion_originador: 0.04, colocacion_intermediario: 0.015, cobranza_originador: 0.01, cobranza_intermediario: 0.005,
      colocacion_propia: 0.02, gasto_1_porcentaje: 0.01, gasto_1_socio_id: 2, gasto_2_porcentaje: 0.005, gasto_2_socio_id: 3,
      porcentaje_sellado: 0.01, plazo: 18, gracia: 1, tna_c_iva: 0.92, multiplicador_punitorio: 1.5,
    },
    {
      id: 3, fecha: '2025-12-01', estado: null, socio_originador_id: 1, socio_intermediario_id: null,
      colocacion_originador: 0.06, colocacion_intermediario: 0, cobranza_originador: 0.015, cobranza_intermediario: 0,
      colocacion_propia: 0.04, gasto_1_porcentaje: 0, gasto_1_socio_id: null, gasto_2_porcentaje: 0, gasto_2_socio_id: null,
      porcentaje_sellado: 0.012, plazo: 24, gracia: 0, tna_c_iva: 0.78, multiplicador_punitorio: 2.0,
    },
  ];

  const factoresRiesgo = [
    { id: 1, codigo: 'FR-01', detalle: 'Antigüedad Laboral', peso: 0.35 },
    { id: 2, codigo: 'FR-02', detalle: 'Relación Cuota/Ingreso', peso: 0.40 },
    { id: 3, codigo: 'FR-03', detalle: 'Score Crediticio', peso: 0.25 },
  ];

  const multiplicadoresRiesgo = [
    { id: 1, id_riesgo: 'Antigüedad Laboral', codigo: 'MR-01', detalle: 'Menos de 1 año', multiplicador: 1.25, variable: 'antiguedad' },
    { id: 2, id_riesgo: 'Antigüedad Laboral', codigo: 'MR-02', detalle: 'Más de 5 años', multiplicador: 0.85, variable: 'antiguedad' },
    { id: 3, id_riesgo: 'Relación Cuota/Ingreso', codigo: 'MR-03', detalle: 'Mayor al 30%', multiplicador: 1.4, variable: 'rci' },
  ];

  const relaciones = [
    { id: 1, socio_id: 1, tabla: 'clientes', id_local: '1', id_foraneo: 'EXT-1' },
    { id: 2, socio_id: 2, tabla: 'creditos', id_local: '102', id_foraneo: 'EXT-102' },
    { id: 3, socio_id: 3, tabla: 'clientes', id_local: '3', id_foraneo: 'EXT-3' },
  ];

  const comercializadores = [
    { id: 1, nombre: 'Comercializador Central' },
    { id: 2, nombre: 'Comercializador Norte' },
    { id: 3, nombre: 'Comercializador Litoral' },
  ];

  const comisionesDeuda = [
    { id: 1, fecha: '2026-01-01', id_socio_comercial: 1, porcentaje: 0.05 },
    { id: 2, fecha: '2026-02-01', id_socio_comercial: 2, porcentaje: 0.08 },
    { id: 3, fecha: '2026-03-01', id_socio_comercial: 3, porcentaje: 0.03 },
  ];

  const reglasPerfilesTransaccionales = [
    { id: 1, id_socio_comercial: 1, cupo: 0.35, sueldo_tipo: 'NETO', asignacion_familiar: true, horas_extras: false, vacaciones: false, otros: false, descuentos_voluntarios: false, cap_min: 10000, cap_max: 500000 },
    { id: 2, id_socio_comercial: 2, cupo: 0.40, sueldo_tipo: 'BRUTO', asignacion_familiar: false, horas_extras: true, vacaciones: true, otros: false, descuentos_voluntarios: true, cap_min: 20000, cap_max: 800000 },
    { id: 3, id_socio_comercial: 3, cupo: 0.25, sueldo_tipo: 'NETO', asignacion_familiar: true, horas_extras: true, vacaciones: false, otros: true, descuentos_voluntarios: false, cap_min: 5000, cap_max: 250000 },
  ];

  const penalties = [
    { id: 1, socio_originador_id: 1, tna_c_iva: 1.2, plazo_hasta: 30, tipo_calculo: 'DIARIO' },
    { id: 2, socio_originador_id: 2, tna_c_iva: 1.5, plazo_hasta: 60, tipo_calculo: 'MENSUAL' },
    { id: 3, socio_originador_id: 3, tna_c_iva: 0.9, plazo_hasta: 15, tipo_calculo: 'DIARIO' },
  ];

  const politicasCrediticias = [
    { id: 1, fecha: '2026-01-01', socio_originador_id: 1, edad_minima_hombre: 21, edad_maxima_hombre: 65, edad_minima_mujer: 21, edad_maxima_mujer: 60, edad_maxima_jubilado: 75, antiguedad_empleado: 6 },
    { id: 2, fecha: '2026-02-01', socio_originador_id: 2, edad_minima_hombre: 18, edad_maxima_hombre: 68, edad_minima_mujer: 18, edad_maxima_mujer: 63, edad_maxima_jubilado: 80, antiguedad_empleado: 12 },
    { id: 3, fecha: '2026-03-01', socio_originador_id: 3, edad_minima_hombre: 23, edad_maxima_hombre: 62, edad_minima_mujer: 23, edad_maxima_mujer: 58, edad_maxima_jubilado: 72, antiguedad_empleado: 3 },
  ];

  const creditos = [
    {
      ID: 101,
      'ID Externo': 'EXT-101',
      'Cliente CUIL': '20111222334',
      'Cliente Nombre': 'Pérez, Juan',
      Origen: 'PROPIO',
      'Socio Originador': 'Socio Alpha SA',
      Capital: 100000,
      'TNA con IVA': 0.85,
      Plazo: 12,
      'Fecha Emisión': '2026-01-15',
      'Primer Vencimiento': '2026-02-28',
      Estado: 'ACTIVO',
      'Tipo Crédito': 'COMUN',
      'Día Vto': 28,
      'ID Tasa Comision': 1,
      'Saldo en Mora': 0,
      'Días de Mora': 0,
    },
    {
      ID: 102,
      'ID Externo': 'EXT-102',
      'Cliente CUIL': '20111999888',
      'Cliente Nombre': 'García-López, María',
      Origen: 'TERCEROS',
      'Socio Originador': 'Socio Beta SRL',
      Capital: 250000,
      'TNA con IVA': 0.92,
      Plazo: 18,
      'Fecha Emisión': '2026-01-15',
      'Primer Vencimiento': '2026-03-15',
      Estado: 'ACTIVO',
      'Tipo Crédito': 'ANTICIPO',
      'Día Vto': 15,
      'ID Tasa Comision': 2,
      'Saldo en Mora': 15000,
      'Días de Mora': 12,
    },
    {
      ID: 103,
      'ID Externo': 'EXT-103',
      'Cliente CUIL': '27222333445',
      'Cliente Nombre': 'Gómez, Ana',
      Origen: 'PROPIO',
      'Socio Originador': 'Socio Alpha SA',
      Capital: 75000,
      'TNA con IVA': 0.88,
      Plazo: 6,
      'Fecha Emisión': '2026-02-10',
      'Primer Vencimiento': '-',
      Estado: 'MOROSO',
      'Tipo Crédito': 'PRENDARIO',
      'Día Vto': 10,
      'ID Tasa Comision': 1,
      'Saldo en Mora': 45000,
      'Días de Mora': 45,
    },
    {
      ID: 104,
      'ID Externo': '',
      'Cliente CUIL': '23333444559',
      'Cliente Nombre': 'Rodríguez, Carlos',
      Origen: 'TERCEROS',
      'Socio Originador': 'Socio Gamma SA',
      Capital: 20000,
      'TNA con IVA': 0.78,
      Plazo: 12,
      'Fecha Emisión': '2025-12-20',
      'Primer Vencimiento': null,
      Estado: 'MOROSO',
      'Tipo Crédito': 'COMUN',
      'Día Vto': 20,
      'ID Tasa Comision': 3,
      'Saldo en Mora': 12000,
      'Días de Mora': 90,
    },
    {
      ID: 105,
      'ID Externo': 'EXT-105',
      'Cliente CUIL': '20444555667',
      'Cliente Nombre': 'Fernández, Luis',
      Origen: 'PROPIO',
      'Socio Originador': 'Socio Alpha SA',
      Capital: 0,
      'TNA con IVA': 0.80,
      Plazo: 24,
      'Fecha Emisión': '2026-03-05',
      'Primer Vencimiento': '2026-04-05',
      Estado: 'CANCELADO',
      'Tipo Crédito': 'COMUN',
      'Día Vto': 5,
      'ID Tasa Comision': 1,
      'Saldo en Mora': 0,
      'Días de Mora': 0,
    },
    {
      ID: 106,
      'ID Externo': 'EXT-106',
      'Cliente CUIL': '20555666778',
      'Cliente Nombre': 'Martínez, Sofía',
      Origen: 'PROPIO',
      'Socio Originador': 'Socio Beta SRL',
      Capital: 500000,
      'TNA con IVA': 0.95,
      Plazo: 12,
      'Fecha Emisión': '2026-02-10',
      'Primer Vencimiento': '2026-03-10',
      Estado: 'MOROSO',
      'Tipo Crédito': 'PRENDARIO',
      'Día Vto': 10,
      'ID Tasa Comision': 2,
      'Saldo en Mora': 180000,
      'Días de Mora': 60,
    },
  ];

  const clientes = [
    { CUIL: '20111222334', Documento: '11222334', 'Apellido y Nombre': 'Pérez, Juan', Apellido: 'Pérez', Nombre: 'Juan', Estado: 'ACTIVO', Mail: 'juan.perez@example.com', Teléfono: '1155550001' },
    { CUIL: '20111999888', Documento: '11999888', 'Apellido y Nombre': 'García-López, María', Apellido: 'García-López', Nombre: 'María', Estado: 'ACTIVO', Mail: 'maria.gl@example.com', Teléfono: '1155550002' },
    { CUIL: '27222333445', Documento: '22333445', 'Apellido y Nombre': 'Gómez, Ana', Apellido: 'Gómez', Nombre: 'Ana', Estado: 'MOROSO', Mail: 'ana.gomez@example.com', Teléfono: null },
    { CUIL: '23333444559', Documento: '33444559', 'Apellido y Nombre': "O'Connor, Carlos", Apellido: "O'Connor", Nombre: 'Carlos', Estado: 'INACTIVO', Mail: 'carlos@example.com', Teléfono: '' },
    { CUIL: '20444555667', Documento: '44555667', 'Apellido y Nombre': 'Fernández, Luis', Apellido: 'Fernández', Nombre: 'Luis', Estado: 'ACTIVO', Mail: 'luis.f@example.com', Teléfono: '1155550005' },
  ];

  const cuentaCorriente = [
    {
      credito_id: 101,
      id_externo: 'EXT-101',
      tipo_credito: 'COMUN',
      estado_credito: 'ACTIVO',
      nro_cuota: 1,
      vencimiento: '28/02/2026',
      capital: 8000,
      interes: 3500,
      int_punitorio: 0,
      iva: 735,
      total_esperado: 12235,
      total_cobrado: 12235,
      saldo_pendiente: 0,
      estado: 'CANCELADA',
      dueno: 'Empresa',
      detalle_cobranzas: [
        { id: 501, tipo: 'COMUN', fecha: '28/02/2026', capital: 8000, interes: 3500, iva: 735, total: 12235 },
      ],
    },
    {
      credito_id: 101,
      id_externo: 'EXT-101',
      tipo_credito: 'COMUN',
      estado_credito: 'ACTIVO',
      nro_cuota: 2,
      vencimiento: '28/03/2026',
      capital: 8500,
      interes: 3000,
      int_punitorio: 0,
      iva: 630,
      total_esperado: 12130,
      total_cobrado: 5000,
      saldo_pendiente: 7130,
      estado: 'PARCIAL',
      dueno: 'Empresa',
      detalle_cobranzas: [
        { id: 502, tipo: 'ANTICIPO', fecha: '20/03/2026', capital: 3000, interes: 1652.89, iva: 347.11, total: 5000 },
      ],
    },
    {
      credito_id: 102,
      id_externo: 'EXT-102',
      tipo_credito: 'ANTICIPO',
      estado_credito: 'ACTIVO',
      nro_cuota: 1,
      vencimiento: '15/04/2026',
      capital: 15000,
      interes: 4500,
      int_punitorio: 200,
      iva: 945,
      total_esperado: 20645,
      total_cobrado: 0,
      saldo_pendiente: 20645,
      estado: 'PENDIENTE',
      dueno: 'Fideicomiso A',
      detalle_cobranzas: [],
    },
    {
      credito_id: 103,
      id_externo: 'EXT-103',
      tipo_credito: 'PRENDARIO',
      estado_credito: 'MOROSO',
      nro_cuota: 1,
      vencimiento: '10/01/2026',
      capital: 25000,
      interes: 6000,
      int_punitorio: 1500,
      iva: 1260,
      total_esperado: 33760,
      total_cobrado: 0,
      saldo_pendiente: 33760,
      estado: 'MORA',
      dueno: 'Fideicomiso B',
      detalle_cobranzas: [],
    },
  ];

  const balancesUngrouped = [
    { 'ID Credito': 101, Proveedor: 'Proveedor A', Originador: 'Socio Alpha SA', 'CUIL Cliente': '20111222334', 'ID Cartera': 1, 'Nro. Cuota': 2, 'Fecha Vencimiento': '2026-03-28', Capital: 8500, Interés: 3000, IVA: 630, Total: 12130 },
    { 'ID Credito': 101, Proveedor: 'Proveedor A', Originador: 'Socio Alpha SA', 'CUIL Cliente': '20111222334', 'ID Cartera': 1, 'Nro. Cuota': 3, 'Fecha Vencimiento': '2026-04-28', Capital: 9000, Interés: 2500, IVA: 525, Total: 12025 },
    { 'ID Credito': 102, Proveedor: 'Proveedor B', Originador: 'Socio Beta SRL', 'CUIL Cliente': '20111999888', 'ID Cartera': 2, 'Nro. Cuota': 1, 'Fecha Vencimiento': '2026-03-28', Capital: 25000, Interés: 7000, IVA: 1470, Total: 33470 },
    { 'ID Credito': 103, Proveedor: 'Proveedor B', Originador: 'Socio Alpha SA', 'CUIL Cliente': '27222333445', 'ID Cartera': null, 'Nro. Cuota': 1, 'Fecha Vencimiento': '2026-02-10', Capital: 40000, Interés: 9000, IVA: 1890, Total: 50890 },
  ];

  const balancesGrouped = [
    { 'ID Credito': 101, Capital: 17500, Interés: 5500, IVA: 1155, Total: 24155 },
    { 'ID Credito': 102, Capital: 25000, Interés: 7000, IVA: 1470, Total: 33470 },
    { 'ID Credito': 103, Capital: 40000, Interés: 9000, IVA: 1890, Total: 50890 },
  ];

  const cheques = [
    { id: 10, fecha_emision: '2026-02-01', fecha_pago: '2026-04-15', numero: '00012345', monto: 50000, emisor_cuit: '30701234567', banco_id: 1, imagen_path: null, estado: 'PENDIENTE', es_propio: false, is_beneficiario_empresa: true, movimiento_id: null, emisor: operadores[1], beneficiario: operadores[3] },
    { id: 11, fecha_emision: '2026-02-05', fecha_pago: '2026-03-20', numero: '00054321', monto: 120000, emisor_cuit: '20111111111', banco_id: 1, imagen_path: null, estado: 'DEPOSITADO', es_propio: true, is_beneficiario_empresa: false, movimiento_id: 1, emisor: operadores[0], beneficiario: operadores[2] },
    { id: 12, fecha_emision: '2026-02-10', fecha_pago: '2026-04-15', numero: '00099999', monto: 15000, emisor_cuit: '27222222222', banco_id: 2, imagen_path: null, estado: 'RECHAZADO', es_propio: false, is_beneficiario_empresa: true, movimiento_id: null, emisor: operadores[2], beneficiario: operadores[3] },
    { id: 13, fecha_emision: '2026-03-01', fecha_pago: '2026-05-10', numero: '00077777', monto: 300000, emisor_cuit: '30701234567', banco_id: 1, imagen_path: null, estado: 'PENDIENTE', es_propio: false, is_beneficiario_empresa: true, movimiento_id: null, emisor: operadores[1], beneficiario: operadores[3] },
  ];

  const proveedores = [
    { id: 10, razon_social: 'Proveedor Alpha SRL', nro_documento: '30111222334', categoria_impositiva: 'RI', concepto: conceptos[1] },
    { id: 11, razon_social: 'Proveedor Beta SA', nro_documento: '30222333445', categoria_impositiva: 'Monotributo', concepto: conceptos[2] },
    { id: 12, razon_social: 'Proveedor Sin Concepto', nro_documento: '30333444556', categoria_impositiva: 'Exento', concepto: null },
  ];

  const comprobantes = [
    { id: 1, proveedor_id: 10, tipo_comprobante: 'FA', punto_venta: 1, numero_comprobante: 123, fecha_contable: '2026-02-10', fecha_emision: '2026-02-10', fecha_vencimiento: '2026-03-10', concepto_id: 11, importe_total: 12100, importe_cancelado: 0, estado: 'pendiente', archivo_pdf: null, proveedor: proveedores[0], concepto: conceptos[1] },
    { id: 2, proveedor_id: 10, tipo_comprobante: 'FB', punto_venta: 2, numero_comprobante: 456, fecha_contable: '2026-02-15', fecha_emision: '2026-02-15', fecha_vencimiento: '2026-03-15', concepto_id: 11, importe_total: 25000, importe_cancelado: 25000, estado: 'pagado', archivo_pdf: null, proveedor: proveedores[0], concepto: conceptos[1] },
    { id: 3, proveedor_id: 11, tipo_comprobante: 'FC', punto_venta: 1, numero_comprobante: 789, fecha_contable: '2026-01-05', fecha_emision: '2026-01-05', fecha_vencimiento: null, concepto_id: null, importe_total: 8000, importe_cancelado: 2000, estado: 'parcial', archivo_pdf: null, proveedor: proveedores[1], concepto: null },
    { id: 4, proveedor_id: 12, tipo_comprobante: 'FA', punto_venta: 3, numero_comprobante: 101, fecha_contable: '2026-01-01', fecha_emision: '2026-01-01', fecha_vencimiento: '2026-01-20', concepto_id: 12, importe_total: 50000, importe_cancelado: 0, estado: 'vencido', archivo_pdf: null, proveedor: proveedores[2], concepto: conceptos[2] },
  ];

  const planes = [
    { id: 1, id_origen: 'PLAN-01', fecha: '2026-02-01', proveedor_id: 10, proveedor: proveedores[0], capital: 100000, anticipo: 20000, plazo: 6, valor_cuota: 15000, tna: 0.45, cuotas_pendientes: [1, 2] },
    { id: 2, id_origen: 'PLAN-02', fecha: '2026-03-01', proveedor_id: 11, proveedor: proveedores[1], capital: 60000, anticipo: 0, plazo: 3, valor_cuota: 22000, tna: 0.5, cuotas_pendientes: [] },
    { id: 3, id_origen: 'PLAN-03', fecha: '2026-03-15', proveedor_id: 12, proveedor: proveedores[2], capital: 140000, anticipo: 10000, plazo: 12, valor_cuota: 14000, tna: 0.6, cuotas_pendientes: [1] },
  ];

  const carteras = [
    { id: 1, nombre: 'Cartera Venta Marzo', tipo_operacion: 'VENTA', socio: 'Socio Alpha SA', fecha_compra: '2026-03-01', tna_descuento: 0.65, recurso: true, iva: true, estado: 'PENDIENTE', tiene_contrato_firmado: false, cant_documentos: 0 },
    { id: 2, nombre: 'Cartera Compra Febrero', tipo_operacion: 'COMPRA', socio: 'Socio Beta SRL', fecha_compra: '2026-02-15', tna_descuento: 0.72, recurso: false, iva: true, estado: 'COMPRADA', tiene_contrato_firmado: true, cant_documentos: 1 },
    { id: 3, nombre: 'Cartera Venta Enero', tipo_operacion: 'VENTA', socio: 'Socio Gamma SA', fecha_compra: '2026-01-20', tna_descuento: 0.58, recurso: true, iva: false, estado: 'VENDIDA', tiene_contrato_firmado: true, cant_documentos: 2 },
  ];

  const ventaPreview = {
    creditos: [
      { id: 101, cliente: 'Pérez, Juan', socio_originador: 'Socio Alpha SA', monto_otorgado: 100000, fecha_emision: '2026-01-15', total_cuotas: 12, estado: 'ACTIVO', cuotas_a_ceder: 10, valor_actual: 85000 },
      { id: 102, cliente: 'García-López, María', socio_originador: 'Socio Beta SRL', monto_otorgado: 250000, fecha_emision: '2026-01-15', total_cuotas: 18, estado: 'ACTIVO', cuotas_a_ceder: 15, valor_actual: 195000 },
      { id: 103, cliente: 'Gómez, Ana', socio_originador: 'Socio Alpha SA', monto_otorgado: 75000, fecha_emision: '2026-02-10', total_cuotas: 6, estado: 'MOROSO', cuotas_a_ceder: 4, valor_actual: 42000 },
    ],
    cuotas: [
      { id: 1001, credito_id: 101, nro_cuota: 3, fecha_vencimiento: '2026-04-28', capital: 8500, interes: 3000, iva: 630, total_cuota: 12130, valor_actual: 11200, incluida: true },
      { id: 1002, credito_id: 101, nro_cuota: 4, fecha_vencimiento: '2026-05-28', capital: 9000, interes: 2500, iva: 525, total_cuota: 12025, valor_actual: 10800, incluida: true },
      { id: 1003, credito_id: 102, nro_cuota: 2, fecha_vencimiento: '2026-04-15', capital: 20000, interes: 6000, iva: 1260, total_cuota: 27260, valor_actual: 25000, incluida: true },
      { id: 1004, credito_id: 103, nro_cuota: 2, fecha_vencimiento: '2026-04-10', capital: 12000, interes: 3000, iva: 630, total_cuota: 15630, valor_actual: 0, incluida: false },
    ],
    resumen: [
      { fecha_vencimiento: '2026-04-15', mes: '2026-04', cantidad: 1, capital: 20000, interes: 6000, iva: 1260, total_cuota: 27260, valor_actual: 25000 },
      { fecha_vencimiento: '2026-04-28', mes: '2026-04', cantidad: 1, capital: 8500, interes: 3000, iva: 630, total_cuota: 12130, valor_actual: 11200 },
      { fecha_vencimiento: '2026-05-28', mes: '2026-05', cantidad: 1, capital: 9000, interes: 2500, iva: 525, total_cuota: 12025, valor_actual: 10800 },
    ],
  };

  const compraPreview = {
    creditos: [
      { id: 201, id_externo: 'EXT-201', cliente: 'Martínez, Sofía', cliente_nombre: 'Martínez, Sofía', cliente_cuil: '20555666778', socio_originador: 'Socio Beta SRL', monto_otorgado: 180000, capital_vendido: 180000, fecha_emision: '2026-02-01', total_cuotas: 12, plazo: 12, cuotas_a_ceder: 12, cuotas_compradas: 12, estado: 'ACTIVO', valor_actual: 155000 },
      { id: 202, id_externo: 'EXT-202', cliente: 'Alonso, Pedro', cliente_nombre: 'Alonso, Pedro', cliente_cuil: '20666777889', socio_originador: 'Socio Beta SRL', monto_otorgado: 95000, capital_vendido: 95000, fecha_emision: '2026-02-10', total_cuotas: 6, plazo: 6, cuotas_a_ceder: 6, cuotas_compradas: 6, estado: 'ACTIVO', valor_actual: 82000 },
      { id: 203, id_externo: 'EXT-203', cliente: 'Benítez, Laura', cliente_nombre: 'Benítez, Laura', cliente_cuil: '27777888990', socio_originador: 'Socio Gamma SA', monto_otorgado: 60000, capital_vendido: 60000, fecha_emision: '2026-01-20', total_cuotas: 6, plazo: 6, cuotas_a_ceder: 0, cuotas_compradas: 0, estado: 'RECHAZADO', valor_actual: 0 },
    ],
    cuotas: [
      { id: 2001, credito_id: 201, credito_id_externo: 'EXT-201', nro_cuota: 1, fecha_vencimiento: '2026-03-10', capital: 15000, interes: 4500, iva: 945, total_cuota: 20445, total: 20445, valor_actual: 19200, incluida: true, comprada: true },
      { id: 2002, credito_id: 202, credito_id_externo: 'EXT-202', nro_cuota: 1, fecha_vencimiento: '2026-03-15', capital: 12000, interes: 3200, iva: 672, total_cuota: 15872, total: 15872, valor_actual: 14900, incluida: true, comprada: true },
      { id: 2003, credito_id: 203, credito_id_externo: 'EXT-203', nro_cuota: 1, fecha_vencimiento: '2026-02-20', capital: 10000, interes: 2000, iva: 420, total_cuota: 12420, total: 12420, valor_actual: 0, incluida: false, comprada: false },
    ],
    resumen: [
      { fecha_vencimiento: '2026-03-10', mes: '2026-03', cantidad: 1, cantidad_cuotas: 1, capital: 15000, capital_total: 15000, interes: 4500, interes_total: 4500, iva: 945, iva_total: 945, total_cuota: 20445, monto_total: 20445, valor_actual: 19200 },
      { fecha_vencimiento: '2026-03-15', mes: '2026-03', cantidad: 1, cantidad_cuotas: 1, capital: 12000, capital_total: 12000, interes: 3200, interes_total: 3200, iva: 672, iva_total: 672, total_cuota: 15872, monto_total: 15872, valor_actual: 14900 },
    ],
  };

  const procesos = [
    { ID: 12, Tipo: 'MASIVO_CSV', Estado: 'COMPLETADO', Dueño: 'Empresa', Descripción: 'Lote Marzo 1', 'Fecha Ejecución': '2026-03-01', 'Fecha de Cobro': '2026-03-01', 'Fecha Emisión Cobranza': '2026-03-01', Capital: 38000, Interes: 11000, IVA: 2310, Total: 51310 },
    { ID: 13, Tipo: 'INDIVIDUAL', Estado: 'COMPLETADO', Dueño: 'Empresa', Descripción: 'Cobro Manual', 'Fecha Ejecución': '2026-03-05', 'Fecha de Cobro': '2026-03-05', 'Fecha Emisión Cobranza': '2026-03-05', Capital: 12000, Interes: 3000, IVA: 630, Total: 15630 },
    { ID: 14, Tipo: 'RECURSO', Estado: 'REVERTIDO', Dueño: 'Socio Alpha SA', Descripción: 'Recurso revertido', 'Fecha Ejecución': '2026-02-20', 'Fecha de Cobro': '2026-02-20', 'Fecha Emisión Cobranza': '2026-02-20', Capital: 5000, Interes: 1000, IVA: 210, Total: 6210 },
    { ID: 15, Tipo: 'LIQUIDACIONES_VENTA', Estado: 'PROCESADO', Dueño: 'Fondo Alpha', Descripción: 'Liquidación Marzo', 'Fecha Ejecución': '2026-03-10', 'Fecha de Cobro': '2026-03-10', 'Fecha Emisión Cobranza': '2026-03-10', Capital: 45000, Interes: 9000, IVA: 1890, Total: 55890 },
    { ID: 16, Tipo: 'LIQUIDACIONES_COMPRA', Estado: 'ERROR', Dueño: 'Banco Sur', Descripción: 'Liquidación Febrero', 'Fecha Ejecución': '2026-02-25', 'Fecha de Cobro': '2026-02-25', 'Fecha Emisión Cobranza': '2026-02-25', Capital: 18000, Interes: 4000, IVA: 840, Total: 22840 },
  ];

  const cobranzas = [
    { ID: 1001, 'Proceso ID': '12', 'Fecha Emision': '2026-03-01', 'Credito ID': '101', 'Cliente CUIL': '20111222334', 'Cuota Nro': '1', 'Fecha Vencimiento': '2026-02-28', Tipo: 'COMUN', Capital: 8000, Interes: 3500, IVA: 735, Total: 12235 },
    { ID: 1002, 'Proceso ID': '12', 'Fecha Emision': '2026-03-01', 'Credito ID': '102', 'Cliente CUIL': '20111999888', 'Cuota Nro': '1', 'Fecha Vencimiento': '2026-03-15', Tipo: 'ANTICIPO', Capital: 30000, Interes: 7500, IVA: 1575, Total: 39075 },
    { ID: 1003, 'Proceso ID': '13', 'Fecha Emision': '2026-03-05', 'Credito ID': '103', 'Cliente CUIL': '27222333445', 'Cuota Nro': '1', 'Fecha Vencimiento': '2026-02-10', Tipo: 'PENALTY', Capital: 0, Interes: 3000, IVA: 630, Total: 3630 },
    { ID: 1004, 'Proceso ID': '13', 'Fecha Emision': '2026-03-05', 'Credito ID': '101', 'Cliente CUIL': '20111222334', 'Cuota Nro': '2', 'Fecha Vencimiento': '2026-03-28', Tipo: 'COMUN', Capital: 12000, Interes: 0, IVA: 0, Total: 12000 },
    { ID: 1005, 'Proceso ID': '14', 'Fecha Emision': null, 'Credito ID': '104', 'Cliente CUIL': '23333444559', 'Cuota Nro': '1', 'Fecha Vencimiento': null, Tipo: 'RECURSO', Capital: 5000, Interes: 1000, IVA: 210, Total: 6210 },
  ];

  const movimientos = [
    { id: 50, cuenta_id: 1, fecha: '2026-03-05', nro_comprobante: 'TRF-001', monto: 25000, concepto_id: 10, descripcion: 'Cobranza Marzo Lote 12', info_adicional: 'Ref 123', monto_asignado: 0, saldo_disponible: 25000, cheque_id: null, concepto: conceptos[0] },
    { id: 51, cuenta_id: 1, fecha: '2026-03-05', nro_comprobante: 'OP-002', monto: 12000, concepto_id: 11, descripcion: 'Pago Honorarios Estudio', info_adicional: 'Factura A-123', monto_asignado: 0, saldo_disponible: 12000, cheque_id: null, concepto: conceptos[1] },
    { id: 52, cuenta_id: 1, fecha: '2026-03-10', nro_comprobante: 'DEB-003', monto: 3500, concepto_id: 12, descripcion: 'Débito SIRCREB CABA', info_adicional: 'Periodo 03', monto_asignado: 0, saldo_disponible: 3500, cheque_id: null, concepto: conceptos[2] },
    { id: 53, cuenta_id: 1, fecha: '2026-03-12', nro_comprobante: 'TRF-004', monto: 80000, concepto_id: 10, descripcion: 'Acreditación Cartera', info_adicional: 'Lote 13', monto_asignado: 0, saldo_disponible: 80000, cheque_id: null, concepto: conceptos[0] },
    { id: 54, cuenta_id: 1, fecha: '2026-03-15', nro_comprobante: 'S/N', monto: 4200, concepto_id: null, descripcion: 'Movimiento sin concepto', info_adicional: null, monto_asignado: 0, saldo_disponible: 4200, cheque_id: null, concepto: null },
    { id: 60, cuenta_id: 2, fecha: '2026-03-08', nro_comprobante: 'NAC-001', monto: 45000, concepto_id: 10, descripcion: 'Recaudación Nación', info_adicional: 'Sucursal 1', monto_asignado: 0, saldo_disponible: 45000, cheque_id: null, concepto: conceptos[0] },
  ];

  const roles = [
    { id: 1, nombre: 'Administrador' },
    { id: 2, nombre: 'Operador de Cobranzas' },
    { id: 3, nombre: 'Auditor / Solo Lectura' },
  ];

  const usuarios = [
    { id: 1, email: 'admin@creditmanager.com', nombre_completo: 'Admin E2E', rol_id: 1, rol: roles[0], is_active: true },
    { id: 2, email: 'analista@creditmanager.com', nombre_completo: 'Analista Riesgo', rol_id: 2, rol: roles[1], is_active: true },
    { id: 3, email: 'auditor@creditmanager.com', nombre_completo: 'Auditor Externo', rol_id: 3, rol: roles[2], is_active: false },
  ];

  const papeleria = [
    { id: 1, categoria: 'creditos', socio_id: 1, socio_nombre: 'Socio Alpha SA', nombre_archivo: 'Contrato_Mutuo_Alpha.docx', fecha_subida: '2026-01-15', orden: 1 },
    { id: 2, categoria: 'creditos', socio_id: 2, socio_nombre: 'Socio Beta SRL', nombre_archivo: 'Pagare_Beta.docx', fecha_subida: '2026-02-20', orden: 2 },
    { id: 3, categoria: 'creditos', socio_id: null, socio_nombre: null, nombre_archivo: 'Anexo_General.pdf', fecha_subida: '2026-03-01', orden: 3 },
    { id: 4, categoria: 'ventas_cartera', socio_id: 1, socio_nombre: 'Socio Alpha SA', nombre_archivo: 'Cesion_Cartera_Alpha.docx', fecha_subida: '2026-01-18', orden: 1 },
    { id: 5, categoria: 'ventas_cartera', socio_id: 2, socio_nombre: 'Socio Beta SRL', nombre_archivo: 'Notificacion_Deudores.pdf', fecha_subida: '2026-02-25', orden: 2 },
  ];

  const papeleriaSystemFields = [
    { key: 'cliente_nombre', label: 'Nombre del Cliente' },
    { key: 'cliente_cuil', label: 'CUIL del Cliente' },
    { key: 'monto_capital', label: 'Capital Originado' },
  ];

  const company = {
    nombre: 'Credit Manager SA',
    razon_social: 'Credit Manager SA',
    cuit: '30709999999',
    direccion: 'Av. Corrientes 1234, CABA',
  };

  const batchUploadResult = {
    procesados: [
      { archivo: 'lote_valido.csv', cantidad: 15 },
    ],
    errores: [
      { archivo: 'lote_error_cuil.csv', error: 'CUIL inválido en fila 4' },
      { archivo: 'lote_error_fecha.csv', error: 'Fecha de emisión con formato incorrecto' },
      { archivo: 'lote_sin_detalle.csv', error: null },
    ],
  };

  const inversores = [
    { id: 1, razon_social: 'Fondo Común Alpha SA', nombre: 'Fondo Común Alpha SA', cuit: '30711000111', tipo_persona: 'JURIDICA', email: 'alpha@fondos.com', telefono: '1155551001', estado: 'ACTIVO' },
    { id: 2, razon_social: 'Inversor Gómez, Martín', nombre: 'Martín Gómez', cuit: '20222000222', tipo_persona: 'FISICA', email: 'martin.gomez@inv.com', telefono: '1155551002', estado: 'ACTIVO' },
    { id: 3, razon_social: 'Fideicomiso Sur SRL', nombre: 'Fideicomiso Sur SRL', cuit: '30733000333', tipo_persona: 'JURIDICA', email: 'contacto@fidesur.com', telefono: null, estado: 'INACTIVO' },
    { id: 4, razon_social: 'Acreedor Sin Estado', nombre: 'Acreedor Sin Estado', cuit: '27444000444', tipo_persona: 'FISICA', email: null, telefono: '', estado: null },
  ];

  const cuentasComitentes = [
    { id: 1, numero_cuenta: 'CC-1001', alias: 'ALPHA.ARS', inversor_id: 1, inversor_nombre: 'Fondo Común Alpha SA', inversor: inversores[0], entidad: 'Caja de Valores', depositario: 'BYMA', cbu: '0070001110001111111111', moneda: 'ARS', estado: 'ACTIVA', activa: true, fecha_apertura: '2025-11-01' },
    { id: 2, numero_cuenta: 'CC-1002', alias: 'GOMEZ.USD', inversor_id: 2, inversor_nombre: 'Inversor Gómez, Martín', inversor: inversores[1], entidad: 'Banco Galicia', depositario: 'Galicia', cbu: '0070002220002222222222', moneda: 'USD', estado: 'ACTIVA', activa: true, fecha_apertura: '2026-01-10' },
    { id: 3, numero_cuenta: 'CC-1003', alias: 'SUR.ARS', inversor_id: 3, inversor_nombre: 'Fideicomiso Sur SRL', inversor: inversores[2], entidad: 'Banco Nación', depositario: 'Nación', cbu: null, moneda: 'ARS', estado: 'INACTIVA', activa: false, fecha_apertura: '2025-08-20' },
  ];

  const series = [
    { id: 1, nombre: 'Serie I - Marzo 2026', codigo: 'SER-01', fecha_emision: '2026-01-15', fecha_vencimiento: '2027-01-15', moneda: 'ARS', capital_autorizado: 1000000, monto_total: 1000000, tasa_nominal: 0.45, tasa: 0.45, estado: 'ACTIVA', observaciones: 'Primera serie' },
    { id: 2, nombre: 'Serie II - USD', codigo: 'SER-02', fecha_emision: '2026-02-10', fecha_vencimiento: '2027-02-10', moneda: 'USD', capital_autorizado: 250000, monto_total: 250000, tasa_nominal: 0.08, tasa: 0.08, estado: 'ACTIVA', observaciones: 'Serie en dólares' },
    { id: 3, nombre: 'Serie III - Cerrada', codigo: 'SER-03', fecha_emision: '2025-09-01', fecha_vencimiento: '2026-09-01', moneda: 'ARS', capital_autorizado: 500000, monto_total: 500000, tasa_nominal: 0.55, tasa: 0.55, estado: 'CERRADA', observaciones: null },
  ];

  const movimientosDeuda = [
    { id: 1, fecha: '2026-01-20', serie_id: 1, serie_nombre: 'Serie I - Marzo 2026', serie: series[0], inversor_id: 1, inversor_nombre: 'Fondo Común Alpha SA', inversor: inversores[0], cuenta_id: 1, cuenta_comitente_id: 1, cuenta_nombre: 'CC-1001', cuenta: cuentasComitentes[0], tipo: 'SUSCRIPCION', tipo_movimiento: 'SUSCRIPCION', monto: 500000, moneda: 'ARS', observaciones: 'Suscripción inicial', estado: 'CONFIRMADO' },
    { id: 2, fecha: '2026-02-15', serie_id: 2, serie_nombre: 'Serie II - USD', serie: series[1], inversor_id: 2, inversor_nombre: 'Inversor Gómez, Martín', inversor: inversores[1], cuenta_id: 2, cuenta_comitente_id: 2, cuenta_nombre: 'CC-1002', cuenta: cuentasComitentes[1], tipo: 'SUSCRIPCION', tipo_movimiento: 'SUSCRIPCION', monto: 100000, moneda: 'USD', observaciones: 'Aporte USD', estado: 'CONFIRMADO' },
    { id: 3, fecha: '2026-03-01', serie_id: 1, serie_nombre: 'Serie I - Marzo 2026', serie: series[0], inversor_id: 1, inversor_nombre: 'Fondo Común Alpha SA', inversor: inversores[0], cuenta_id: 1, cuenta_comitente_id: 1, cuenta_nombre: 'CC-1001', cuenta: cuentasComitentes[0], tipo: 'PAGO_INTERES', tipo_movimiento: 'PAGO_INTERES', monto: 35000, moneda: 'ARS', observaciones: 'Cupón Marzo', estado: 'CONFIRMADO' },
    { id: 4, fecha: '2026-03-10', serie_id: 3, serie_nombre: 'Serie III - Cerrada', serie: series[2], inversor_id: 3, inversor_nombre: 'Fideicomiso Sur SRL', inversor: inversores[2], cuenta_id: 3, cuenta_comitente_id: 3, cuenta_nombre: 'CC-1003', cuenta: cuentasComitentes[2], tipo: 'RESCATE', tipo_movimiento: 'RESCATE', monto: 200000, moneda: 'ARS', observaciones: null, estado: 'PENDIENTE' },
  ];

  const serieResumen = {
    serie_id: 1,
    nombre: 'Serie I - Marzo 2026',
    moneda: 'ARS',
    capital_autorizado: 1000000,
    total_suscripto: 500000,
    total_amortizado: 0,
    total_intereses: 35000,
    saldo_capital: 500000,
    inversores: [
      { inversor_id: 1, inversor_nombre: 'Fondo Común Alpha SA', cuenta_numero: 'CC-1001', capital_suscripto: 500000, intereses_cobrados: 35000, capital_amortizado: 0, saldo_actual: 500000 },
      { inversor_id: 2, inversor_nombre: 'Inversor Gómez, Martín', cuenta_numero: 'CC-1002', capital_suscripto: 150000, intereses_cobrados: 10000, capital_amortizado: 50000, saldo_actual: 100000 },
    ],
    items: [
      { id: 1, inversor_nombre: 'Fondo Común Alpha SA', cuenta_numero: 'CC-1001', tipo: 'SUSCRIPCION', fecha: '2026-01-20', monto: 500000, saldo: 500000 },
      { id: 3, inversor_nombre: 'Fondo Común Alpha SA', cuenta_numero: 'CC-1001', tipo: 'PAGO_INTERES', fecha: '2026-03-01', monto: 35000, saldo: 500000 },
    ],
  };

  const liquidaciones = [
    { id: 1, cartera_id: 1, cartera_nombre: 'Cartera Venta Marzo', comprador_id: 1, comprador: 'Fondo Alpha', comprador_nombre: 'Fondo Alpha', socio_comercial: 'Fondo Alpha', cuota_id: 1001, cobranza_id: 1001, credito_id: 101, id_externo: 'EXT-101', nro_cuota: 1, fecha_emision_cobranza: '2026-03-01', fecha_vencimiento: '2026-02-28', fecha_liquidacion: '2026-03-10', fecha_pago: '2026-03-10', fecha_corte: '2026-03-05', proceso_id: 15, tipo: 'VENTA', tipo_liquidacion: 'CON_RECURSO', estado: 'LIQUIDADA', cancelada: true, capital: 45000, interes: 9000, iva: 1890, comision: 1500, total: 55890, importe_total: 55890, monto_total: 55890, neto: 54390, cantidad_cuotas: 4 },
    { id: 2, cartera_id: 2, cartera_nombre: 'Cartera Compra Febrero', comprador_id: 2, comprador: 'Banco Sur', comprador_nombre: 'Banco Sur', socio_comercial: 'Banco Sur', cuota_id: 1002, cobranza_id: 1002, credito_id: 102, id_externo: 'EXT-102', nro_cuota: 1, fecha_emision_cobranza: '2026-02-20', fecha_vencimiento: '2026-02-25', fecha_liquidacion: '2026-02-25', fecha_pago: null, fecha_corte: '2026-02-20', proceso_id: 16, tipo: 'COMPRA', tipo_liquidacion: 'SIN_RECURSO', estado: 'PENDIENTE', cancelada: false, capital: 18000, interes: 4000, iva: 840, comision: 600, total: 22840, importe_total: 22840, monto_total: 22840, neto: 22240, cantidad_cuotas: 2 },
    { id: 3, cartera_id: 3, cartera_nombre: 'Cartera Venta Enero', comprador_id: 1, comprador: 'Fondo Alpha', comprador_nombre: 'Fondo Alpha', socio_comercial: 'Fondo Alpha', cuota_id: 1003, cobranza_id: 1003, credito_id: 103, id_externo: 'EXT-103', nro_cuota: 2, fecha_emision_cobranza: '2026-01-25', fecha_vencimiento: '2026-01-30', fecha_liquidacion: '2026-01-30', fecha_pago: null, fecha_corte: '2026-01-25', proceso_id: null, tipo: 'VENTA', tipo_liquidacion: 'CON_RECURSO', estado: 'ANULADA', cancelada: false, capital: 12000, interes: 2500, iva: 525, comision: 0, total: 15025, importe_total: 15025, monto_total: 15025, neto: 15025, cantidad_cuotas: 1 },
  ];

  const liquidacionCompradores = [
    { id: 1, nombre: 'Fondo Alpha', razon_social: 'Fondo Alpha SA', cuit: '30711111111' },
    { id: 2, nombre: 'Banco Sur', razon_social: 'Banco Sur SA', cuit: '30722222222' },
  ];

  const liquidacionPreview = [
    { id: 1, cuota_id: 1001, cartera_id: 1, cobranza_id: 1001, credito_id: 101, id_externo: 'EXT-101', nro_cuota: 1, cuota_nro: 1, cliente_cuil: '20111222334', cliente_nombre: 'Pérez, Juan', fecha_emision_cobranza: '2026-03-01', fecha_vencimiento: '2026-02-28', fecha_pago: '2026-03-01', fecha_cobro: '2026-03-01', tipo: 'COMUN', tipo_liquidacion: 'CON_RECURSO', capital: 8000, interes: 3500, iva: 735, total: 12235, comision: 350, neto_a_liquidar: 11885, cartera_nombre: 'Cartera Venta Marzo', comprador: 'Fondo Alpha', estado: 'INCLUIDA' },
    { id: 2, cuota_id: 1002, cartera_id: 1, cobranza_id: 1002, credito_id: 102, id_externo: 'EXT-102', nro_cuota: 1, cuota_nro: 1, cliente_cuil: '20111999888', cliente_nombre: 'García-López, María', fecha_emision_cobranza: '2026-03-01', fecha_vencimiento: '2026-03-15', fecha_pago: '2026-03-01', fecha_cobro: '2026-03-01', tipo: 'ANTICIPO', tipo_liquidacion: 'CON_RECURSO', capital: 30000, interes: 7500, iva: 1575, total: 39075, comision: 1100, neto_a_liquidar: 37975, cartera_nombre: 'Cartera Venta Marzo', comprador: 'Fondo Alpha', estado: 'INCLUIDA' },
    { id: 3, cuota_id: 1004, cartera_id: 3, cobranza_id: 1004, credito_id: 101, id_externo: 'EXT-101', nro_cuota: 2, cuota_nro: 2, cliente_cuil: '20111222334', cliente_nombre: 'Pérez, Juan', fecha_emision_cobranza: '2026-03-05', fecha_vencimiento: '2026-03-28', fecha_pago: '2026-03-05', fecha_cobro: '2026-03-05', tipo: 'COMUN', tipo_liquidacion: 'SIN_RECURSO', capital: 12000, interes: 0, iva: 0, total: 12000, comision: 0, neto_a_liquidar: 12000, cartera_nombre: 'Cartera Venta Enero', comprador: 'Banco Sur', estado: 'PENDIENTE' },
  ];

  const facturacionPendientes = [
    { id: 1001, cobranza_id: 1001, credito_id: 101, proceso_id: 12, proceso_nombre: 'Lote Marzo 1', socio_id: 1, socio_nombre: 'Socio Alpha SA', socio_originador: 'Socio Alpha SA', socio: 'Socio Alpha SA', cliente_cuil: '20111222334', cliente_nombre: 'Pérez, Juan', fecha: '2026-03-01', fecha_cobro: '2026-03-01', fecha_emision: '2026-03-01', fecha_vencimiento: '2026-02-28', vencimiento_cuota: '2026-02-28', tipo: 'COMUN', tipo_cobranza: 'COMUN', capital: 8000, interes: 3500, iva: 735, total: 12235, importe_total: 12235, importe_neto: 3500, estado: 'PENDIENTE' },
    { id: 1002, cobranza_id: 1002, credito_id: 102, proceso_id: 12, proceso_nombre: 'Lote Marzo 1', socio_id: 2, socio_nombre: 'Socio Beta SRL', socio_originador: 'Socio Beta SRL', socio: 'Socio Beta SRL', cliente_cuil: '20111999888', cliente_nombre: 'García-López, María', fecha: '2026-03-01', fecha_cobro: '2026-03-01', fecha_emision: '2026-03-01', fecha_vencimiento: '2026-03-15', vencimiento_cuota: '2026-03-15', tipo: 'ANTICIPO', tipo_cobranza: 'ANTICIPO', capital: 30000, interes: 7500, iva: 1575, total: 39075, importe_total: 39075, importe_neto: 7500, estado: 'PENDIENTE' },
    { id: 1003, cobranza_id: 1003, credito_id: 103, proceso_id: 13, proceso_nombre: 'Cobro Manual', socio_id: 1, socio_nombre: 'Socio Alpha SA', socio_originador: 'Socio Alpha SA', socio: 'Socio Alpha SA', cliente_cuil: '27222333445', cliente_nombre: 'Gómez, Ana', fecha: '2026-03-05', fecha_cobro: '2026-03-05', fecha_emision: '2026-03-05', fecha_vencimiento: '2026-02-10', vencimiento_cuota: '2026-02-10', tipo: 'PENALTY', tipo_cobranza: 'PENALTY', capital: 0, interes: 3000, iva: 630, total: 3630, importe_total: 3630, importe_neto: 3000, estado: 'PENDIENTE' },
    { id: 1005, cobranza_id: 1005, credito_id: 104, proceso_id: 14, proceso_nombre: 'Recurso revertido', socio_id: 3, socio_nombre: 'Socio Gamma SA', socio_originador: 'Socio Gamma SA', socio: 'Socio Gamma SA', cliente_cuil: '23333444559', cliente_nombre: 'Rodríguez, Carlos', fecha: '2026-02-20', fecha_cobro: '2026-02-20', fecha_emision: '2026-02-20', fecha_vencimiento: '2026-02-20', vencimiento_cuota: '2026-02-20', tipo: 'RECURSO', tipo_cobranza: 'RECURSO', capital: 5000, interes: 1000, iva: 210, total: 6210, importe_total: 6210, importe_neto: 1000, estado: 'OBSERVADO' },
  ];

  const facturacionTiposComprobante = [
    { id: 1, codigo: 'FA', descripcion: 'Factura A' },
    { id: 6, codigo: 'FB', descripcion: 'Factura B' },
    { id: 11, codigo: 'FC', descripcion: 'Factura C' },
    { id: 3, codigo: 'NCA', descripcion: 'Nota de Crédito A' },
  ];

  const facturacionReceptores = [
    { id: 1, cuit: '30711111111', razon_social: 'Socio Alpha SA', condicion_iva: 'RI' },
    { id: 2, cuit: '20111222334', razon_social: 'Pérez, Juan', condicion_iva: 'CF' },
    { id: 3, cuit: '30722222222', razon_social: 'Socio Beta SRL', condicion_iva: 'RI' },
  ];

  const facturacionEmitidas = [
    { id: 1, fecha: '2026-03-01', fecha_emision: '2026-03-01', letra: 'A', tipo_comprobante: 'FA', tipo_comprobante_codigo: 'FA', tipo_comprobante_nombre: 'Factura A', punto_venta: 1, numero: 1001, nro_comprobante: '0001-00001001', comprobante_formateado: '0001-00001001', cae: '76123456789012', vto_cae: '2026-03-11', receptor_nombre: 'Socio Alpha SA', razon_social_receptor: 'Socio Alpha SA', receptor_cuit: '30711111111', cuit_cliente: '30711111111', condicion_iva_receptor: 'Responsable Inscripto', provincia_nombre: 'CABA', origen: 'COBRANZAS', neto_gravado: 100000, importe_neto: 100000, importe_exento: 0, importe_no_gravado: 0, iva_total: 21000, importe_iva: 21000, importe_total: 121000, es_nota_credito: false, estado: 'APROBADO' },
    { id: 2, fecha: '2026-03-05', fecha_emision: '2026-03-05', letra: 'B', tipo_comprobante: 'FB', tipo_comprobante_codigo: 'FB', tipo_comprobante_nombre: 'Factura B', punto_venta: 1, numero: 1002, nro_comprobante: '0001-00001002', comprobante_formateado: '0001-00001002', cae: '76123456789013', vto_cae: '2026-03-15', receptor_nombre: 'Pérez, Juan', razon_social_receptor: 'Pérez, Juan', receptor_cuit: '20111222334', cuit_cliente: '20111222334', condicion_iva_receptor: 'Consumidor Final', provincia_nombre: 'Buenos Aires', origen: 'FINANZAS', neto_gravado: 50000, importe_neto: 50000, importe_exento: 0, importe_no_gravado: 0, iva_total: 10500, importe_iva: 10500, importe_total: 60500, es_nota_credito: false, estado: 'APROBADO' },
    { id: 3, fecha: '2026-02-20', fecha_emision: '2026-02-20', letra: 'C', tipo_comprobante: 'FC', tipo_comprobante_codigo: 'FC', tipo_comprobante_nombre: 'Factura C', punto_venta: 2, numero: 25, nro_comprobante: '0002-00000025', comprobante_formateado: '0002-00000025', cae: null, vto_cae: null, receptor_nombre: 'Socio Beta SRL', razon_social_receptor: 'Socio Beta SRL', receptor_cuit: '30722222222', cuit_cliente: '30722222222', condicion_iva_receptor: 'Monotributista', provincia_nombre: null, origen: 'FINANZAS', neto_gravado: 3500, importe_neto: 3500, importe_exento: 0, importe_no_gravado: 0, iva_total: 0, importe_iva: 0, importe_total: 3500, es_nota_credito: false, estado: 'RECHAZADO' },
  ];

  return {
    socios,
    provincias,
    nacionalidades,
    operadores,
    empleadores,
    bancos,
    cuentas,
    clasificaciones,
    conceptos,
    tasasYComisiones,
    factoresRiesgo,
    multiplicadoresRiesgo,
    relaciones,
    comercializadores,
    comisionesDeuda,
    reglasPerfilesTransaccionales,
    penalties,
    politicasCrediticias,
    creditos,
    clientes,
    cuentaCorriente,
    balancesUngrouped,
    balancesGrouped,
    cheques,
    proveedores,
    comprobantes,
    planes,
    carteras,
    ventaPreview,
    compraPreview,
    procesos,
    cobranzas,
    movimientos,
    roles,
    usuarios,
    papeleria,
    papeleriaSystemFields,
    company,
    batchUploadResult,
    inversores,
    cuentasComitentes,
    series,
    movimientosDeuda,
    serieResumen,
    liquidaciones,
    liquidacionCompradores,
    liquidacionPreview,
    facturacionPendientes,
    facturacionTiposComprobante,
    facturacionReceptores,
    facturacionEmitidas,
  };
}
