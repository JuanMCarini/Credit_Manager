import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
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
import { Calendar, Users, Layers, Filter } from 'lucide-react';
import { getLocalDateISO } from '../utils/dates';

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
  const [ultimoResultadoLote, setUltimoResultadoLote] = useState(null);
  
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
       const loadedItems = pages.length * limit;
       if (loadedItems < lastPage.total) {
           return pages.length;
       }
       return undefined;
    }
  });

  const pendientes = useMemo(() => data?.pages.flatMap(page => page.items) || [], [data]);
  const totalItems = data?.pages[0]?.total || 0;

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

  const handleProcesar = async () => {
    if (isArcaOffline) return;
    const envActual = (arcaStatus?.environment || 'mock').toLowerCase();
    const esReal = envActual === 'homologacion' || envActual === 'produccion';
    const tipoLabel =
      Number(tipoComprobante) === 11
        ? 'Factura C (Cod. 011)'
        : 'Factura B (Cod. 006)';
    const pvStr = String(puntoVenta || 1).padStart(4, '0');

    if (esReal) {
      const confirmReal = await Swal.fire({
        icon: 'warning',
        title:
          envActual === 'produccion'
            ? '⚠️ Confirmar Emisión Fiscal REAL en ARCA (PRODUCCIÓN)'
            : 'Confirmar Emisión en ARCA (HOMOLOGACIÓN)',
        html: `
          <div style="text-align:left;font-size:14px;line-height:1.6;">
            <p>Estás por emitir comprobantes electrónicos reales ante <strong>ARCA (${envActual.toUpperCase()})</strong>:</p>
            <ul style="margin:8px 0;padding-left:18px;">
              <li><strong>Cantidad de cobranzas:</strong> ${filteredPendientes.length}</li>
              <li><strong>Punto de Venta:</strong> ${pvStr}</li>
              <li><strong>Tipo de Comprobante:</strong> ${tipoLabel}</li>
              <li><strong>Fecha de Emisión:</strong> ${fechaFacturacion}</li>
              <li><strong>Importe Total:</strong> ${formatCurrency(totales.importe_total)}</li>
            </ul>
            <p style="color:#f59e0b;margin-top:8px;"><strong>¿Confirmás que deseás emitir estas facturas reales en ARCA?</strong></p>
          </div>
        `,
        showCancelButton: true,
        confirmButtonColor: envActual === 'produccion' ? '#dc2626' : '#2563eb',
        cancelButtonColor: '#64748b',
        confirmButtonText: 'Sí, emitir facturas reales en ARCA',
        cancelButtonText: 'Cancelar',
      });
      if (!confirmReal.isConfirmed) return;
    } else {
      if (
        !window.confirm(
          `¿Estás seguro que deseas simular (modo MOCK) la facturación de ${filteredPendientes.length} cobranzas con fecha ${fechaFacturacion}?`
        )
      ) {
        return;
      }
    }
    
    setProcesando(true);
    setUltimoResultadoLote(null);
    try {
      const payload = { 
        cobranza_ids: filteredPendientes.map(p => p.id),
        fecha_emision: fechaFacturacion,
        punto_venta: Number(puntoVenta || 1),
        tipo_comprobante: Number(tipoComprobante || 6),
        confirmar_real: esReal,
      };
      const res = await axiosClient.post('/api/v1/facturacion/procesar', payload);
      setUltimoResultadoLote(res.data);
      const errCount = Array.isArray(res.data?.errores) ? res.data.errores.length : 0;
      await Swal.fire({
        icon: errCount > 0 ? 'warning' : 'success',
        title: errCount > 0 ? 'Lote procesado con observaciones' : 'Facturación completada',
        text: res.data.message || 'Proceso finalizado.',
      });
      queryClient.invalidateQueries({ queryKey: ['pendientes'] });
      fetchUltimaFecha(); // Refresh ultima fecha
    } catch (error) {
      await Swal.fire({
        icon: 'error',
        title: 'Error procesando facturas',
        text: error.response?.data?.detail || error.message,
      });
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {ultimoResultadoLote?.errores?.length > 0 && (
          <div
            className="glass-panel"
            style={{
              padding: '14px 18px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              background: 'rgba(239, 68, 68, 0.1)',
              fontSize: '13px',
            }}
          >
            <strong>Errores detectados en el último lote ({ultimoResultadoLote.errores.length}):</strong>
            <ul style={{ margin: '6px 0 0 18px' }}>
              {ultimoResultadoLote.errores.slice(0, 10).map((err, idx) => (
                <li key={idx}>
                  Cobranza #{err.cobranza_id}: {err.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        
        {/* Panel Superior - Pendientes */}
        <div className="glass-panel" style={{ padding: '24px', borderRadius: 'var(--radius-lg)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ margin: 0 }}>Cobranzas Pendientes ({filteredPendientes.length})</h3>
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
                        disabled={isFetchingNextPage}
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
    </section>
  );
};

export default FacturacionPage;
