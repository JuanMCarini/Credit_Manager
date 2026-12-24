import React, { useState, useMemo } from 'react';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import axiosClient from '../api/axiosClient';
import ExportExcelButton from '../components/ExportExcelButton';
import { useTableFilters } from '../hooks/useTableFilters';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { getLocalDateISO } from '../utils/dates';
import { canEditAuxTable } from '../utils/roles';

const EMPTY_FILTERS = {};

const PERCENT_FIELDS = [
  'colocacion_originador', 'colocacion_intermediario',
  'cobranza_originador', 'cobranza_intermediario',
  'colocacion_propia', 'tna_c_iva', 'tna_s_iva', 'alicuota_iva',
  'gasto_1_porcentaje', 'gasto_2_porcentaje', 'porcentaje_sellado', 'porcentaje', 'cupo'
];
const PERCENT_FIELDS_SET = new Set(PERCENT_FIELDS);

const BOOLEAN_COLS = new Set([
  'es_pasivo', 'codigo_descuento', 'asignacion_familiar',
  'horas_extras', 'vacaciones', 'otros', 'descuentos_voluntarios',
]);

const SOCIO_FK_COLS = new Set([
  'socio_id', 'socio_comercial_id', 'socio_originador_id',
  'socio_intermediario_id', 'gasto_1_socio_id', 'gasto_2_socio_id',
  'id_socio_comercial',
]);

const DATE_COLS = new Set(['fecha']);

const LIST_ENUM_COLS = new Set([
  'lista_gafi', 'calificacion', 'estado', 'tabla',
  'parser_type', 'tipo_cuenta', 'moneda', 'tipo_movimiento',
  'rol_sistema', 'sueldo_tipo', 'tipo_calculo',
]);

const NUMBER_COLS = new Set([
  'dia_corte', 'anticipo_vigente', 'capital_neto_maximo',
  'plazo', 'gracia', 'multiplicador_punitorio',
  'peso', 'multiplicador', 'variable',
  'cap_min', 'cap_max', 'plazo_hasta',
  'edad_minima_hombre', 'edad_maxima_hombre',
  'edad_minima_mujer', 'edad_maxima_mujer',
  'edad_maxima_jubilado', 'antiguedad_empleado',
]);

const toFiniteNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const num = Number(v);
  return Number.isFinite(num) ? num : null;
};

const toPercentNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const num = Number(v);
  return Number.isFinite(num) ? Number((num * 100).toFixed(4)) : null;
};

const getColumnHeaderLabel = (col) => {
  if (col === 'socio_comercial_id') return 'SOCIO ORIGINADOR ASOCIADO';
  if (col === 'socio_originador_id') return 'SOCIO ORIGINADOR';
  if (col === 'socio_intermediario_id') return 'SOCIO INTERMEDIARIO';
  if (col === 'gasto_1_socio_id') return 'GASTO 1 SOCIO';
  if (col === 'gasto_2_socio_id') return 'GASTO 2 SOCIO';
  if (col === 'id_provincia' || col === 'provincia_id') return 'PROVINCIA';
  if (col === 'es_pasivo') return 'ES PASIVO';
  if (col === 'id_socio_comercial') return 'SOCIO COMERCIAL';
  if (col === 'gracia') return 'MESES GRACIA';
  return col.toUpperCase().replace(/_/g, ' ');
};

const ROL_SISTEMA_OPTIONS = [
  { value: 'VENTA_CARTERA', label: 'Venta de Cartera (ESP)' },
  { value: 'PLAN_PAGO_GANANCIAS', label: 'Plan de Pago Ganancias (ESP)' },
  { value: 'PLAN_PAGO_IIBB', label: 'Plan de Pago IIBB (ESP)' },
  { value: 'PLAN_PAGO_IVA', label: 'Plan de Pago IVA (ESP)' },
  { value: 'RETENCION_IVA', label: 'Retención Bancaria IVA' },
  { value: 'VEP_IVA', label: 'Pago VEP IVA' },
  { value: 'RETENCION_IIBB', label: 'Retención Bancaria IIBB / SIRCREB' },
  { value: 'VEP_IIBB', label: 'Pago VEP IIBB' },
  { value: 'INGRESO_NO_CLASIFICADO', label: 'Ingreso No Clasificado' },
  { value: 'EGRESO_NO_CLASIFICADO', label: 'Egreso No Clasificado' },
];

const AuxiliaryTablesPage = () => {
  const { nacionalidades, provincias, empleadores, socios, operadores, tasasYComisiones, relaciones, comercializadores, bancos, cuentas, conceptos, clasificaciones, comisionesDeuda, factoresRiesgo, multiplicadoresRiesgo, reglasPerfilesTransaccionales, penalties, politicasCrediticias, fetchAuxiliares } = useAppStore();

  const { user } = useAuthStore();
  const [activeTable, setActiveTable] = useState('socios');
  const canEditCurrentTable = canEditAuxTable(user, activeTable);
  const [presetTableFilter, setPresetTableFilter] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [editFormData, setEditFormData] = useState({});
  const [feedback, setFeedback] = useState(null);

  // Advance Adjustment State
  const [adjustingAdvance, setAdjustingAdvance] = useState(null);
  const [advanceAmount, setAdvanceAmount] = useState('');
  const [advanceDate, setAdvanceDate] = useState('');

  // Bulk Edit Factores State
  const [showBulkEditFactores, setShowBulkEditFactores] = useState(false);
  const [bulkFactoresData, setBulkFactoresData] = useState([]);
  const [bulkFactoresSaving, setBulkFactoresSaving] = useState(false);

  const relationMaps = {
    socio_comercial_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    socio_originador_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    socio_intermediario_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    gasto_1_socio_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    gasto_2_socio_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    socio_id: { options: socios, valueKey: 'id', labelKey: 'razon_social' },
    provincia_id: { options: provincias, valueKey: 'id', labelKey: 'nombre' },
    id_provincia: { options: provincias, valueKey: 'id', labelKey: 'nombre' },
    banco_id: { options: bancos, valueKey: 'id', labelKey: 'nombre_banco' },
    concepto_id: { options: conceptos, valueKey: 'id', labelKey: 'name' },
    clasificacion_id: { options: clasificaciones, valueKey: 'id', labelKey: 'name' },
    id_socio_comercial: { options: socios, valueKey: 'id', labelKey: 'razon_social' }
  };

  const percentFields = PERCENT_FIELDS;

  const tablesMap = {
    nacionalidades: { name: 'Nacionalidades', data: nacionalidades, endpoint: 'nacionalidades', schema: ['id', 'nombre', 'lista_gafi'] },
    provincias: { name: 'Provincias', data: provincias, endpoint: 'provincias', schema: ['id', 'nombre'] },
    operadores: { name: 'Operadores de Cheques', data: operadores, endpoint: 'operadores', basePath: '/api/cheques', idField: 'cuit', schema: ['cuit', 'razon_social', 'calificacion', 'telefono', 'email'] },
    empleadores: { name: 'Empleadores', data: empleadores, endpoint: 'empleadores', schema: ['id', 'cuit', 'razon_social', 'es_pasivo', 'domicilio_calle', 'domicilio_nro', 'domicilio_piso', 'domicilio_depto', 'id_provincia', 'id_codigo_postal', 'localidad', 'telefono', 'socio_comercial_id'] },
    socios: { name: 'Socios Comerciales', data: socios, endpoint: 'socios', schema: ['id', 'razon_social', 'cuit', 'domicilio_legal', 'contacto_nombre', 'mail', 'telefono', 'dia_corte', 'cbu', 'nro_cuenta_bancaria', 'nombre_banco', 'anticipo_vigente', 'codigo_descuento', 'capital_neto_maximo'] },
    tasasYComisiones: { name: 'Tasas y Comisiones', data: tasasYComisiones, endpoint: 'tasas_y_comisiones', schema: ['id', 'fecha', 'estado', 'socio_originador_id', 'socio_intermediario_id', 'colocacion_originador', 'colocacion_intermediario', 'cobranza_originador', 'cobranza_intermediario', 'colocacion_propia', 'gasto_1_porcentaje', 'gasto_1_socio_id', 'gasto_2_porcentaje', 'gasto_2_socio_id', 'porcentaje_sellado', 'plazo', 'gracia', 'tna_c_iva', 'multiplicador_punitorio'] },
    relaciones: { name: 'Relaciones Mapeadas', data: relaciones, endpoint: 'relaciones', schema: ['id', 'socio_id', 'tabla', 'id_local', 'id_foraneo'] },
    comercializadores: { name: 'Comercializadores', data: comercializadores, endpoint: 'comercializadores', schema: ['id', 'nombre'] },
    bancos: { name: 'Bancos', data: bancos, endpoint: 'bancos', basePath: '/api/finanzas', schema: ['id', 'nombre_banco', 'parser_type', 'socio_id'] },
    cuentas: { name: 'Cuentas Bancarias', data: cuentas, endpoint: 'cuentas', basePath: '/api/finanzas', schema: ['id', 'nombre', 'banco_id', 'nro', 'cbu', 'alias', 'tipo_cuenta', 'moneda'] },
    conceptos: { name: 'Conceptos', data: conceptos, endpoint: 'conceptos', basePath: '/api/finanzas', schema: ['id', 'name', 'clasificacion_id', 'tipo_movimiento', 'rol_sistema', 'descripcion'] },
    clasificaciones: { name: 'Clasificaciones de Conceptos', data: clasificaciones, endpoint: 'clasificaciones', basePath: '/api/finanzas', schema: ['id', 'name', 'descripcion'] },
    comisionesDeuda: { name: 'Comisiones Deuda', data: comisionesDeuda, endpoint: 'comisiones_deuda', schema: ['id', 'fecha', 'id_socio_comercial', 'porcentaje'] },
    factoresRiesgo: { name: 'Factores de Riesgo', data: factoresRiesgo, endpoint: 'factores_riesgo', schema: ['id', 'codigo', 'detalle', 'peso'] },
    multiplicadoresRiesgo: { name: 'Multiplicadores de Riesgo', data: multiplicadoresRiesgo, endpoint: 'multiplicadores_riesgo', schema: ['id', 'id_riesgo', 'codigo', 'detalle', 'multiplicador', 'variable'] },
    reglasPerfilesTransaccionales: { name: 'Perfiles Transaccionales', data: reglasPerfilesTransaccionales, endpoint: 'reglas_perfiles_transaccionales', schema: ['id', 'id_socio_comercial', 'cupo', 'sueldo_tipo', 'asignacion_familiar', 'horas_extras', 'vacaciones', 'otros', 'descuentos_voluntarios', 'cap_min', 'cap_max'] },
    penalties: { name: 'Punitorios (Penalties)', data: penalties, endpoint: 'penalties', schema: ['id', 'socio_originador_id', 'tna_c_iva', 'plazo_hasta', 'tipo_calculo'] },
    politicasCrediticias: { name: 'Políticas Crediticias', data: politicasCrediticias, endpoint: 'politicas_crediticias', schema: ['id', 'fecha', 'socio_originador_id', 'edad_minima_hombre', 'edad_maxima_hombre', 'edad_minima_mujer', 'edad_maxima_mujer', 'edad_maxima_jubilado', 'antiguedad_empleado'] }
  };

  const currentTableConfig = tablesMap[activeTable];
  const columns = useMemo(() => currentTableConfig.schema || [], [currentTableConfig.schema]);
  const tableData = currentTableConfig.data || [];

  const handleDelete = async (id) => {
    if (!window.confirm("¿Estás seguro de que deseas eliminar este registro?")) return;

    setFeedback(null);
    try {
      const basePath = currentTableConfig.basePath || '/api/v1/auxiliares';
      await axiosClient.delete(`${basePath}/${currentTableConfig.endpoint}/${id}`);
      setFeedback({ type: 'success', message: 'Registro eliminado exitosamente.' });
      await fetchAuxiliares();
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.detail || "Error al eliminar el registro." });
    }
  };

  const openEditModal = (record = null) => {
    if (record) {
      setIsCreating(false);
      setEditingRecord(record);

      const editData = { ...record };
      percentFields.forEach(f => {
        if (editData[f] !== null && editData[f] !== undefined) {
          editData[f] = parseFloat((editData[f] * 100).toFixed(4));
        }
      });
      setEditFormData(editData);
    } else {
      setIsCreating(true);
      setEditingRecord(null);
      const emptyForm = {};
      columns.forEach(c => {
        if (c === 'estado' && currentTableConfig.endpoint === 'tasas_y_comisiones') {
          emptyForm[c] = 'ACTIVA';
        } else if (c === 'estado') {
          emptyForm[c] = 'ACTIVO';
        } else if (c === 'es_pasivo' || c === 'asignacion_familiar') {
          emptyForm[c] = false;
        } else if (['horas_extras', 'vacaciones', 'otros', 'descuentos_voluntarios'].includes(c)) {
          emptyForm[c] = true;
        } else if (c === 'fecha') {
          emptyForm[c] = getLocalDateISO();
        } else if (c === 'moneda') {
          emptyForm[c] = 'Pesos Argentinos $';
        } else if (c === 'gracia' && currentTableConfig.endpoint === 'tasas_y_comisiones') {
          emptyForm[c] = 2;
        } else if (c === 'anticipo_vigente') {
          emptyForm[c] = 0;
        } else if (percentFields.includes(c)) {
          emptyForm[c] = 0;
        } else {
          emptyForm[c] = '';
        }
      });
      setEditFormData(emptyForm);
    }
  };

  const openDuplicateModal = (record) => {
    setIsCreating(true);
    setEditingRecord(null);

    const duplicateData = { ...record };
    delete duplicateData.id; // Remove ID to create a new record
    if (currentTableConfig.schema.includes('fecha')) {
      duplicateData.fecha = getLocalDateISO(); // Set date to today
    }

    percentFields.forEach(f => {
      if (duplicateData[f] !== null && duplicateData[f] !== undefined) {
        duplicateData[f] = parseFloat((duplicateData[f] * 100).toFixed(4));
      }
    });
    setEditFormData(duplicateData);
  };


  const closeEditModal = () => {
    setIsCreating(false);
    setEditingRecord(null);
    setEditFormData({});
    setFeedback(null);
  };

  const handleEditChange = (key, value) => {
    setEditFormData(prev => ({ ...prev, [key]: value }));
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);
    try {
      // Clean up empty string values to null for integers
      const cleanedData = { ...editFormData };
      for (const key in cleanedData) {
        if (cleanedData[key] === '') {
          cleanedData[key] = null;
        } else if (relationMaps[key]) {
          cleanedData[key] = parseInt(cleanedData[key], 10);
        } else if (['plazo', 'gracia', 'id_local'].includes(key) && cleanedData[key] !== null) {
          cleanedData[key] = parseInt(cleanedData[key], 10);
        } else if (percentFields.includes(key) && cleanedData[key] !== null) {
          cleanedData[key] = parseFloat(cleanedData[key]) / 100.0;
        } else if (['cap_min', 'cap_max', 'capital_neto_maximo'].includes(key) && typeof cleanedData[key] === 'string') {
          const parsed = parseFloat(cleanedData[key].replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, ''));
          cleanedData[key] = isNaN(parsed) ? 0 : parsed;
        }
      }

      // Remove read-only or computed fields before sending to the backend
      if (currentTableConfig.endpoint === 'socios') {
        delete cleanedData.anticipo_vigente;
      }

      if (isCreating) {
        const basePath = currentTableConfig.basePath || '/api/v1/auxiliares';
        await axiosClient.post(`${basePath}/${currentTableConfig.endpoint}`, cleanedData);
        setFeedback({ type: 'success', message: 'Registro creado exitosamente.' });
      } else {
        const basePath = currentTableConfig.basePath || '/api/v1/auxiliares';
        const idField = currentTableConfig.idField || 'id';
        await axiosClient.put(`${basePath}/${currentTableConfig.endpoint}/${editingRecord[idField]}`, cleanedData);
        setFeedback({ type: 'success', message: 'Registro actualizado exitosamente.' });
      }
      await fetchAuxiliares();
      closeEditModal();
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.detail || "Error al guardar el registro." });
    }
  };

  const handleAdvanceSubmit = async (e) => {
    e.preventDefault();
    if (!advanceAmount || !advanceDate) return;
    try {
      await axiosClient.post(`/api/v1/auxiliares/socios/${adjustingAdvance.id}/anticipos`, {
        monto: parseFloat(advanceAmount),
        fecha: advanceDate
      });
      setFeedback({ type: 'success', message: 'Anticipo registrado exitosamente.' });
      setAdjustingAdvance(null);
      await fetchAuxiliares();
    } catch (err) {
      setFeedback({ type: 'error', message: err.response?.data?.detail || 'Error al registrar anticipo.' });
    }
  };

  const openBulkEditFactores = () => {
    // Inicializar data con porcentajes
    const data = factoresRiesgo.map(f => ({
      ...f,
      peso_pct: f.peso !== null ? parseFloat((f.peso * 100).toFixed(2)) : 0
    }));
    setBulkFactoresData(data);
    setShowBulkEditFactores(true);
  };

  const handleBulkFactoresChange = (id, newValue) => {
    const parsed = parseFloat(newValue) || 0;
    setBulkFactoresData(prev => prev.map(f => f.id === id ? { ...f, peso_pct: parsed } : f));
  };

  const handleBulkFactoresSubmit = async (e) => {
    e.preventDefault();
    setBulkFactoresSaving(true);
    setFeedback(null);
    try {
      const promises = bulkFactoresData.map(f => {
        const original = factoresRiesgo.find(orig => orig.id === f.id);
        const nuevoPeso = parseFloat((f.peso_pct / 100).toFixed(4));
        if (original && original.peso !== nuevoPeso) {
          return axiosClient.put(`/api/v1/auxiliares/factores_riesgo/${f.id}`, {
            ...original,
            peso: nuevoPeso
          });
        }
        return null;
      }).filter(p => p !== null);

      if (promises.length > 0) {
        await Promise.all(promises);
        setFeedback({ type: 'success', message: 'Pesos actualizados exitosamente.' });
        await fetchAuxiliares();
      }
      setShowBulkEditFactores(false);
    } catch (error) {
      setFeedback({ type: 'error', message: "Error al actualizar los pesos." });
    } finally {
      setBulkFactoresSaving(false);
    }
  };

  const bulkFactoresTotal = bulkFactoresData.reduce((acc, f) => acc + f.peso_pct, 0);
  const isBulkFactoresValid = Math.abs(bulkFactoresTotal - 100) < 0.01;

  const formatCellValue = (col, value, row = null) => {
    if (value === null || value === undefined) return '-';
    if (['socio_id', 'socio_comercial_id', 'socio_originador_id', 'socio_intermediario_id', 'gasto_1_socio_id', 'gasto_2_socio_id', 'id_socio_comercial'].includes(col)) {
      const socio = socios.find(s => s.id === value);
      return socio ? socio.razon_social : value;
    }
    if (activeTable === 'relaciones' && col === 'id_local' && row?.tabla === 'conceptos') {
      const concepto = conceptos.find(c => c.id === value);
      return concepto ? `${value} - ${concepto.name}` : value;
    }
    if (col === 'id_riesgo') {
      const factor = factoresRiesgo.find(f => f.id === value);
      return factor ? factor.detalle : value;
    }
    if (col === 'id_provincia' || col === 'provincia_id') {
      const prov = provincias.find(p => p.id === value);
      return prov ? prov.nombre : value;
    }
    if (col === 'banco_id') {
      const banco = bancos.find(b => b.id === value);
      return banco ? banco.nombre_banco : value;
    }
    if (col === 'concepto_id') {
      const concepto = conceptos.find(c => c.id === value);
      return concepto ? concepto.name : value;
    }
    if (col === 'clasificacion_id') {
      const clasificacion = clasificaciones.find(c => c.id === value);
      return clasificacion ? clasificacion.name : value;
    }
    if (col === 'rol_sistema') {
      const opt = ROL_SISTEMA_OPTIONS.find(o => o.value === value);
      return opt ? opt.label : value;
    }
    if (col === 'sueldo_tipo' && value) {
      return String(value).toUpperCase();
    }
    if (['es_pasivo', 'codigo_descuento', 'asignacion_familiar', 'horas_extras', 'vacaciones', 'otros', 'descuentos_voluntarios'].includes(col)) {
      return value ? 'Sí' : 'No';
    }
    if (percentFields.includes(col)) {
      return `${(value * 100).toFixed(2)}%`;
    }
    if (['capital', 'interes', 'iva', 'total', 'anticipo_vigente', 'cap_min', 'cap_max'].includes(col.toLowerCase())) {
      return `$\u00A0${parseFloat(value).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
    }
    if (col.toLowerCase() === 'capital_neto_maximo') {
      return `$\u00A0${parseFloat(value).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
    }
    return String(value);
  };

  const socioMap = useMemo(() => new Map((socios || []).map(s => [s.id, s.razon_social])), [socios]);
  const provinciaMap = useMemo(() => new Map((provincias || []).map(p => [p.id, p.nombre])), [provincias]);
  const bancoMap = useMemo(() => new Map((bancos || []).map(b => [b.id, b.nombre_banco])), [bancos]);
  const clasificacionMap = useMemo(() => new Map((clasificaciones || []).map(c => [c.id, c.name])), [clasificaciones]);
  const factorMap = useMemo(() => new Map((factoresRiesgo || []).map(f => [f.id, f.detalle])), [factoresRiesgo]);
  const conceptoMap = useMemo(() => new Map((conceptos || []).map(c => [c.id, c.name])), [conceptos]);
  const rolSistemaMap = useMemo(() => new Map(ROL_SISTEMA_OPTIONS.map(o => [o.value, o.label])), [ ]);

  const columnConfigs = useMemo(() => {
    const resolveFromMap = (map, val) => {
      if (val === null || val === undefined) return null;
      return map.has(val) ? map.get(val) : String(val);
    };

    const resolveRelacionIdLocal = (row) => {
      const val = row?.id_local;
      if (val === null || val === undefined) return null;
      if (row?.tabla === 'conceptos' && conceptoMap.has(val)) {
        return `${val} - ${conceptoMap.get(val)}`;
      }
      return String(val);
    };

    return columns.map((col) => {
      const label = getColumnHeaderLabel(col);

      if (DATE_COLS.has(col)) {
        return { key: col, label, type: 'date' };
      }
      if (SOCIO_FK_COLS.has(col)) {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(socioMap, row[col]) };
      }
      if (col === 'id_provincia' || col === 'provincia_id') {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(provinciaMap, row[col]) };
      }
      if (col === 'banco_id') {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(bancoMap, row.banco_id) };
      }
      if (col === 'clasificacion_id') {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(clasificacionMap, row.clasificacion_id) };
      }
      if (col === 'id_riesgo') {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(factorMap, row.id_riesgo) };
      }
      if (col === 'rol_sistema') {
        return { key: col, label, type: 'list', accessor: (row) => resolveFromMap(rolSistemaMap, row.rol_sistema) };
      }
      if (col === 'sueldo_tipo') {
        return {
          key: col,
          label,
          type: 'list',
          accessor: (row) => (row.sueldo_tipo ? String(row.sueldo_tipo).toUpperCase() : null),
        };
      }
      if (col === 'estado') {
        return {
          key: col,
          label,
          type: 'list',
          accessor: (row) => (row.estado ? String(row.estado).toUpperCase() : null),
        };
      }
      if (BOOLEAN_COLS.has(col)) {
        return {
          key: col,
          label,
          type: 'list',
          accessor: (row) => (row[col] === null || row[col] === undefined ? null : row[col] ? 'Sí' : 'No'),
        };
      }
      if (LIST_ENUM_COLS.has(col)) {
        return { key: col, label, type: 'list' };
      }
      if (PERCENT_FIELDS_SET.has(col)) {
        return { key: col, label, type: 'number', accessor: (row) => toPercentNumber(row[col]) };
      }
      if (NUMBER_COLS.has(col)) {
        return { key: col, label, type: 'number', accessor: (row) => toFiniteNumber(row[col]) };
      }
      if (activeTable === 'relaciones' && col === 'id_local') {
        return { key: col, label, type: 'text', accessor: resolveRelacionIdLocal };
      }
      return { key: col, label, type: 'text' };
    });
  }, [activeTable, columns, socioMap, provinciaMap, bancoMap, clasificacionMap, factorMap, conceptoMap, rolSistemaMap]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <h2>Tablas Auxiliares</h2>
        <p>Visor de tablas maestras cacheadas desde el Core Engine. Permite editar y eliminar registros siempre que no existan dependencias activas.</p>
      </header>

      {!editingRecord && !isCreating && feedback && (
        <div style={{
          marginBottom: '20px', padding: '16px', borderRadius: '8px', fontSize: '15px', fontWeight: 500,
          backgroundColor: feedback.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
          color: feedback.type === 'error' ? 'var(--error)' : 'var(--accent-secondary)'
        }}>
          {feedback.message}
        </div>
      )}

      <div className="content-grid" style={{ display: 'block' }}>
        <div className="glass-panel" style={{ padding: '20px', marginBottom: '24px', display: 'flex', gap: '16px', alignItems: 'center' }}>
          <label style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>Seleccionar Tabla:</label>
          <select
            value={activeTable}
            onChange={(e) => {
              setPresetTableFilter(null);
              setActiveTable(e.target.value);
              setFeedback(null);
            }}
            className="input-field"
            style={{ minWidth: '250px' }}
          >
            {[
              { label: "Configuración General", keys: ["nacionalidades", "provincias", "empleadores"] },
              { label: "Créditos y Riesgo", keys: ["socios", "tasasYComisiones", "politicasCrediticias", "reglasPerfilesTransaccionales", "factoresRiesgo", "multiplicadoresRiesgo", "penalties"] },
              { label: "Inversores y Comercialización", keys: ["comercializadores", "relaciones", "comisionesDeuda"] },
              { label: "Finanzas", keys: ["bancos", "cuentas", "conceptos", "clasificaciones"] },
              { label: "Cheques", keys: ["operadores"] }
            ].map(group => (
              <optgroup key={group.label} label={group.label}>
                {group.keys.map(key => (
                  <option key={key} value={key}>{tablesMap[key].name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <AuxiliaryTableSection
          key={activeTable}
          activeTable={activeTable}
          canEdit={canEditCurrentTable}
          currentTableConfig={currentTableConfig}
          tableData={tableData}
          columnConfigs={columnConfigs}
          initialFilters={presetTableFilter?.table === activeTable ? presetTableFilter.filters : EMPTY_FILTERS}
          formatCellValue={formatCellValue}
          onOpenBulkEditFactores={openBulkEditFactores}
          onOpenEditModal={openEditModal}
          onOpenDuplicateModal={openDuplicateModal}
          onAdjustAdvance={(row) => {
            setAdjustingAdvance(row);
            setAdvanceAmount('');
            setAdvanceDate('');
          }}
          onViewMultipliers={(detalle) => {
            setPresetTableFilter({
              table: 'multiplicadoresRiesgo',
              filters: { id_riesgo: [detalle] },
            });
            setActiveTable('multiplicadoresRiesgo');
            setFeedback(null);
          }}
          onDelete={handleDelete}
        />
      </div>

      {(editingRecord || isCreating) && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
          backdropFilter: 'blur(4px)'
        }}>
          <div className="glass-panel" style={{
            width: '100%', maxWidth: '550px', maxHeight: '90vh', overflowY: 'auto',
            position: 'relative', padding: '32px'
          }}>
            <button onClick={closeEditModal} className="btn-secondary" style={{
              position: 'absolute', top: '16px', right: '16px', padding: '4px 12px'
            }}>X</button>
            <h3 style={{ marginBottom: '24px', fontFamily: 'var(--font-heading)' }}>
              {isCreating ? 'Agregar Nuevo Registro' : `Editar ${currentTableConfig.name}`}
            </h3>

            {(editingRecord || isCreating) && feedback && (
              <div style={{
                marginBottom: '20px', padding: '16px', borderRadius: '8px', fontSize: '15px', fontWeight: 500,
                backgroundColor: feedback.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
                color: feedback.type === 'error' ? 'var(--error)' : 'var(--accent-secondary)'
              }}>
                {feedback.message}
              </div>
            )}

            <form onSubmit={handleEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
                {currentTableConfig.schema.map(col => {
                  if (col === 'id' && currentTableConfig.endpoint !== 'operadores') return null;
                  if (col === 'anticipo_vigente') return null;

                  const relation = relationMaps[col];
                  let inputElement;

                  if (currentTableConfig.endpoint === 'relaciones' && col === 'tabla') {
                    const tableOptions = [
                      'codigos_postales', 'conceptos', 'empleadores', 'provincias',
                      'socios_comerciales', 'tasas_y_comisiones', 'comercializadores'
                    ];
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => {
                          handleEditChange(col, e.target.value);
                          handleEditChange('id_local', ''); // Reset id_local when tabla changes
                        }}
                        className="input-field" required
                      >
                        <option value="">Seleccione Tabla...</option>
                        {tableOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (currentTableConfig.endpoint === 'relaciones' && col === 'id_local') {
                    const selectedTabla = editFormData['tabla'];
                    let localOptions = [];
                    let localLabel = '';
                    if (selectedTabla === 'provincias') {
                      localOptions = provincias;
                      localLabel = 'nombre';
                    } else if (selectedTabla === 'empleadores') {
                      localOptions = empleadores;
                      localLabel = 'razon_social';
                    } else if (selectedTabla === 'tasas_y_comisiones') {
                      localOptions = tasasYComisiones;
                      localLabel = 'id'; // Placeholder
                    } else if (selectedTabla === 'socios_comerciales') {
                      localOptions = socios;
                      localLabel = 'razon_social';
                    } else if (selectedTabla === 'comercializadores') {
                      localOptions = comercializadores;
                      localLabel = 'nombre';
                    } else if (selectedTabla === 'conceptos') {
                      localOptions = conceptos;
                      localLabel = 'name';
                    }

                    if (!selectedTabla) {
                      inputElement = (
                        <select className="input-field" disabled>
                          <option value="">Seleccione Tabla primero...</option>
                        </select>
                      );
                    } else if (localOptions && localOptions.length > 0) {
                      inputElement = (
                        <select
                          value={editFormData[col] ?? ''}
                          onChange={(e) => handleEditChange(col, e.target.value)}
                          className="input-field" required
                        >
                          <option value="">Seleccione Registro Local...</option>
                          {localOptions.map(opt => (
                            <option key={opt.id} value={opt.id}>
                              {opt.id} - {localLabel === 'id' ? `Plazo: ${opt.plazo} | Gracia: ${opt.gracia ?? 2} | TNA: ${(opt.tna_c_iva * 100).toFixed(2)}%` : opt[localLabel]}
                            </option>
                          ))}
                        </select>
                      );
                    } else {
                      inputElement = (
                        <input
                          type="number"
                          step="1"
                          placeholder="Ingrese el ID local numérico"
                          value={editFormData[col] ?? ''}
                          onChange={(e) => handleEditChange(col, e.target.value)}
                          className="input-field" required
                        />
                      );
                    }
                  } else if (relation) {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field"
                      >
                        <option value="">Seleccione...</option>
                        {relation.options.map(opt => (
                          <option key={opt[relation.valueKey]} value={opt[relation.valueKey]}>
                            {opt[relation.labelKey]}
                          </option>
                        ))}
                      </select>
                    );
                  } else if (col === 'calificacion') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {['EXCELENTE', 'BUENO', 'REGULAR', 'MALO', 'RECHAZADO'].map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'tipo_calculo') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {['DIRECTO', 'ANUAL'].map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'estado') {
                    const estadoOptions = currentTableConfig.endpoint === 'tasas_y_comisiones'
                      ? ['ACTIVA', 'INACTIVA', 'SEMI ACTIVA']
                      : ['ACTIVO', 'INACTIVO'];
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {estadoOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'tipo_cuenta') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {['Cuenta Corriente', 'Caja de Ahorros', 'Plazo Fijo', 'Fondo Común de Inversión'].map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'moneda') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {['Pesos Argentinos $', 'Dólares Estadounidenses USD', 'Euros EUR'].map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'tipo_movimiento') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        {["Ingreso", "Egreso", "Suscripción FCI", "Rescate FCI", "Ingresos a plazo fijo", "Egresos de plazo fijo"].map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    );
                  } else if (col === 'rol_sistema') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field"
                      >
                        <option value="">Ninguno (General)</option>
                        {ROL_SISTEMA_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    );
                  } else if (col === 'lista_gafi') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? 'Lista Blanca'}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="Lista Blanca">Lista Blanca</option>
                        <option value="Lista Gris">Lista Gris</option>
                        <option value="Lista Negra">Lista Negra</option>
                      </select>
                    );
                  } else if (col === 'parser_type') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field"
                      >
                        <option value="none">Sin importación automática</option>
                        <option value="bica">Banco Ficticio</option>
                        <option value="santander">Banco Santander</option>
                        <option value="pampa">Banco Pampa</option>
                      </select>
                    );
                  } else if (col === 'fecha') {
                    inputElement = (
                      <input
                        type="date"
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      />
                    );
                  } else if (col === 'plazo' || col === 'gracia') {
                    inputElement = (
                      <input
                        type="number"
                        step="1"
                        min={col === 'gracia' ? "0" : "1"}
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      />
                    );
                  } else if (percentFields.includes(col)) {
                    inputElement = (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          onWheel={(e) => e.currentTarget.blur()}
                          value={editFormData[col] ?? ''}
                          onChange={(e) => handleEditChange(col, e.target.value)}
                          className="input-field" required
                        />
                        <span style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>%</span>
                      </div>
                    );
                  } else if (col === 'sueldo_tipo') {
                    inputElement = (
                      <select
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field" required
                      >
                        <option value="">Seleccione...</option>
                        <option value="bruto">BRUTO</option>
                        <option value="neto">NETO</option>
                      </select>
                    );
                  } else if (['es_pasivo', 'codigo_descuento', 'asignacion_familiar', 'horas_extras', 'vacaciones', 'otros', 'descuentos_voluntarios'].includes(col)) {
                    inputElement = (
                      <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer', height: '100%' }}>
                        <div className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={editFormData[col] ?? false}
                            onChange={(e) => handleEditChange(col, e.target.checked)}
                          />
                          <span className="slider"></span>
                        </div>
                        {col === 'es_pasivo' ? (editFormData[col] ? 'Sí (Jubilado/Pensionado)' : 'No') : (editFormData[col] ? 'SÍ' : 'NO')}
                      </label>
                    );
                  } else if (['cap_min', 'cap_max', 'capital_neto_maximo'].includes(col)) {
                    const noDecimals = col === 'capital_neto_maximo';
                    inputElement = (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: '600', color: 'var(--text-secondary)' }}>$</span>
                        <input
                          type="text"
                          value={
                            editFormData[col] !== undefined && editFormData[col] !== null
                              ? (typeof editFormData[col] === 'number'
                                ? editFormData[col].toLocaleString('es-AR', { 
                                    minimumFractionDigits: noDecimals ? 0 : 2, 
                                    maximumFractionDigits: noDecimals ? 0 : 2 
                                  })
                                : editFormData[col])
                              : ''
                          }
                          onChange={(e) => {
                            handleEditChange(col, e.target.value);
                          }}
                          onBlur={(e) => {
                            let val = String(e.target.value).replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
                            const num = parseFloat(val);
                            if (!isNaN(num)) {
                              handleEditChange(col, num);
                            } else {
                              handleEditChange(col, '');
                            }
                          }}
                          className="input-field" required
                        />
                      </div>
                    );
                  } else {
                    inputElement = (
                      <input
                        type="text"
                        value={editFormData[col] ?? ''}
                        onChange={(e) => handleEditChange(col, e.target.value)}
                        className="input-field"
                      />
                    );
                  }

                  let labelText = col.toUpperCase().replace(/_/g, ' ');
                  if (col === 'socio_id') labelText = 'SOCIO COMERCIAL';
                  if (col === 'socio_comercial_id') labelText = 'SOCIO ORIGINADOR ASOCIADO';
                  if (col === 'id_socio_comercial') labelText = 'SOCIO COMERCIAL';
                  if (col === 'es_pasivo') labelText = 'ES PASIVO';
                  if (col === 'cap_min') labelText = 'CAPITAL NETO MÍNIMO';
                  if (col === 'cap_max') labelText = 'CAPITAL NETO MÁXIMO';
                  if (col === 'gracia') labelText = 'MESES DE GRACIA';

                  const formGroup = (
                    <div key={col} className="form-group">
                      <label>{labelText}</label>
                      {inputElement}
                    </div>
                  );

                  if (col === 'asignacion_familiar') {
                    return (
                      <React.Fragment key={`group-${col}`}>
                        <div style={{ gridColumn: '1 / -1', marginTop: '16px', marginBottom: '4px', fontSize: '13px', color: 'var(--text-secondary)', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '6px' }}>
                          <strong>Descuentos sobre el sueldo:</strong> (Si es SÍ, el concepto se resta del sueldo elegido)
                        </div>
                        {formGroup}
                      </React.Fragment>
                    );
                  } else if (col === 'descuentos_voluntarios') {
                    return (
                      <React.Fragment key={`group-${col}`}>
                        <div style={{ gridColumn: '1 / -1', marginTop: '16px', marginBottom: '4px', fontSize: '13px', color: 'var(--text-secondary)', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '6px' }}>
                          <strong>Descuentos Voluntarios:</strong> (Si es SÍ, se descuentan antes de calcular el cupo. Si es NO, se descuentan del cupo final)
                        </div>
                        {formGroup}
                      </React.Fragment>
                    );
                  } else if (col === 'cap_min') {
                    return (
                      <React.Fragment key={`group-${col}`}>
                        <div style={{ gridColumn: '1 / -1', marginTop: '16px', marginBottom: '4px', fontSize: '13px', color: 'var(--text-secondary)', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '6px' }}>
                          <strong>Límites de Capital:</strong> (Aclaración: Es el capital neto en mano que se lleva el cliente y no el capital del crédito)
                        </div>
                        {formGroup}
                      </React.Fragment>
                    );
                  }

                  return formGroup;
                })}
              </div>
              <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end', gap: '12px', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '20px' }}>
                <button type="button" onClick={closeEditModal} className="btn-secondary">
                  Cancelar
                </button>
                <button type="submit" className="btn-primary">
                  {isCreating ? 'Crear Registro' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Ajuste de Anticipo */}
      {adjustingAdvance && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel" style={{ width: '400px' }}>
            <h3 style={{ marginTop: 0, color: 'var(--text-primary)' }}>Registrar Anticipo</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Socio: {adjustingAdvance.razon_social}
            </p>
            <form onSubmit={handleAdvanceSubmit}>
              <div className="form-group">
                <label>Monto del Anticipo</label>
                <input
                  type="number"
                  step="0.01"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label>Fecha</label>
                <input
                  type="date"
                  value={advanceDate}
                  onChange={(e) => setAdvanceDate(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
                <button type="button" className="btn-secondary" onClick={() => setAdjustingAdvance(null)}>Cancelar</button>
                <button type="submit" className="btn-primary">Guardar Anticipo</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Bulk Edit Factores */}
      {showBulkEditFactores && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel" style={{
            width: '500px', maxWidth: '90%',
            maxHeight: '90vh', display: 'flex', flexDirection: 'column'
          }}>
            <h3 style={{ marginTop: 0, color: 'var(--text-primary)', flexShrink: 0 }}>Ajustar Pesos de Riesgo</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '20px', flexShrink: 0 }}>
              Ajuste los porcentajes de cada factor. <strong>La suma total debe ser exactamente 100%.</strong>
            </p>
            <form onSubmit={handleBulkFactoresSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div style={{ flex: 1, overflowY: 'auto', paddingRight: '10px', minHeight: '150px' }}>
                {bulkFactoresData.map(f => (
                  <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', background: 'rgba(255,255,255,0.05)', padding: '12px', borderRadius: '8px' }}>
                    <div style={{ flex: 1, fontSize: '0.9rem' }}>
                      <div style={{ fontWeight: 'bold' }}>{f.detalle}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Código: {f.codigo}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={f.peso_pct}
                        onChange={(e) => handleBulkFactoresChange(f.id, e.target.value)}
                        className="input-field"
                        style={{ width: '80px', padding: '8px', textAlign: 'right', margin: 0 }}
                        disabled={f.codigo === 'cortes'}
                      />
                      <span style={{ color: 'var(--text-secondary)', fontWeight: 'bold' }}>%</span>
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ flexShrink: 0 }}>
                <div style={{
                  marginTop: '16px', padding: '16px', borderRadius: '8px',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  background: isBulkFactoresValid ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                  border: `1px solid ${isBulkFactoresValid ? '#10b981' : '#ef4444'}`
                }}>
                  <span style={{ fontWeight: 'bold' }}>Total Resultante:</span>
                  <span style={{
                    fontWeight: 'bold', fontSize: '1.2rem',
                    color: isBulkFactoresValid ? '#10b981' : '#ef4444'
                  }}>
                    {bulkFactoresTotal.toFixed(2)}%
                  </span>
                </div>

                {!isBulkFactoresValid && (
                  <div style={{ color: '#ef4444', fontSize: '0.85rem', marginTop: '8px', textAlign: 'center' }}>
                    El total debe ser 100%. Por favor, ajuste los valores.
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
                  <button type="button" className="btn-secondary" onClick={() => setShowBulkEditFactores(false)}>Cancelar</button>
                  <button type="submit" className="btn-primary" disabled={!isBulkFactoresValid || bulkFactoresSaving}>
                    {bulkFactoresSaving ? "Guardando..." : "Guardar Pesos"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};

const AuxiliaryTableSection = ({
  activeTable,
  canEdit = true,
  currentTableConfig,
  tableData,
  columnConfigs,
  initialFilters,
  formatCellValue,
  onOpenBulkEditFactores,
  onOpenEditModal,
  onOpenDuplicateModal,
  onAdjustAdvance,
  onViewMultipliers,
  onDelete,
}) => {
  const defaultSort = useMemo(
    () => ({
      key: currentTableConfig.idField || 'id',
      direction: 'desc',
    }),
    [currentTableConfig.idField]
  );

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    hasEmptyOptions,
    sortedData,
    sortConfig,
    toggleSort,
  } = useTableFilters(tableData, columnConfigs, {
    initialFilters,
    initialSort: defaultSort,
    sortCycle: 'tri-state',
  });

  const renderFilterControl = (colCfg) => {
    if (colCfg.type === 'date') {
      return (
        <ExcelDateFilter
          availableDates={availableOptions[colCfg.key] || []}
          selectedDates={filters[colCfg.key] || []}
          onChange={(val) => setFilter(colCfg.key, val)}
          title={`Filtrar ${colCfg.label}...`}
        />
      );
    }
    if (colCfg.type === 'list') {
      return (
        <ExcelListFilter
          availableOptions={availableOptions[colCfg.key] || []}
          selectedOptions={filters[colCfg.key] || []}
          onChange={(val) => setFilter(colCfg.key, val)}
          title={`Filtrar ${colCfg.label}...`}
        />
      );
    }
    if (colCfg.type === 'number') {
      return (
        <ExcelNumberRangeFilter
          selectedRange={filters[colCfg.key] || {}}
          onChange={(val) => setFilter(colCfg.key, val)}
          title={`Filtrar ${colCfg.label}...`}
        />
      );
    }
    return (
      <ExcelTextFilter
        value={filters[colCfg.key] || ''}
        onChange={(val) => setFilter(colCfg.key, val)}
        placeholder="Filtrar..."
        title={`Filtrar ${colCfg.label}...`}
        hasEmpty={hasEmptyOptions[colCfg.key]}
      />
    );
  };

  return (
    <div className="glass-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.05)', gap: '12px', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)' }}>Registros de {currentTableConfig.name}</h3>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {canEdit && activeTable === 'factoresRiesgo' && (
            <button className="btn-secondary" onClick={onOpenBulkEditFactores} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              ⚖️ Ajustar Pesos (100%)
            </button>
          )}
          <ClearFiltersButton
            activeCount={activeFilterCount}
            onClear={clearAllFilters}
            style={{ whiteSpace: 'nowrap' }}
          />
          <ExportExcelButton
            data={tableData}
            filteredData={sortedData}
            filename={`${currentTableConfig.name}_export`}
          />
          {canEdit && (
            <button
              className="btn-primary"
              onClick={() => onOpenEditModal()}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', width: 'auto', whiteSpace: 'nowrap' }}
            >
              + Nuevo {currentTableConfig.name.split(' ')[0]}
            </button>
          )}
        </div>
      </div>

      <div className="table-responsive">
        <table className="data-table">
          <thead>
            <tr>
              {columnConfigs.map((colCfg) => (
                <th
                  key={colCfg.key}
                  onClick={() => toggleSort(colCfg.key)}
                  style={{ cursor: 'pointer', verticalAlign: 'top', whiteSpace: 'nowrap' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'center', marginBottom: '4px' }}>
                    <span>{colCfg.label}</span>
                    <SortIcon columnKey={colCfg.key} sortConfig={sortConfig} />
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    {renderFilterControl(colCfg)}
                  </div>
                </th>
              ))}
              <th style={{ textAlign: 'center', verticalAlign: 'top' }}>ACCIONES</th>
            </tr>
          </thead>
          <tbody>
            {sortedData.length === 0 ? (
              <tr>
                <td colSpan={columnConfigs.length + 1} className="text-center empty-state">
                  No hay registros que coincidan con la búsqueda.
                </td>
              </tr>
            ) : (
              sortedData.map((row) => (
                <tr key={row[currentTableConfig.idField || 'id']}>
                  {columnConfigs.map((colCfg) => (
                    <td key={colCfg.key}>{formatCellValue(colCfg.key, row[colCfg.key], row)}</td>
                  ))}
                  <td>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '8px' }}>
                      {activeTable === 'factoresRiesgo' && (
                        <button
                          className="btn-secondary"
                          style={{ padding: '4px 8px', fontSize: '14px' }}
                          onClick={() => onViewMultipliers(row.detalle)}
                          title="Ver Multiplicadores"
                        >
                          📊
                        </button>
                      )}
                      {canEdit && activeTable === 'socios' && (
                        <button
                          className="btn-secondary"
                          style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--accent-secondary)' }}
                          onClick={() => onAdjustAdvance(row)}
                          title="Ajustar Anticipo"
                        >
                          💲
                        </button>
                      )}
                      {canEdit && activeTable === 'tasasYComisiones' && (
                        <button
                          className="btn-secondary"
                          style={{ padding: '4px 8px', fontSize: '14px', color: '#3b82f6' }}
                          onClick={() => onOpenDuplicateModal(row)}
                          title="Duplicar"
                        >
                          📑
                        </button>
                      )}
                      {canEdit && (
                        <>
                          <button
                            className="btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '14px' }}
                            onClick={() => onOpenEditModal(row)}
                            title="Editar"
                          >
                            ✏️
                          </button>
                          <button
                            className="btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }}
                            onClick={() => onDelete(row[currentTableConfig.idField || 'id'])}
                            title="Eliminar"
                          >
                            🗑️
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AuxiliaryTablesPage;
