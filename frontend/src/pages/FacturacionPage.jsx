import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import { useDebounce } from '../hooks/useDebounce';
import { useTableFilters } from '../hooks/useTableFilters';
import axiosClient, { downloadFile } from '../api/axiosClient';
import ExportExcelButton from '../components/ExportExcelButton';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { ArcaOnlineStatusPill, ArcaOfflineWarningBanner } from '../components/ArcaOnlineStatusPill';
import {
  AlertTriangle,
  Calendar,
  Download,
  FileSpreadsheet,
  Filter,
  History,
  Layers,
  RefreshCw,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { getLocalDateISO } from '../utils/dates';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';
import { useAuthStore } from '../store/useAuthStore';
import { ROLES_FACTURACION_CREDITOS_WRITE, getUserRole, hasWriteRole } from '../utils/roles';

const ALLOWED_ANULACION_ROLES = ['Administrador', 'Gerente', 'Responsable de Finanzas'];

const TIPO_COMPROBANTE_LABELS = {
  1: 'Factura A',
  2: 'ND A',
  3: 'NC A',
  4: 'Recibo A',
  6: 'Factura B',
  7: 'ND B',
  8: 'NC B',
  9: 'Recibo B',
  11: 'Factura C',
  12: 'ND C',
  13: 'NC C',
  15: 'Recibo C',
  19: 'Factura E',
  20: 'ND E',
  21: 'NC E',
  51: 'Factura M',
  52: 'ND M',
  53: 'NC M',
  54: 'Recibo M',
  201: 'FCE A',
  202: 'ND FCE A',
  203: 'NC FCE A',
  206: 'FCE B',
  207: 'ND FCE B',
  208: 'NC FCE B',
  211: 'FCE C',
  212: 'ND FCE C',
  213: 'NC FCE C',
};

const ENV_BADGE_LABELS = {
  mock: 'Mock',
  homologacion: 'Homologación',
  produccion: 'Producción',
};

const ESTADO_LOTE_STYLES = {
  COMPLETADO: {
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#34d399',
    border: '1px solid rgba(16, 185, 129, 0.35)',
  },
  COMPLETADO_CON_ERRORES: {
    bg: 'rgba(245, 158, 11, 0.14)',
    color: '#fbbf24',
    border: '1px solid rgba(245, 158, 11, 0.35)',
  },
  CANCELADO: {
    bg: 'rgba(148, 163, 184, 0.14)',
    color: '#cbd5e1',
    border: '1px solid rgba(148, 163, 184, 0.35)',
  },
  ABORTADO_ARCA: {
    bg: 'rgba(239, 68, 68, 0.14)',
    color: '#f87171',
    border: '1px solid rgba(239, 68, 68, 0.35)',
  },
  PROCESANDO: {
    bg: 'rgba(59, 130, 246, 0.14)',
    color: '#60a5fa',
    border: '1px solid rgba(59, 130, 246, 0.35)',
  },
  PENDIENTE: {
    bg: 'rgba(59, 130, 246, 0.14)',
    color: '#60a5fa',
    border: '1px solid rgba(59, 130, 246, 0.35)',
  },
};

const escapeCsvField = (val) => {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
};

const formatLoteComprobanteCell = (lote) => {
  const pv = Number(lote?.punto_venta ?? 0);
  const tc = Number(lote?.tipo_comprobante ?? 0);
  if (lote?.tipo_lote === 'ANULACION_NC') {
    const pvStr = pv === 0 ? 'Múltiples' : String(pv).padStart(4, '0');
    const tcStr = tc === 0 ? 'NC' : (TIPO_COMPROBANTE_LABELS[tc] || 'NC');
    return `${pvStr} · ${tcStr}`;
  }
  const pvStr = String(pv || 1).padStart(4, '0');
  const tcStr = TIPO_COMPROBANTE_LABELS[tc] || (tc ? `Cód. ${tc}` : '-');
  return `${pvStr} · ${tcStr}`;
};

const PENDIENTES_COLUMNS = [
  { key: 'id', type: 'text' },
  { key: 'fecha', type: 'date' },
  { key: 'socio_originador', type: 'list' },
  { key: 'vencimiento_cuota', type: 'date', treatDashAsEmpty: true },
  { key: 'proceso_nombre', type: 'list', treatDashAsEmpty: true },
  { key: 'tipo_cobranza', type: 'list' },
  { key: 'capital', type: 'number' },
  { key: 'interes', type: 'number' },
  { key: 'iva', type: 'number' },
  { key: 'importe_total', type: 'number' },
];

const FacturacionPage = () => {
  const limit = 1000;
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canExecuteAnulacion = ALLOWED_ANULACION_ROLES.includes(getUserRole(user));
  const canWriteFacturacion = hasWriteRole(user, ROLES_FACTURACION_CREDITOS_WRITE);
  const { startBatchLote, lastCompletedSeq } = useFacturacionLoteStore();
  const prevCompletedSeqRef = useRef(lastCompletedSeq);
  const filtersVersionRef = useRef(0);
  const [activeTab, setActiveTab] = useState('pendientes');
  const [loadingAll, setLoadingAll] = useState(false);

  const [filtroTipoLote, setFiltroTipoLote] = useState('');
  const [selectedProcesoId, setSelectedProcesoId] = useState('');
  const [previewTarget, setPreviewTarget] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [anulacionFechaEmision, setAnulacionFechaEmision] = useState('');
  const [anulacionFechaError, setAnulacionFechaError] = useState('');
  const [anulacionMotivo, setAnulacionMotivo] = useState('');
  const [submittingAnulacion, setSubmittingAnulacion] = useState(false);
  const [submitAnulacionError, setSubmitAnulacionError] = useState('');
  const [errorsModalLote, setErrorsModalLote] = useState(null);
  const [loadingErrorsLote, setLoadingErrorsLote] = useState(false);
  const [errorsModalFetchError, setErrorsModalFetchError] = useState('');

  const [filtroSocios, setFiltroSocios] = useState([]);
  const [filtroProcesos, setFiltroProcesos] = useState([]);
  const [filtroFechaEmisionDesde, setFiltroFechaEmisionDesde] = useState('');
  const [filtroFechaEmisionHasta, setFiltroFechaEmisionHasta] = useState('');
  const [filtroFechaVtoDesde, setFiltroFechaVtoDesde] = useState('');
  const [filtroFechaVtoHasta, setFiltroFechaVtoHasta] = useState('');
  
  const [procesando, setProcesando] = useState(false);
  const [fechaFacturacion, setFechaFacturacion] = useState(getLocalDateISO());
  const [minDateStr, setMinDateStr] = useState('');
  const maxDateStr = getLocalDateISO();
  const [arcaStatus, setArcaStatus] = useState(null);
  const [checkingArca, setCheckingArca] = useState(false);
  const [arcaOnline, setArcaOnline] = useState(null);
  const [arcaFetchFailed, setArcaFetchFailed] = useState(false);
  const arcaDefaultsInitializedRef = useRef(false);
  const [puntoVenta, setPuntoVenta] = useState(1);
  const [tipoComprobante, setTipoComprobante] = useState(6);
  
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');

  const formatCurrency = (value) => {
    if (value === null || value === undefined) return '-';
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value);
  };

  const activeFilters = useMemo(() => ({
    socios: filtroSocios,
    procesos: filtroProcesos,
    emisionDesde: filtroFechaEmisionDesde,
    emisionHasta: filtroFechaEmisionHasta,
    vtoDesde: filtroFechaVtoDesde,
    vtoHasta: filtroFechaVtoHasta,
  }), [filtroSocios, filtroProcesos, filtroFechaEmisionDesde, filtroFechaEmisionHasta, filtroFechaVtoDesde, filtroFechaVtoHasta]);
  
  const debouncedFilter = useDebounce(activeFilters, 500);

  useEffect(() => {
    filtersVersionRef.current += 1;
  }, [activeFilters, debouncedFilter]);

  const fetchPendientes = async ({ pageParam = 0, queryKey }) => {
    const [_key, filters] = queryKey;
    const p = {
      skip: pageParam * limit,
      limit: limit,
      ...(filters.socios && filters.socios.length > 0 && { socios: filters.socios.join(',') }),
      ...(filters.procesos && filters.procesos.length > 0 && { procesos: filters.procesos.join(',') }),
      ...(filters.emisionDesde && { fecha_emision_desde: filters.emisionDesde }),
      ...(filters.emisionHasta && { fecha_emision_hasta: filters.emisionHasta }),
      ...(filters.vtoDesde && { fecha_vto_desde: filters.vtoDesde }),
      ...(filters.vtoHasta && { fecha_vto_hasta: filters.vtoHasta }),
    };
    const res = await axiosClient.get('/api/v1/facturacion/pendientes', { params: p });
    return res.data;
  };

  const {
    data,
    isLoading: loading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage
  } = useInfiniteQuery({
    queryKey: ['pendientes', debouncedFilter],
    queryFn: fetchPendientes,
    getNextPageParam: (lastPage, pages) => {
       const loadedItems = pages.reduce((sum, page) => sum + (page?.items?.length || 0), 0);
       if (loadedItems < (lastPage?.total || 0)) {
           return pages.length;
       }
       return undefined;
    }
  });

  const pendientes = useMemo(() => data?.pages.flatMap(page => page.items) || [], [data]);
  const totalItems = data?.pages[0]?.total || 0;
  const cargados = pendientes.length;
  const hayRegistrosSinCargar = totalItems > cargados;

  const fetchUltimaFecha = useCallback(async () => {
    try {
      const res = await axiosClient.get('/api/v1/facturacion/ultima-fecha');
      if (res.data.ultima_fecha) {
        const ultima = res.data.ultima_fecha;
        const fallbackMinD = new Date();
        fallbackMinD.setDate(new Date().getDate() - 10);
        const fallbackStr = getLocalDateISO(fallbackMinD);
        // max of fallbackStr and ultima
        const newMin = ultima > fallbackStr ? ultima : fallbackStr;
        setMinDateStr(newMin);
        setFechaFacturacion(prev => prev < newMin ? newMin : prev);
      }
    } catch (error) {
      console.error("Error cargando última fecha:", error);
    }
  }, []);

  useEffect(() => {
    if (lastCompletedSeq > prevCompletedSeqRef.current) {
      prevCompletedSeqRef.current = lastCompletedSeq;
      queryClient.invalidateQueries({ queryKey: ['pendientes'] });
      queryClient.invalidateQueries({ queryKey: ['facturacion-lotes'] });
      fetchUltimaFecha();
    } else if (lastCompletedSeq < prevCompletedSeqRef.current) {
      prevCompletedSeqRef.current = lastCompletedSeq;
    }
  }, [lastCompletedSeq, queryClient, fetchUltimaFecha]);

  const {
    data: lotesData,
    isLoading: loadingLotes,
    isError: isErrorLotes,
    refetch: refetchLotes,
  } = useQuery({
    queryKey: ['facturacion-lotes', filtroTipoLote],
    queryFn: async () => {
      const params = {};
      if (filtroTipoLote) params.tipo_lote = filtroTipoLote;
      const res = await axiosClient.get('/api/v1/facturacion/lotes', { params });
      return res.data;
    },
    enabled: activeTab === 'lotes',
  });

  const {
    data: procesosRawData,
    isLoading: loadingProcesos,
  } = useQuery({
    queryKey: ['procesos-cobranza'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/procesos');
      return res.data;
    },
    enabled: activeTab === 'lotes',
  });

  const lotesList = useMemo(() => {
    if (Array.isArray(lotesData?.items)) return lotesData.items;
    if (Array.isArray(lotesData)) return lotesData;
    return [];
  }, [lotesData]);

  const procesosElegibles = useMemo(() => {
    const raw = Array.isArray(procesosRawData)
      ? procesosRawData
      : Array.isArray(procesosRawData?.items)
        ? procesosRawData.items
        : [];
    return raw.filter(
      (p) =>
        p.Estado !== 'REVERTIDO' &&
        ['INDIVIDUAL', 'MASIVO_CSV', 'RECURSO'].includes(p.Tipo)
    );
  }, [procesosRawData]);

  const validateAnulacionFecha = useCallback((value, preview) => {
    if (!value) {
      return 'Debe seleccionar una fecha de emisión válida.';
    }
    const minF = preview?.fecha_minima_valida;
    const maxF = preview?.fecha_maxima_valida;
    if (minF && value < minF) {
      return `La fecha de emisión (${value}) no puede ser anterior a la fecha mínima válida ARCA (${minF}).`;
    }
    if (maxF && value > maxF) {
      return `La fecha de emisión (${value}) no puede ser posterior a la fecha máxima válida (${maxF}).`;
    }
    return '';
  }, []);

  const handleOpenAnulacionPreview = async ({ type, id, label }) => {
    if (!canExecuteAnulacion) return;
    setPreviewTarget({ type, id, label });
    setPreviewData(null);
    setPreviewError('');
    setSubmitAnulacionError('');
    setAnulacionFechaError('');
    setAnulacionMotivo('');
    setPreviewLoading(true);

    try {
      const body =
        type === 'lote'
          ? { lote_origen_id: Number(id) }
          : { proceso_origen_id: Number(id) };
      const res = await axiosClient.post('/api/v1/facturacion/anular-masivo/preview', body);
      const dataPreview = res.data;
      setPreviewData(dataPreview);
      const suggestedDate =
        dataPreview?.fecha_emision_sugerida ||
        dataPreview?.fecha_emision_evaluada ||
        getLocalDateISO();
      setAnulacionFechaEmision(suggestedDate);
      const localDateErr = validateAnulacionFecha(suggestedDate, dataPreview);
      setAnulacionFechaError(
        localDateErr ||
          (dataPreview?.fecha_valida === false
            ? dataPreview?.fecha_error || 'La fecha de emisión no es válida según ARCA.'
            : '')
      );
    } catch (err) {
      setPreviewError(
        err.response?.data?.detail ||
          err.message ||
          'No se pudo obtener la vista previa de anulación.'
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleCloseAnulacionPreview = () => {
    if (submittingAnulacion) return;
    setPreviewTarget(null);
    setPreviewData(null);
    setPreviewError('');
    setSubmitAnulacionError('');
    setAnulacionFechaError('');
  };

  const handleAnulacionFechaChange = (nextVal) => {
    setAnulacionFechaEmision(nextVal);
    setAnulacionFechaError(validateAnulacionFecha(nextVal, previewData));
    setSubmitAnulacionError('');
  };

  const handleConfirmAnulacionMasiva = async (e) => {
    e.preventDefault();
    if (!canExecuteAnulacion || !previewTarget || !previewData || isArcaOffline) return;

    const localDateErr = validateAnulacionFecha(anulacionFechaEmision, previewData);
    if (localDateErr) {
      setAnulacionFechaError(localDateErr);
      return;
    }

    setSubmittingAnulacion(true);
    setSubmitAnulacionError('');
    try {
      const payload = {
        ...(previewTarget.type === 'lote'
          ? { lote_origen_id: Number(previewTarget.id) }
          : { proceso_origen_id: Number(previewTarget.id) }),
        fecha_emision: anulacionFechaEmision,
        motivo: anulacionMotivo.trim() || null,
        confirmar_real: isRealArcaEnv,
      };
      const res = await axiosClient.post('/api/v1/facturacion/anular-masivo', payload);
      const lotePayload = res.data?.lote || {
        id: res.data?.lote_id,
        tipo_lote: 'ANULACION_NC',
        motivo: anulacionMotivo.trim() || null,
        estado: 'PENDIENTE',
        environment: envActual,
        total_items: previewData.cantidad_facturas,
        procesadas: 0,
        emitidas_count: 0,
        fallidas_count: 0,
        porcentaje: 0,
        puede_cancelar: true,
      };
      setPreviewTarget(null);
      setPreviewData(null);
      setAnulacionMotivo('');
      startBatchLote(lotePayload);
    } catch (err) {
      if (err.response?.status !== 423) {
        setSubmitAnulacionError(
          err.response?.data?.detail ||
            err.message ||
            'No se pudo iniciar la anulación masiva.'
        );
      }
    } finally {
      setSubmittingAnulacion(false);
    }
  };

  const handleOpenErrorsModal = async (loteRow) => {
    setErrorsModalLote({ ...loteRow, errores: [] });
    setErrorsModalFetchError('');
    setLoadingErrorsLote(true);
    try {
      const res = await axiosClient.get(`/api/v1/facturacion/lotes/${loteRow.id}`);
      setErrorsModalLote(res.data || loteRow);
    } catch (err) {
      setErrorsModalFetchError(
        err.response?.data?.detail ||
          err.message ||
          'No se pudieron cargar los detalles de error del lote.'
      );
    } finally {
      setLoadingErrorsLote(false);
    }
  };

  const handleExportLoteErrorsExcel = (loteDetail) => {
    const errores = Array.isArray(loteDetail?.errores) ? loteDetail.errores : [];
    if (errores.length === 0) return;
    const useAnulacionCols =
      loteDetail?.tipo_lote === 'ANULACION_NC' ||
      errores.some((err) => err?.comprobante_original);
    const rows = useAnulacionCols
      ? errores.map((err) => ({
          'Comprobante Original': err.comprobante_original || '-',
          'ID Cobranza': err.cobranza_id ?? '-',
          Error: err.error,
        }))
      : errores.map((err) => ({
          'ID Cobranza': err.cobranza_id,
          Error: err.error,
        }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Errores');
    XLSX.writeFile(
      workbook,
      useAnulacionCols
        ? `errores_anulacion_lote_${loteDetail.id || 'detalle'}.xlsx`
        : `errores_facturacion_lote_${loteDetail.id || 'detalle'}.xlsx`
    );
  };

  const handleExportLoteErrorsCsv = (loteDetail) => {
    const errores = Array.isArray(loteDetail?.errores) ? loteDetail.errores : [];
    if (errores.length === 0) return;
    const useAnulacionCols =
      loteDetail?.tipo_lote === 'ANULACION_NC' ||
      errores.some((err) => err?.comprobante_original);
    const header = useAnulacionCols
      ? '"Comprobante Original","ID Cobranza","Error"'
      : '"ID Cobranza","Error"';
    const lines = useAnulacionCols
      ? errores.map(
          (err) =>
            `${escapeCsvField(err.comprobante_original || '-')},${escapeCsvField(err.cobranza_id ?? '-')},${escapeCsvField(err.error)}`
        )
      : errores.map(
          (err) => `${escapeCsvField(err.cobranza_id)},${escapeCsvField(err.error)}`
        );
    const csvContent = `\uFEFF${[header, ...lines].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      useAnulacionCols
        ? `errores_anulacion_lote_${loteDetail.id || 'detalle'}.csv`
        : `errores_facturacion_lote_${loteDetail.id || 'detalle'}.csv`
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const refreshArcaStatus = useCallback(async (force = false) => {
    setCheckingArca(true);
    try {
      const res = await axiosClient.get('/api/v1/system/arca/status', {
        params: force ? { check_online: true, force: true } : { check_online: true },
      });
      const st = res?.data;
      if (st) {
        setArcaStatus(st);
        setArcaOnline(st.arca_online === false ? false : true);
        setArcaFetchFailed(false);
        if (!arcaDefaultsInitializedRef.current) {
          arcaDefaultsInitializedRef.current = true;
          if (st.punto_venta_default) {
            setPuntoVenta(Number(st.punto_venta_default));
          }
          if (
            st.condicion_iva_emisor === 'MONOTRIBUTISTA' ||
            st.condicion_iva_emisor === 'EXENTO'
          ) {
            setTipoComprobante(11);
          } else {
            setTipoComprobante(6);
          }
        }
      } else {
        setArcaOnline(false);
        setArcaFetchFailed(true);
      }
    } catch {
      setArcaOnline(false);
      setArcaFetchFailed(true);
    } finally {
      setCheckingArca(false);
    }
  }, []);

  const envActual = (arcaStatus?.environment || 'mock').toLowerCase();
  const isRealArcaEnv = envActual === 'produccion' || envActual === 'homologacion';
  const isArcaOffline = arcaFetchFailed || (isRealArcaEnv && arcaOnline === false);

  useEffect(() => {
    fetchUltimaFecha();

    // Set default dates to current month
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    setFechaDesde(getLocalDateISO(firstDay));
    setFechaHasta(getLocalDateISO(lastDay));
  }, [fetchUltimaFecha]);

  useEffect(() => {
    refreshArcaStatus(false);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        refreshArcaStatus(false);
      }
    }, 60000);
    return () => clearInterval(interval);
  }, [refreshArcaStatus]);

  const handleCargarTodos = async () => {
    if (loadingAll || !hasNextPage) return;
    const startVersion = filtersVersionRef.current;
    setLoadingAll(true);
    try {
      let prevCount = pendientes.length;
      while (true) {
        if (filtersVersionRef.current !== startVersion) break;
        const result = await fetchNextPage();
        if (filtersVersionRef.current !== startVersion) break;
        if (!result || result.isError) break;
        const nextCount =
          result.data?.pages?.reduce(
            (sum, page) => sum + (page?.items?.length || 0),
            0
          ) ?? 0;
        if (!result.hasNextPage || nextCount <= prevCount) {
          break;
        }
        prevCount = nextCount;
      }
    } finally {
      setLoadingAll(false);
    }
  };

  const handleProcesar = async () => {
    if (isArcaOffline) return;
    const envActual = (arcaStatus?.environment || 'mock').toLowerCase();
    const esReal = envActual === 'homologacion' || envActual === 'produccion';
    const tipoLabel =
      Number(tipoComprobante) === 11
        ? 'Factura C (Cod. 011)'
        : 'Factura B (Cod. 006)';
    const pvStr = String(puntoVenta || 1).padStart(4, '0');
    const sinCargar = Math.max(0, totalItems - pendientes.length);

    const unloadedWarningHtml =
      sinCargar > 0
        ? `
          <div style="margin:12px 0;padding:10px 12px;border-radius:8px;border:1px solid rgba(245,158,11,0.6);background:rgba(245,158,11,0.12);color:#f59e0b;">
            <strong>Atención:</strong> hay <strong>${sinCargar.toLocaleString('es-AR')}</strong> cobranzas pendientes que no fueron cargadas en pantalla y no se incluirán en este lote. Podés cancelar y pulsar <strong>"Cargar todos"</strong> para incluirlas.
          </div>
        `
        : '';

    const confirmResult = await Swal.fire({
      icon: esReal || sinCargar > 0 ? 'warning' : 'question',
      title:
        envActual === 'produccion'
          ? '⚠️ Confirmar Emisión Fiscal REAL en ARCA (PRODUCCIÓN)'
          : envActual === 'homologacion'
            ? 'Confirmar Emisión en ARCA (HOMOLOGACIÓN)'
            : 'Confirmar Simulación de Facturación (MODO MOCK)',
      html: `
        <div style="text-align:left;font-size:14px;line-height:1.6;">
          <p>${
            esReal
              ? `Estás por emitir comprobantes electrónicos reales ante <strong>ARCA (${envActual.toUpperCase()})</strong>:`
              : `Estás por iniciar la facturación masiva en modo simulación (<strong>MOCK</strong>):`
          }</p>
          <ul style="margin:8px 0;padding-left:18px;">
            <li><strong>Cantidad de cobranzas:</strong> ${filteredPendientes.length}</li>
            <li><strong>Punto de Venta:</strong> ${pvStr}</li>
            <li><strong>Tipo de Comprobante:</strong> ${tipoLabel}</li>
            <li><strong>Fecha de Emisión:</strong> ${fechaFacturacion}</li>
            <li><strong>Importe Total:</strong> ${formatCurrency(totales.importe_total)}</li>
          </ul>
          ${unloadedWarningHtml}
          <p style="color:#f59e0b;margin-top:8px;"><strong>${
            esReal
              ? '¿Confirmás que deseás emitir estas facturas reales en ARCA?'
              : '¿Confirmás iniciar el lote de facturación simulada?'
          }</strong></p>
        </div>
      `,
      showCancelButton: true,
      confirmButtonColor:
        envActual === 'produccion' ? '#dc2626' : '#2563eb',
      cancelButtonColor: '#64748b',
      confirmButtonText: esReal
        ? 'Sí, emitir facturas reales en ARCA'
        : 'Sí, iniciar facturación (Mock)',
      cancelButtonText: 'Cancelar',
    });
    if (!confirmResult.isConfirmed) return;

    setProcesando(true);
    try {
      const payload = {
        cobranza_ids: filteredPendientes.map((p) => p.id),
        fecha_emision: fechaFacturacion,
        punto_venta: Number(puntoVenta || 1),
        tipo_comprobante: Number(tipoComprobante || 6),
        confirmar_real: esReal,
      };
      const res = await axiosClient.post('/api/v1/facturacion/procesar', payload);
      const lotePayload = res.data?.lote || {
        id: res.data?.lote_id,
        estado: 'PENDIENTE',
        environment: envActual,
        total_items: filteredPendientes.length,
        procesadas: 0,
        emitidas_count: 0,
        fallidas_count: 0,
        porcentaje: 0,
        puede_cancelar: true,
      };
      startBatchLote(lotePayload);
    } catch (error) {
      if (error.response?.status !== 423) {
        await Swal.fire({
          icon: 'error',
          title: 'Error procesando facturas',
          text: error.response?.data?.detail || error.message,
        });
      }
    } finally {
      setProcesando(false);
    }
  };

  const handleDescargarLibro = async () => {
    const params = new URLSearchParams();
    if (fechaDesde) params.append('fecha_desde', fechaDesde);
    if (fechaHasta) params.append('fecha_hasta', fechaHasta);
    await downloadFile('/api/v1/facturacion/libro-iva', Object.fromEntries(params), 'libro_iva.xlsx');
  };

  const handleDescargarMasivo = async () => {
    const params = new URLSearchParams();
    if (fechaDesde) params.append('fecha_desde', fechaDesde);
    if (fechaHasta) params.append('fecha_hasta', fechaHasta);
    await downloadFile('/api/v1/facturacion/descargar-masivo', Object.fromEntries(params), 'facturas.zip');
  };

  const [knownSocios, setKnownSocios] = useState([]);
  const [knownProcesos, setKnownProcesos] = useState([]);

  useEffect(() => {
    setKnownSocios((prev) => {
      const next = new Set([...prev, ...filtroSocios]);
      pendientes.forEach((p) => {
        if (p.socio_originador) next.add(p.socio_originador);
      });
      const sorted = Array.from(next).sort();
      return sorted.length === prev.length && sorted.every((v, i) => v === prev[i])
        ? prev
        : sorted;
    });
    setKnownProcesos((prev) => {
      const next = new Set([...prev, ...filtroProcesos]);
      pendientes.forEach((p) => {
        if (p.proceso_nombre) next.add(p.proceso_nombre);
      });
      const sorted = Array.from(next).sort();
      return sorted.length === prev.length && sorted.every((v, i) => v === prev[i])
        ? prev
        : sorted;
    });
  }, [pendientes, filtroSocios, filtroProcesos]);

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    hasEmptyOptions,
    sortedData: filteredPendientes,
    sortConfig,
    toggleSort,
  } = useTableFilters(pendientes, PENDIENTES_COLUMNS);

  const totalActiveFilters =
    activeFilterCount +
    (filtroSocios.length > 0 ? 1 : 0) +
    (filtroProcesos.length > 0 ? 1 : 0) +
    (filtroFechaEmisionDesde || filtroFechaEmisionHasta ? 1 : 0) +
    (filtroFechaVtoDesde || filtroFechaVtoHasta ? 1 : 0);

  const handleClearAllFilters = () => {
    clearAllFilters();
    setFiltroSocios([]);
    setFiltroProcesos([]);
    setFiltroFechaEmisionDesde('');
    setFiltroFechaEmisionHasta('');
    setFiltroFechaVtoDesde('');
    setFiltroFechaVtoHasta('');
  };

  const totales = useMemo(() => {
    return filteredPendientes.reduce((acc, p) => ({
      capital: acc.capital + (p.capital || 0),
      interes: acc.interes + (p.interes || 0),
      iva: acc.iva + (p.iva || 0),
      importe_total: acc.importe_total + (p.importe_total || 0)
    }), { capital: 0, interes: 0, iva: 0, importe_total: 0 });
  }, [filteredPendientes]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2>Gestión de Facturación (ARCA)</h2>
          <p>Visualizá cobranzas pendientes de facturar, procesá emisiones automáticas y descargá reportes.</p>
        </div>
        <ArcaOnlineStatusPill
          environment={arcaStatus?.environment || 'mock'}
          arcaOnline={arcaOnline}
          checking={checkingArca}
          detalle={arcaStatus?.arca_detalle_conexion || ''}
          servidores={arcaStatus?.arca_servidores || null}
          fetchFailed={arcaFetchFailed}
          onRefresh={() => refreshArcaStatus(true)}
        />
      </header>

      <ArcaOfflineWarningBanner
        visible={isArcaOffline}
        environment={envActual}
        detalle={arcaStatus?.arca_detalle_conexion || ''}
        checking={checkingArca}
        onRetry={() => refreshArcaStatus(true)}
      />

      <div className="tabs-container" style={{ marginBottom: '20px' }}>
        <button
          type="button"
          className={`tab-button ${activeTab === 'pendientes' ? 'active' : ''}`}
          onClick={() => setActiveTab('pendientes')}
        >
          Pendientes y Reportes
        </button>
        <button
          type="button"
          className={`tab-button ${activeTab === 'lotes' ? 'active' : ''}`}
          onClick={() => setActiveTab('lotes')}
        >
          Lotes y Anulaciones
        </button>
      </div>

      {activeTab === 'pendientes' && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* Panel Superior - Pendientes */}
        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>Cobranzas Pendientes ({filteredPendientes.length})</h3>
              {hayRegistrosSinCargar && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', color: '#fbbf24' }}>
                    Mostrando {cargados.toLocaleString('es-AR')} de {totalItems.toLocaleString('es-AR')}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleCargarTodos}
                    disabled={isFetchingNextPage || loadingAll}
                    style={{ padding: '6px 12px', fontSize: '12px' }}
                  >
                    {loadingAll ? 'Cargando todos...' : 'Cargar todos'}
                  </button>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={totalActiveFilters}
                onClear={handleClearAllFilters}
              />
              <ExportExcelButton 
                data={pendientes} 
                filteredData={filteredPendientes} 
                filename="cobranzas_pendientes" 
              />
              {canWriteFacturacion && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--surface-color)', padding: '0 8px', height: '40px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
                    <label style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>PV:</label>
                    <input
                      type="number"
                      min="1"
                      max="99999"
                      value={puntoVenta}
                      onChange={(e) => setPuntoVenta(Number(e.target.value) || 1)}
                      style={{ width: '64px', background: 'transparent', border: 'none', color: 'var(--text-primary)', fontSize: '13px', outline: 'none' }}
                      title="Punto de Venta ARCA"
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--surface-color)', padding: '0 8px', height: '40px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
                    <label style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>Comprobante:</label>
                    <select
                      value={tipoComprobante}
                      onChange={(e) => setTipoComprobante(Number(e.target.value))}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', fontSize: '13px', outline: 'none' }}
                    >
                      <option value={6}>Factura B (006)</option>
                      <option value={11}>Factura C (011)</option>
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--surface-color)', padding: '0 8px', height: '40px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
                    <label style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>Fecha Factura:</label>
                    <input 
                      type="date" 
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', fontSize: '13px', outline: 'none' }}
                      value={fechaFacturacion}
                      min={minDateStr}
                      max={maxDateStr}
                      onChange={(e) => setFechaFacturacion(e.target.value)}
                      title="Fecha de emisión del comprobante (ARCA permite hasta 10 días hacia atrás)"
                    />
                  </div>
                  <button 
                    className="btn-primary" 
                    onClick={handleProcesar} 
                    disabled={procesando || filteredPendientes.length === 0 || isArcaOffline}
                    title={isArcaOffline ? 'Emisión deshabilitada: ARCA se encuentra caído o sin conexión' : undefined}
                  >
                    {procesando ? 'Procesando...' : 'Procesar Facturación ⚡'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Panel de Filtros */}
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            border: '1px solid var(--border-color)', 
            borderRadius: 'var(--radius-md)', 
            padding: '20px', 
            marginBottom: '24px'
          }}>
            <h4 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: 'var(--text-primary)', fontWeight: '600' }}>
              <Filter size={16} color="var(--accent-primary)" /> Filtros de Búsqueda
            </h4>
            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 250px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '500', marginBottom: '4px', color: 'var(--text-primary)' }}>
                  <Users size={14} color="var(--accent-primary)" /> Socio Originador
                </label>
                <ExcelListFilter
                  availableOptions={knownSocios}
                  selectedOptions={filtroSocios}
                  onChange={setFiltroSocios}
                  title="Seleccionar socios..."
                />
              </div>
              
              <div style={{ flex: '1 1 250px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '500', marginBottom: '8px', color: 'var(--text-primary)' }}>
                  <Calendar size={14} color="var(--accent-primary)" /> Emisión Cobranza
                </label>
                <div style={{ 
                  display: 'flex', alignItems: 'center', background: 'var(--surface-color)', 
                  border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '2px 8px',
                  gap: '8px', height: '40px'
                }}>
                  <input 
                    type="date" 
                    style={{ border: 'none', background: 'transparent', color: 'var(--text-primary)', flex: 1, fontSize: '13px', outline: 'none' }} 
                    value={filtroFechaEmisionDesde} onChange={e => setFiltroFechaEmisionDesde(e.target.value)} title="Desde" 
                  />
                  <span style={{ color: 'var(--text-muted)', fontSize: '14px', fontWeight: 'bold' }}>→</span>
                  <input 
                    type="date" 
                    style={{ border: 'none', background: 'transparent', color: 'var(--text-primary)', flex: 1, fontSize: '13px', outline: 'none' }} 
                    value={filtroFechaEmisionHasta} onChange={e => setFiltroFechaEmisionHasta(e.target.value)} title="Hasta" 
                  />
                </div>
              </div>

              <div style={{ flex: '1 1 250px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '500', marginBottom: '8px', color: 'var(--text-primary)' }}>
                  <Calendar size={14} color="var(--accent-primary)" /> Vencimiento Cuota
                </label>
                <div style={{ 
                  display: 'flex', alignItems: 'center', background: 'var(--surface-color)', 
                  border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '2px 8px',
                  gap: '8px', height: '40px'
                }}>
                  <input 
                    type="date" 
                    style={{ border: 'none', background: 'transparent', color: 'var(--text-primary)', flex: 1, fontSize: '13px', outline: 'none' }} 
                    value={filtroFechaVtoDesde} onChange={e => setFiltroFechaVtoDesde(e.target.value)} title="Desde" 
                  />
                  <span style={{ color: 'var(--text-muted)', fontSize: '14px', fontWeight: 'bold' }}>→</span>
                  <input 
                    type="date" 
                    style={{ border: 'none', background: 'transparent', color: 'var(--text-primary)', flex: 1, fontSize: '13px', outline: 'none' }} 
                    value={filtroFechaVtoHasta} onChange={e => setFiltroFechaVtoHasta(e.target.value)} title="Hasta" 
                  />
                </div>
              </div>

              <div style={{ flex: '1 1 250px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '500', marginBottom: '4px', color: 'var(--text-primary)' }}>
                  <Layers size={14} color="var(--accent-primary)" /> Proceso de Cobranza
                </label>
                <ExcelListFilter
                  availableOptions={knownProcesos}
                  selectedOptions={filtroProcesos}
                  onChange={setFiltroProcesos}
                  title="Seleccionar procesos..."
                />
              </div>
            </div>
          </div>
          
          <div className="table-responsive" style={{ maxHeight: '500px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ minWidth: '90px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('id')}>
                    ID <SortIcon columnKey="id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.id || ''}
                        onChange={(val) => setFilter('id', val)}
                        hasEmpty={hasEmptyOptions.id}
                        title="Filtrar ID..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '130px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('fecha')}>
                    Fecha Cobranza <SortIcon columnKey="fecha" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelDateFilter
                        availableDates={availableOptions.fecha || []}
                        selectedDates={filters.fecha || []}
                        onChange={(val) => setFilter('fecha', val)}
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('socio_originador')}>
                    Socio Originador <SortIcon columnKey="socio_originador" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.socio_originador || []}
                        selectedOptions={filters.socio_originador || []}
                        onChange={(val) => setFilter('socio_originador', val)}
                        title="Filtrar Socio..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('vencimiento_cuota')}>
                    Vto. Cuota <SortIcon columnKey="vencimiento_cuota" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelDateFilter
                        availableDates={availableOptions.vencimiento_cuota || []}
                        selectedDates={filters.vencimiento_cuota || []}
                        onChange={(val) => setFilter('vencimiento_cuota', val)}
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '160px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('proceso_nombre')}>
                    Proceso <SortIcon columnKey="proceso_nombre" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.proceso_nombre || []}
                        selectedOptions={filters.proceso_nombre || []}
                        onChange={(val) => setFilter('proceso_nombre', val)}
                        title="Filtrar Proceso..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('tipo_cobranza')}>
                    Tipo <SortIcon columnKey="tipo_cobranza" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.tipo_cobranza || []}
                        selectedOptions={filters.tipo_cobranza || []}
                        onChange={(val) => setFilter('tipo_cobranza', val)}
                        title="Filtrar Tipo..."
                      />
                    </div>
                  </th>
                  <th style={{ textAlign: 'right', minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('capital')}>
                    NO GRAVADO <SortIcon columnKey="capital" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.capital || {}}
                        onChange={(val) => setFilter('capital', val)}
                        title="Filtrar No Gravado..."
                      />
                    </div>
                  </th>
                  <th style={{ textAlign: 'right', minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('interes')}>
                    GRAVADO <SortIcon columnKey="interes" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.interes || {}}
                        onChange={(val) => setFilter('interes', val)}
                        title="Filtrar Gravado..."
                      />
                    </div>
                  </th>
                  <th style={{ textAlign: 'right', minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('iva')}>
                    IVA <SortIcon columnKey="iva" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.iva || {}}
                        onChange={(val) => setFilter('iva', val)}
                        title="Filtrar IVA..."
                      />
                    </div>
                  </th>
                  <th style={{ textAlign: 'right', minWidth: '130px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('importe_total')}>
                    Importe Total <SortIcon columnKey="importe_total" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.importe_total || {}}
                        onChange={(val) => setFilter('importe_total', val)}
                        title="Filtrar Importe Total..."
                      />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', padding: '30px' }}>Cargando datos...</td></tr>
                ) : filteredPendientes.length === 0 ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>No hay cobranzas pendientes con los filtros aplicados.</td></tr>
                ) : (
                  filteredPendientes.map(p => (
                    <tr key={p.id}>
                      <td>#{p.id}</td>
                      <td>{p.fecha}</td>
                      <td>{p.socio_originador}</td>
                      <td>{p.vencimiento_cuota || '-'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.proceso_nombre || '-'}</td>
                      <td>{p.tipo_cobranza}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(p.capital)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(p.interes)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(p.iva)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 'bold', whiteSpace: 'nowrap' }}>{formatCurrency(p.importe_total)}</td>
                    </tr>
                  ))
                )}
                {hasNextPage && (
                  <tr>
                    <td colSpan="10" style={{ textAlign: 'center', padding: '15px' }}>
                      <button 
                        className="btn-primary" 
                        onClick={() => fetchNextPage()}
                        disabled={isFetchingNextPage || loadingAll}
                        style={{ width: 'auto', padding: '8px 20px', margin: '0 auto', display: 'block' }}
                      >
                        {isFetchingNextPage ? "Cargando más registros..." : "Mostrar más registros"}
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
              {!loading && filteredPendientes.length > 0 && (
                <tfoot>
                  <tr style={{ background: 'var(--surface-color)', fontWeight: 'bold' }}>
                    <td colSpan="6" style={{ textAlign: 'right', paddingRight: '20px' }}>
                      TOTALES (Mostrando {filteredPendientes.length} de {totalItems}):
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--accent-primary)' }}>{formatCurrency(totales.capital)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--accent-primary)' }}>{formatCurrency(totales.interes)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--accent-primary)' }}>{formatCurrency(totales.iva)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--accent-primary)', fontSize: '1.1em' }}>{formatCurrency(totales.importe_total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Panel Inferior - Reportes */}
        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
          <h3 style={{ marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '10px' }}>
            Reportes y Descargas Generales 📥
          </h3>
          
          <div style={{ display: 'flex', gap: '20px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <label style={{ display: 'block', fontSize: '14px', marginBottom: '8px', color: 'var(--text-muted)' }}>Fecha Desde</label>
              <div style={{ display: 'flex', alignItems: 'center', background: 'var(--surface-color)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '0 8px' }}>
                <Calendar size={16} color="var(--accent-primary)" style={{ marginRight: '8px' }} />
                <input 
                  type="date" 
                  className="form-control" 
                  style={{ border: 'none', paddingLeft: 0 }}
                  value={fechaDesde} 
                  onChange={e => setFechaDesde(e.target.value)} 
                />
              </div>
            </div>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <label style={{ display: 'block', fontSize: '14px', marginBottom: '8px', color: 'var(--text-muted)' }}>Fecha Hasta</label>
              <div style={{ display: 'flex', alignItems: 'center', background: 'var(--surface-color)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '0 8px' }}>
                <Calendar size={16} color="var(--accent-primary)" style={{ marginRight: '8px' }} />
                <input 
                  type="date" 
                  className="form-control" 
                  style={{ border: 'none', paddingLeft: 0 }}
                  value={fechaHasta} 
                  onChange={e => setFechaHasta(e.target.value)} 
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button className="btn-secondary" onClick={handleDescargarLibro} style={{ height: '42px', padding: '0 20px' }}>
                Descargar Libro IVA (Excel)
              </button>
              <button className="btn-secondary" onClick={handleDescargarMasivo} style={{ height: '42px', padding: '0 20px' }}>
                Descargar PDFs (ZIP)
              </button>
            </div>
          </div>
        </div>

      </div>
      )}

      {activeTab === 'lotes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Sección A: Anular por Proceso de Cobranza */}
          <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
              <div>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <RotateCcw size={18} color="#f87171" />
                  Anular Facturas por Proceso de Cobranza
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--text-muted)' }}>
                  Seleccioná un proceso de cobranza para emitir Notas de Crédito masivas sobre sus facturas pendientes de anulación y reabrir sus cobranzas al 100%.
                </p>
              </div>
            </div>

            {!canExecuteAnulacion && (
              <div
                role="status"
                style={{
                  marginBottom: '12px',
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'rgba(148, 163, 184, 0.12)',
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  fontSize: '13px',
                  color: 'var(--text-secondary)',
                }}
              >
                Tu rol actual permite consultar el historial de lotes, pero la ejecución de anulaciones masivas está habilitada solo para Administrador, Gerente o Responsable de Finanzas.
              </div>
            )}

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: '1 1 380px' }}>
                <label
                  htmlFor="proceso-anulacion-select"
                  style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px', color: 'var(--text-primary)' }}
                >
                  Proceso de Cobranza
                </label>
                <select
                  id="proceso-anulacion-select"
                  aria-label="Proceso de Cobranza"
                  className="form-control"
                  value={selectedProcesoId}
                  onChange={(e) => setSelectedProcesoId(e.target.value)}
                  disabled={loadingProcesos}
                >
                  <option value="">
                    {loadingProcesos
                      ? 'Cargando procesos de cobranza...'
                      : '-- Seleccionar proceso de cobranza --'}
                  </option>
                  {procesosElegibles.map((p) => {
                    const desc = p['Descripción'] && p['Descripción'] !== '-' ? ` — ${p['Descripción']}` : '';
                    const fecha = p['Fecha Ejecución'] && p['Fecha Ejecución'] !== '-' ? ` (${p['Fecha Ejecución']})` : '';
                    return (
                      <option key={p.ID} value={String(p.ID)}>
                        {`Lote #${p.ID} - ${p.Tipo}${desc}${fecha}`}
                      </option>
                    );
                  })}
                </select>
              </div>
              {canExecuteAnulacion && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!selectedProcesoId || isArcaOffline || previewLoading}
                  title={isArcaOffline ? 'Anulación deshabilitada: ARCA se encuentra caído o sin conexión' : undefined}
                  style={{ width: 'auto', height: '42px', padding: '0 20px', backgroundColor: '#dc2626' }}
                  onClick={() => {
                    const proc = procesosElegibles.find((p) => String(p.ID) === String(selectedProcesoId));
                    const label = proc
                      ? `Proceso #${proc.ID} - ${proc.Tipo}${proc['Descripción'] && proc['Descripción'] !== '-' ? ` (${proc['Descripción']})` : ''}`
                      : `Proceso #${selectedProcesoId}`;
                    handleOpenAnulacionPreview({
                      type: 'proceso',
                      id: selectedProcesoId,
                      label,
                    });
                  }}
                >
                  Anular Proceso con NC
                </button>
              )}
            </div>
          </div>

          {/* Sección B: Historial de Lotes */}
          <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <History size={18} color="var(--accent-primary)" />
                Historial de Lotes ({lotesList.length})
              </h3>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label htmlFor="filtro-tipo-lote" style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                  Tipo de Lote:
                </label>
                <select
                  id="filtro-tipo-lote"
                  aria-label="Filtrar por tipo de lote"
                  className="form-control"
                  style={{ width: 'auto', minWidth: '190px' }}
                  value={filtroTipoLote}
                  onChange={(e) => setFiltroTipoLote(e.target.value)}
                >
                  <option value="">Todos los lotes</option>
                  <option value="EMISION">EMISION (Facturación)</option>
                  <option value="ANULACION_NC">ANULACION_NC (Notas de Crédito)</option>
                </select>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => refetchLotes()}
                  disabled={loadingLotes}
                  style={{ height: '38px', padding: '0 14px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <RefreshCw size={14} />
                  Actualizar
                </button>
              </div>
            </div>

            {isErrorLotes && (
              <div role="alert" className="alert alert-error" style={{ marginBottom: '16px' }}>
                No se pudo cargar el historial de lotes.
              </div>
            )}

            <div className="table-responsive" style={{ maxHeight: '520px', overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Tipo</th>
                    <th>Origen</th>
                    <th>PV / Comprobante</th>
                    <th>Entorno</th>
                    <th>Fecha Emisión</th>
                    <th>Iniciado Por</th>
                    <th>Estado</th>
                    <th>Resumen</th>
                    <th style={{ textAlign: 'center' }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingLotes ? (
                    <tr>
                      <td colSpan="10" style={{ textAlign: 'center', padding: '30px' }}>
                        Cargando historial de lotes...
                      </td>
                    </tr>
                  ) : lotesList.length === 0 ? (
                    <tr>
                      <td colSpan="10" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                        No hay lotes registrados para el filtro seleccionado.
                      </td>
                    </tr>
                  ) : (
                    lotesList.map((l) => {
                      const isAnulacionRow = l.tipo_lote === 'ANULACION_NC';
                      const estadoUpper = String(l.estado || '').toUpperCase();
                      const estadoStyle = ESTADO_LOTE_STYLES[estadoUpper] || ESTADO_LOTE_STYLES.CANCELADO;
                      const envKey = String(l.environment || 'mock').toLowerCase();
                      const envLabel = ENV_BADGE_LABELS[envKey] || envKey.toUpperCase();
                      const origenText =
                        l.origen_label ||
                        (l.lote_origen_id
                          ? `Lote #${l.lote_origen_id}`
                          : l.proceso_origen_id
                            ? `Proceso #${l.proceso_origen_id}`
                            : '-');
                      const hasErrors =
                        Number(l.fallidas_count || 0) > 0 ||
                        Boolean(l.lote_abortado) ||
                        ['COMPLETADO_CON_ERRORES', 'ABORTADO_ARCA'].includes(estadoUpper);
                      const canAnularRow =
                        canExecuteAnulacion &&
                        !isAnulacionRow &&
                        Number(l.emitidas_count || 0) > 0;

                      return (
                        <tr key={l.id}>
                          <td style={{ fontWeight: 600 }}>#{l.id}</td>
                          <td>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 700,
                                background: isAnulacionRow ? 'rgba(239, 68, 68, 0.14)' : 'rgba(59, 130, 246, 0.14)',
                                color: isAnulacionRow ? '#fca5a5' : '#93c5fd',
                                border: isAnulacionRow
                                  ? '1px solid rgba(239, 68, 68, 0.35)'
                                  : '1px solid rgba(59, 130, 246, 0.35)',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {isAnulacionRow ? 'ANULACION_NC' : 'EMISION'}
                            </span>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{origenText}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{formatLoteComprobanteCell(l)}</td>
                          <td>{envLabel}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{l.fecha_emision || '-'}</td>
                          <td>{l.iniciado_por_nombre || '-'}</td>
                          <td>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '3px 8px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: 700,
                                background: estadoStyle.bg,
                                color: estadoStyle.color,
                                border: estadoStyle.border,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {estadoUpper}
                            </span>
                          </td>
                          <td style={{ fontSize: '12px', minWidth: '190px' }}>
                            <div>
                              <strong>{isAnulacionRow ? 'NCs Emitidas' : 'Emitidas'}:</strong> {l.emitidas_count ?? 0}{' '}
                              · <strong>Fallidas:</strong> {l.fallidas_count ?? 0}
                              {Number(l.canceladas_pendientes_count || 0) > 0 && (
                                <> · <strong>Pendientes:</strong> {l.canceladas_pendientes_count}</>
                              )}
                            </div>
                            {l.motivo && (
                              <div style={{ color: 'var(--text-muted)', marginTop: '2px' }}>
                                Motivo: {l.motivo}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                              {hasErrors && (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => handleOpenErrorsModal(l)}
                                  style={{ padding: '5px 10px', fontSize: '12px' }}
                                >
                                  Ver errores
                                </button>
                              )}
                              {canAnularRow && (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  disabled={isArcaOffline || previewLoading}
                                  title={
                                    isArcaOffline
                                      ? 'Anulación deshabilitada: ARCA se encuentra caído o sin conexión'
                                      : 'Emitir Notas de Crédito masivas para este lote'
                                  }
                                  onClick={() =>
                                    handleOpenAnulacionPreview({
                                      type: 'lote',
                                      id: l.id,
                                      label: `Lote de Facturación #${l.id}`,
                                    })
                                  }
                                  style={{
                                    padding: '5px 10px',
                                    fontSize: '12px',
                                    borderColor: 'rgba(239, 68, 68, 0.45)',
                                    color: '#fca5a5',
                                  }}
                                >
                                  Anular con NC
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación de Anulación Masiva */}
      {previewTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="anulacion-preview-modal-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '640px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '24px',
              borderRadius: 'var(--radius-lg)',
              backgroundColor: 'rgba(15, 23, 42, 0.98)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3
                id="anulacion-preview-modal-title"
                style={{ margin: 0, fontSize: '19px', display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <RotateCcw size={20} color="#f87171" />
                Confirmar Anulación Masiva con Notas de Crédito
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal de confirmación"
                onClick={handleCloseAnulacionPreview}
                disabled={submittingAnulacion}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <p style={{ margin: '0 0 16px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              Origen seleccionado: <strong>{previewTarget.label}</strong>
            </p>

            {previewLoading ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                Calculando comprobantes pendientes de anular...
              </div>
            ) : previewError ? (
              <div>
                <div role="alert" className="alert alert-error" style={{ marginBottom: '16px' }}>
                  {previewError}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-secondary" onClick={handleCloseAnulacionPreview}>
                    Cerrar
                  </button>
                </div>
              </div>
            ) : previewData ? (
              <form onSubmit={handleConfirmAnulacionMasiva} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Entorno ARCA Activo:</span>
                  <span
                    data-testid="preview-env-badge"
                    style={{
                      padding: '4px 10px',
                      borderRadius: '999px',
                      fontSize: '12px',
                      fontWeight: 700,
                      backgroundColor:
                        previewData.environment === 'produccion'
                          ? 'rgba(239, 68, 68, 0.16)'
                          : previewData.environment === 'homologacion'
                            ? 'rgba(59, 130, 246, 0.16)'
                            : 'rgba(245, 158, 11, 0.16)',
                      color:
                        previewData.environment === 'produccion'
                          ? '#fca5a5'
                          : previewData.environment === 'homologacion'
                            ? '#93c5fd'
                            : '#fcd34d',
                    }}
                  >
                    {ENV_BADGE_LABELS[String(previewData.environment || 'mock').toLowerCase()] ||
                      String(previewData.environment || 'mock').toUpperCase()}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px' }}>
                  <div style={{ padding: '12px', borderRadius: 'var(--radius-md)', background: 'rgba(59, 130, 246, 0.1)', border: '1px solid rgba(59, 130, 246, 0.3)' }}>
                    <div style={{ fontSize: '12px', color: '#93c5fd' }}>Facturas a Anular</div>
                    <div data-testid="preview-cantidad-facturas" style={{ fontSize: '20px', fontWeight: 700 }}>
                      {previewData.cantidad_facturas}
                    </div>
                  </div>
                  <div style={{ padding: '12px', borderRadius: 'var(--radius-md)', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
                    <div style={{ fontSize: '12px', color: '#fca5a5' }}>Importe Total NC</div>
                    <div data-testid="preview-importe-total" style={{ fontSize: '20px', fontWeight: 700 }}>
                      {formatCurrency(previewData.importe_total)}
                    </div>
                  </div>
                  <div style={{ padding: '12px', borderRadius: 'var(--radius-md)', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                    <div style={{ fontSize: '12px', color: '#6ee7b7' }}>Cobranzas a Reabrir</div>
                    <div data-testid="preview-cobranzas-reabrir" style={{ fontSize: '20px', fontWeight: 700 }}>
                      {previewData.cobranzas_a_reabrir ?? 0}
                    </div>
                  </div>
                </div>

                {(Number(previewData.omitted_sin_factura || 0) > 0 ||
                  Number(previewData.omitted_ya_anuladas || 0) > 0) && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      background: 'rgba(148, 163, 184, 0.1)',
                      border: '1px solid rgba(148, 163, 184, 0.3)',
                      fontSize: '12px',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    Omitidas automáticamente:{' '}
                    <strong>{previewData.omitted_sin_factura ?? 0}</strong> sin factura emitida ·{' '}
                    <strong>{previewData.omitted_ya_anuladas ?? 0}</strong> ya anuladas al 100%.
                  </div>
                )}

                {Array.isArray(previewData.desglose_por_tipo) &&
                  previewData.desglose_por_tipo.length > 0 && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--border-color)',
                        fontSize: '12px',
                      }}
                    >
                      <strong style={{ display: 'block', marginBottom: '6px' }}>
                        Desglose por Punto de Venta y Tipo NC:
                      </strong>
                      <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {previewData.desglose_por_tipo.map((d, idx) => (
                          <li key={`${d.punto_venta}-${d.tipo_nc}-${idx}`}>
                            PV {String(d.punto_venta).padStart(4, '0')} · {d.nombre_nc}:{' '}
                            <strong>{d.cantidad}</strong> comprobante(s) ({formatCurrency(d.importe_total)})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                {previewData.entorno_valido === false && (
                  <div role="alert" className="alert alert-error">
                    {previewData.entorno_error ||
                      'Existen comprobantes que no pertenecen al entorno ARCA activo.'}
                  </div>
                )}

                {previewData.cantidad_facturas === 0 && (
                  <div role="alert" className="alert alert-error">
                    No existen facturas vigentes con saldo pendiente para anular en el origen seleccionado.
                  </div>
                )}

                <div>
                  <label
                    htmlFor="anulacion-fecha-emision"
                    style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}
                  >
                    Fecha de Emisión de las Notas de Crédito *
                  </label>
                  <input
                    id="anulacion-fecha-emision"
                    aria-label="Fecha de Emisión NC"
                    type="date"
                    className="form-control"
                    value={anulacionFechaEmision}
                    min={previewData.fecha_minima_valida || undefined}
                    max={previewData.fecha_maxima_valida || undefined}
                    onChange={(e) => handleAnulacionFechaChange(e.target.value)}
                    required
                  />
                  {(previewData.fecha_minima_valida || previewData.fecha_maxima_valida) && (
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                      Rango permitido ARCA: {previewData.fecha_minima_valida || '-'} a{' '}
                      {previewData.fecha_maxima_valida || '-'}
                    </div>
                  )}
                  {anulacionFechaError && (
                    <div
                      role="alert"
                      style={{
                        marginTop: '6px',
                        fontSize: '12px',
                        color: '#f87171',
                        fontWeight: 500,
                      }}
                    >
                      {anulacionFechaError}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#fde68a',
                    fontSize: '13px',
                    lineHeight: 1.5,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                  }}
                >
                  <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Aviso: Al emitirse la Nota de Crédito por el 100% de cada factura, las cobranzas asociadas se reabrirán automáticamente (facturada = False) sin eliminar filas de facturas.
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="anulacion-motivo"
                    style={{ display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}
                  >
                    Motivo de anulación (opcional)
                  </label>
                  <textarea
                    id="anulacion-motivo"
                    aria-label="Motivo de anulación"
                    className="form-control"
                    rows={2}
                    maxLength={500}
                    placeholder="Ej: Corrección de punto de venta o imputación..."
                    value={anulacionMotivo}
                    onChange={(e) => setAnulacionMotivo(e.target.value)}
                  />
                </div>

                {submitAnulacionError && (
                  <div role="alert" className="alert alert-error">
                    {submitAnulacionError}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleCloseAnulacionPreview}
                    disabled={submittingAnulacion}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={
                      submittingAnulacion ||
                      previewData.cantidad_facturas <= 0 ||
                      previewData.entorno_valido === false ||
                      Boolean(anulacionFechaError) ||
                      isArcaOffline
                    }
                    style={{ width: 'auto', padding: '0 20px', backgroundColor: '#dc2626' }}
                  >
                    {submittingAnulacion
                      ? 'Iniciando Anulación...'
                      : 'Confirmar y Emitir Notas de Crédito'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal de Detalle de Errores de Lote */}
      {errorsModalLote && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lote-errors-modal-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '680px',
              maxHeight: '88vh',
              overflowY: 'auto',
              padding: '24px',
              borderRadius: 'var(--radius-lg)',
              backgroundColor: 'rgba(15, 23, 42, 0.98)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 id="lote-errors-modal-title" style={{ margin: 0, fontSize: '19px' }}>
                Errores del Lote #{errorsModalLote.id}
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal de errores"
                onClick={() => setErrorsModalLote(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            {loadingErrorsLote ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                Cargando detalle de errores...
              </div>
            ) : errorsModalFetchError ? (
              <div role="alert" className="alert alert-error" style={{ marginBottom: '16px' }}>
                {errorsModalFetchError}
              </div>
            ) : (
              <div>
                {errorsModalLote.motivo_aborto && (
                  <div
                    role="alert"
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'rgba(239, 68, 68, 0.14)',
                      border: '1px solid rgba(239, 68, 68, 0.45)',
                      color: '#fecaca',
                      fontSize: '13px',
                      marginBottom: '14px',
                    }}
                  >
                    <strong style={{ color: '#f87171' }}>Motivo de detención:</strong>{' '}
                    {errorsModalLote.motivo_aborto}
                  </div>
                )}

                {Array.isArray(errorsModalLote.errores) && errorsModalLote.errores.length > 0 ? (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: '10px',
                      }}
                    >
                      <strong style={{ fontSize: '13px' }}>
                        Detalle de errores ({errorsModalLote.errores.length})
                      </strong>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => handleExportLoteErrorsExcel(errorsModalLote)}
                          style={{ fontSize: '12px', padding: '6px 10px' }}
                        >
                          <FileSpreadsheet size={14} />
                          Exportar Errores (Excel)
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => handleExportLoteErrorsCsv(errorsModalLote)}
                          style={{ fontSize: '12px', padding: '6px 10px' }}
                        >
                          <Download size={14} />
                          Exportar Errores (CSV)
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        maxHeight: '260px',
                        overflowY: 'auto',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--border-color)',
                        background: 'rgba(0, 0, 0, 0.35)',
                        padding: '10px 12px',
                      }}
                    >
                      <ul
                        style={{
                          margin: 0,
                          paddingLeft: '18px',
                          fontSize: '13px',
                          color: '#fecaca',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        {errorsModalLote.errores.map((err, idx) => {
                          const isNcErr =
                            errorsModalLote.tipo_lote === 'ANULACION_NC' ||
                            Boolean(err.comprobante_original);
                          return (
                            <li key={`${err.cobranza_id ?? 'nc'}-${err.comprobante_original ?? idx}-${idx}`}>
                              {isNcErr ? (
                                <>
                                  <strong>
                                    Comprobante {err.comprobante_original || '-'} (Cobranza #{err.cobranza_id ?? '-'}):
                                  </strong>{' '}
                                  {err.error}
                                </>
                              ) : (
                                <>
                                  <strong>Cobranza #{err.cobranza_id}:</strong> {err.error}
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <p style={{ margin: '8px 0 0', fontSize: '13px', color: 'var(--text-muted)' }}>
                    No se registraron errores individuales por comprobante en este lote.
                  </p>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '18px' }}>
              <button
                type="button"
                className="btn-primary"
                style={{ width: 'auto', minWidth: '120px' }}
                onClick={() => setErrorsModalLote(null)}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default FacturacionPage;
