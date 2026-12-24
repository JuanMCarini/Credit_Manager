import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { DollarSign, Plus, Landmark, Settings, Upload } from 'lucide-react';
import axiosClient from '../../api/axiosClient';
import CuentaModal from './CuentaModal';
import MovimientoModal from './MovimientoModal';
import MovimientoPagoModal from './MovimientoPagoModal';
import ModalAsignarCheque from './ModalAsignarCheque';
import ExcelDateFilter from '../ExcelDateFilter';
import ExcelListFilter from '../ExcelListFilter';
import ExcelTextFilter from '../ExcelTextFilter';
import ExcelNumberRangeFilter from '../ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../TableFilterControls';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import useAppStore from '../../store/useAppStore';
import { useAuthStore } from '../../store/useAuthStore';
import { ROLES_FINANZAS_WRITE, hasWriteRole } from '../../utils/roles';

const isRangeActive = (range) =>
  range &&
  ((range.min !== undefined && range.min !== null && String(range.min).trim() !== '') ||
    (range.max !== undefined && range.max !== null && String(range.max).trim() !== ''));

const BancosTab = () => {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const canWriteFinanzas = hasWriteRole(user, ROLES_FINANZAS_WRITE);
  const limit = 1000;

  const [cuentas, setCuentas] = useState([]);
  const [selectedCuentaId, setSelectedCuentaId] = useState('');
  const [kpis, setKpis] = useState({ saldo: 0, saldo_fci: 0, saldo_plazo_fijo: 0 });

  // Modals state
  const [isCuentaModalOpen, setIsCuentaModalOpen] = useState(false);
  const [editingCuenta, setEditingCuenta] = useState(null);

  const [isMovimientoModalOpen, setIsMovimientoModalOpen] = useState(false);
  const [editingMovimiento, setEditingMovimiento] = useState(null);
  const [isPagoModalOpen, setIsPagoModalOpen] = useState(false);
  const [selectedPagoMovimiento, setSelectedPagoMovimiento] = useState(null);

  // Filters & Sorting for Movimientos
  const [filtroDesde, setFiltroDesde] = useState('');
  const [filtroHasta, setFiltroHasta] = useState('');
  const [columnFilters, setColumnFilters] = useState({});
  const [sortConfig, setSortConfig] = useState({ key: null, direction: null });

  // Bulk Edit State
  const [selectedMovimientoIds, setSelectedMovimientoIds] = useState([]);
  const [conceptosOptions, setConceptosOptions] = useState([]);
  const [bulkConceptoId, setBulkConceptoId] = useState('');
  const [bulkGuardarRelacion, setBulkGuardarRelacion] = useState(false);
  const [bulkUpdating, setBulkUpdating] = useState(false);

  const setColumnFilter = useCallback((key, value) => {
    setColumnFilters((prev) => {
      const isArrayCol = key === 'fecha' || key === 'concepto' || key === 'clasificacion';
      const isRangeCol = key === 'ingreso' || key === 'egreso';
      const isEmpty = isArrayCol
        ? !Array.isArray(value) || value.length === 0
        : isRangeCol
        ? !isRangeActive(value)
        : !value || String(value).trim() === '';

      if (isEmpty) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: value };
    });
  }, []);

  const clearAllFilters = useCallback(() => {
    setFiltroDesde('');
    setFiltroHasta('');
    setColumnFilters({});
  }, []);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filtroDesde) count++;
    if (filtroHasta) count++;
    count += Object.keys(columnFilters).length;
    return count;
  }, [filtroDesde, filtroHasta, columnFilters]);

  const toggleSort = useCallback((key) => {
    setSortConfig((prev) => {
      if (prev.key !== key) return { key, direction: 'asc' };
      if (prev.direction === 'asc') return { key, direction: 'desc' };
      return { key: null, direction: null };
    });
  }, []);

  useEffect(() => {
    setSelectedMovimientoIds([]);
  }, [selectedCuentaId]);

  useEffect(() => {
    if (selectedMovimientoIds.length === 0) {
      setBulkGuardarRelacion(false);
    }
  }, [selectedMovimientoIds.length]);

  const fetchCuentas = useCallback(async () => {
    try {
      const res = await axiosClient.get('/api/finanzas/cuentas');
      setCuentas(res.data);
      if (res.data.length > 0 && !selectedCuentaId) {
        setSelectedCuentaId(res.data[0].id);
      }
    } catch (err) {
      console.error(err);
    }
  }, [selectedCuentaId]);

  const fetchKpis = useCallback(async () => {
    if (!selectedCuentaId) return;
    try {
      const kpiRes = await axiosClient.get(`/api/finanzas/cuentas/${selectedCuentaId}/kpis`, { params: { fecha_desde: filtroDesde || undefined, fecha_hasta: filtroHasta || undefined } });
      setKpis(kpiRes.data);
    } catch (err) {
      console.error(err);
    }
  }, [selectedCuentaId, filtroDesde, filtroHasta]);

  const fetchMovimientos = async ({ pageParam = 0, queryKey }) => {
    const [_key, cuentaId, desde, hasta, filters, sort] = queryKey;
    if (!cuentaId) return { items: [], total: 0 };

    const p = {
      skip: pageParam * limit,
      limit: limit,
      cuenta_id: cuentaId,
      fecha_desde: desde || undefined,
      fecha_hasta: hasta || undefined,
      ...(Array.isArray(filters.fecha) && filters.fecha.length > 0 && { fechas: filters.fecha.join(',') }),
      ...(Array.isArray(filters.concepto) && filters.concepto.length > 0 && { concepto_nombre: filters.concepto.join(',') }),
      ...(Array.isArray(filters.clasificacion) && filters.clasificacion.length > 0 && { clasificacion_nombre: filters.clasificacion.join(',') }),
      ...(filters.nro_comprobante && { nro_comprobante: filters.nro_comprobante }),
      ...(filters.descripcion && { descripcion: filters.descripcion }),
      ...(filters.info_adicional && { info_adicional: filters.info_adicional }),
      ...(filters.ingreso?.min !== undefined && { ingreso_min: filters.ingreso.min }),
      ...(filters.ingreso?.max !== undefined && { ingreso_max: filters.ingreso.max }),
      ...(filters.egreso?.min !== undefined && { egreso_min: filters.egreso.min }),
      ...(filters.egreso?.max !== undefined && { egreso_max: filters.egreso.max }),
      ...(sort?.key && sort?.direction && { sort_by: sort.key, sort_dir: sort.direction }),
    };

    const res = await axiosClient.get('/api/finanzas/movimientos', { params: p });
    return res.data;
  };

  const {
    data,
    isLoading: isMovsLoading,
    isFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage
  } = useInfiniteQuery({
    queryKey: ['movimientos', selectedCuentaId, filtroDesde, filtroHasta, columnFilters, sortConfig],
    queryFn: fetchMovimientos,
    enabled: !!selectedCuentaId,
    getNextPageParam: (lastPage, pages) => {
      const loadedItems = pages.length * limit;
      if (loadedItems < (lastPage?.total || 0)) {
        return pages.length;
      }
      return undefined;
    }
  });

  const movimientos = useMemo(() => data?.pages.flatMap(page => page.items) || [], [data]);
  const totalItems = data?.pages[0]?.total || 0;
  const availableDates = data?.pages[0]?.available_dates || [];
  const availableConceptos = data?.pages[0]?.available_conceptos || [];
  const availableClasificaciones = data?.pages[0]?.available_clasificaciones || [];
  const hasEmptyNroComprobante = Boolean(data?.pages[0]?.has_empty_nro_comprobante);
  const hasEmptyDescripcion = Boolean(data?.pages[0]?.has_empty_descripcion);
  const hasEmptyInfoAdicional = Boolean(data?.pages[0]?.has_empty_info_adicional);

  useEffect(() => {
    fetchCuentas();
  }, [fetchCuentas]);

  const fetchConceptos = useCallback(async () => {
    try {
      const res = await axiosClient.get('/api/finanzas/conceptos');
      setConceptosOptions(res.data);
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    fetchConceptos();
  }, [fetchConceptos]);

  useEffect(() => {
    fetchKpis();
  }, [fetchKpis]);

  const handleEditCuenta = () => {
    const cuenta = cuentas.find(c => c.id == selectedCuentaId);
    if (cuenta) {
      setEditingCuenta(cuenta);
      setIsCuentaModalOpen(true);
    }
  };

  const handleEditMovimiento = (mov) => {
    setEditingMovimiento(mov);
    setIsMovimientoModalOpen(true);
  };

  const handleOpenPagoModal = (mov) => {
    setSelectedPagoMovimiento(mov);
    setIsPagoModalOpen(true);
  };

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedMovimientoIds(movimientos.map(m => m.id));
    } else {
      setSelectedMovimientoIds([]);
    }
  };

  const handleSelectMovimiento = (id) => {
    setSelectedMovimientoIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleBulkUpdate = async () => {
    if (!bulkConceptoId || selectedMovimientoIds.length === 0) return;
    setBulkUpdating(true);
    try {
      await axiosClient.put('/api/finanzas/movimientos/bulk-concepto', {
        movimiento_ids: selectedMovimientoIds,
        concepto_id: parseInt(bulkConceptoId),
        guardar_relacion: bulkGuardarRelacion
      });
      setSelectedMovimientoIds([]);
      setBulkConceptoId('');
      setBulkGuardarRelacion(false);
      fetchKpis();
      queryClient.invalidateQueries({ queryKey: ['movimientos'] });
      if (useAppStore.getState().fetchAuxiliares) {
        useAppStore.getState().fetchAuxiliares();
      }
    } catch (err) {
      console.error(err);
      alert('Error al actualizar los movimientos.');
    } finally {
      setBulkUpdating(false);
    }
  };

  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file || !selectedCuentaId) return;

    const formData = new FormData();
    formData.append('file', file);

    setIsUploading(true);
    try {
      const res = await axiosClient.post(`/api/finanzas/cuentas/${selectedCuentaId}/importar-extracto`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      });
      alert(res.data.message + ". Filas procesadas: " + res.data.filas_procesadas);
      fetchKpis();
      queryClient.invalidateQueries({ queryKey: ['movimientos'] });
    } catch (err) {
      console.error(err);
      alert('Error al subir el archivo: ' + (err.response?.data?.detail || err.message));
    } finally {
      setIsUploading(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // ----- MODAL ASIGNAR CHEQUE -----
  const [isChequeModalOpen, setIsChequeModalOpen] = useState(false);
  const [selectedMovimientoForCheque, setSelectedMovimientoForCheque] = useState(null);

  const handleOpenChequeModal = (mov) => {
    setSelectedMovimientoForCheque(mov);
    setIsChequeModalOpen(true);
  };
  // ---------------------------------

  const handleDeleteMovimiento = async (id) => {
    if (!window.confirm("¿Está seguro de que desea eliminar este movimiento?")) return;
    try {
      await axiosClient.delete(`/api/finanzas/movimientos/${id}`);
      fetchKpis();
      queryClient.invalidateQueries({ queryKey: ['movimientos'] });
    } catch (err) {
      console.error(err);
      alert('Error al eliminar el movimiento');
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency: 'ARS',
      minimumFractionDigits: 2
    }).format(value || 0);
  };

  const subtotals = useMemo(() => {
    let ingresos = 0;
    let egresos = 0;
    movimientos.forEach(mov => {
      const cat = mov.concepto?.tipo_movimiento;
      const isIngreso = cat === 'Ingreso' || cat === 'Rescate FCI' || cat === 'Egresos de plazo fijo';
      if (isIngreso) {
        ingresos += Number(mov.monto) || 0;
      } else {
        egresos += Number(mov.monto) || 0;
      }
    });
    return { ingresos, egresos };
  }, [movimientos]);

  const selectedCuenta = useMemo(() => {
    return cuentas.find(c => c.id == selectedCuentaId);
  }, [cuentas, selectedCuentaId]);

  const isSantander = selectedCuenta && selectedCuenta.banco?.nombre_banco?.toLowerCase().includes('santander');

  return (
    <div style={{ animation: 'fadeIn 0.3s ease-in-out' }}>

      {/* Controls Header */}
      <div className="card" style={{ marginBottom: '24px', display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: '1', minWidth: '250px' }}>
          <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Landmark size={16} /> Cuenta Bancaria
          </label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <select
              className="form-control"
              value={selectedCuentaId}
              onChange={(e) => setSelectedCuentaId(e.target.value)}
              style={{ flex: 1 }}
            >
              <option value="">Seleccione una cuenta...</option>
              {cuentas.map(c => (
                <option key={c.id} value={c.id}>{c.banco?.nombre_banco} - {c.nombre} ({c.tipo_cuenta})</option>
              ))}
            </select>
            {canWriteFinanzas && (
              <>
                <button className="btn btn-outline" onClick={() => { setEditingCuenta(null); setIsCuentaModalOpen(true); }} title="Nueva Cuenta">
                  <Plus size={18} />
                </button>
                <button className="btn btn-outline" onClick={handleEditCuenta} disabled={!selectedCuentaId} title="Editar Cuenta">
                  <Settings size={18} />
                </button>
              </>
            )}
          </div>
        </div>

      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px', marginBottom: '32px' }}>

        <div className="stat-card" style={{ background: 'var(--surface-color)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '20px' }}>
          <div className="stat-icon" style={{ background: 'rgba(59, 130, 246, 0.1)', color: 'var(--accent-primary)', padding: '16px', borderRadius: '50%' }}>
            <DollarSign size={32} />
          </div>
          <div className="stat-content">
            <p className="stat-label" style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: '500' }}>Saldo Disponible (Cuenta)</p>
            <h3 className="stat-value" style={{ fontSize: '28px', fontWeight: 'bold', margin: 0, color: kpis.saldo < 0 ? 'var(--error)' : 'inherit' }}>
              {formatCurrency(kpis.saldo)}
            </h3>
          </div>
        </div>

        <div className="stat-card" style={{ background: 'var(--surface-color)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '20px' }}>
          <div className="stat-icon" style={{ background: 'rgba(16, 185, 129, 0.1)', color: 'var(--accent-secondary)', padding: '16px', borderRadius: '50%' }}>
            <Landmark size={32} />
          </div>
          <div className="stat-content">
            <p className="stat-label" style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: '500' }}>Inversiones (FCI)</p>
            <h3 className="stat-value" style={{ fontSize: '28px', fontWeight: 'bold', margin: 0 }}>
              {formatCurrency(kpis.saldo_fci)}
            </h3>
          </div>
        </div>

        <div className="stat-card" style={{ background: 'var(--surface-color)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '20px' }}>
          <div className="stat-icon" style={{ background: 'rgba(245, 158, 11, 0.1)', color: 'var(--warning)', padding: '16px', borderRadius: '50%' }}>
            <DollarSign size={32} />
          </div>
          <div className="stat-content">
            <p className="stat-label" style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: '500' }}>Inversiones (Plazo Fijo)</p>
            <h3 className="stat-value" style={{ fontSize: '28px', fontWeight: 'bold', margin: 0 }}>
              {formatCurrency(kpis.saldo_plazo_fijo)}
            </h3>
          </div>
        </div>

      </div>

      {/* Movements Table */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 'bold' }}>Movimientos</h3>
            {isFetching && !isMovsLoading && (
              <span style={{ fontSize: '12px', color: 'var(--accent-primary)' }}>Actualizando...</span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="date"
              className="form-control"
              placeholder="Desde"
              value={filtroDesde}
              onChange={(e) => setFiltroDesde(e.target.value)}
            />
            <span>-</span>
            <input
              type="date"
              className="form-control"
              placeholder="Hasta"
              value={filtroHasta}
              onChange={(e) => setFiltroHasta(e.target.value)}
            />
            <ClearFiltersButton
              activeCount={activeFilterCount}
              onClear={clearAllFilters}
            />
            {canWriteFinanzas && (
              <>
                <input
                  type="file"
                  ref={fileInputRef}
                  style={{ display: 'none' }}
                  accept=".xls,.xlsx"
                  onChange={handleFileUpload}
                />
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                  <button
                    className="btn btn-secondary"
                    onClick={() => fileInputRef.current && fileInputRef.current.click()}
                    disabled={!selectedCuentaId || isUploading}
                    style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                  >
                    <Upload size={18} /> {isUploading ? 'Importando...' : 'Importar'}
                  </button>
                  {isSantander && (
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', maxWidth: '200px', textAlign: 'right' }}>
                      Usar reporte: <strong>"Online Banking Empresas Formato Excel"</strong>
                    </span>
                  )}
                </div>
                <button className="btn btn-primary" onClick={() => { setEditingMovimiento(null); setIsMovimientoModalOpen(true); }} disabled={!selectedCuentaId} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Plus size={18} /> Nuevo Movimiento
                </button>
              </>
            )}
          </div>
        </div>

        {selectedMovimientoIds.length > 0 && (
          <div style={{ background: 'var(--surface-color)', border: '1px solid var(--border-color)', padding: '12px 16px', borderRadius: 'var(--radius-md)', display: 'flex', gap: '16px', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: '500', color: 'var(--text-primary)' }}>{selectedMovimientoIds.length} movimientos seleccionados</span>
            <select
              className="form-control"
              value={bulkConceptoId}
              onChange={e => setBulkConceptoId(e.target.value)}
              style={{ flex: 1, minWidth: '200px', maxWidth: '400px' }}
            >
              <option value="">Seleccione concepto a asignar...</option>
              {conceptosOptions.map(c => (
                <option key={c.id} value={c.id}>{c.name} ({c.tipo_movimiento})</option>
              ))}
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={bulkGuardarRelacion}
                onChange={(e) => setBulkGuardarRelacion(e.target.checked)}
              />
              Guardar relación para futuras importaciones
            </label>
            <button
              className="btn btn-primary"
              style={{ padding: '6px 12px', fontSize: '13px', width: 'auto' }}
              onClick={handleBulkUpdate}
              disabled={!bulkConceptoId || bulkUpdating}
            >
              {bulkUpdating ? 'Actualizando...' : 'Aplicar Concepto'}
            </button>
            <button
              className="btn btn-outline"
              style={{ padding: '6px 12px', fontSize: '13px', width: 'auto' }}
              onClick={() => {
                setSelectedMovimientoIds([]);
                setBulkGuardarRelacion(false);
              }}
            >
              Cancelar
            </button>
          </div>
        )}

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                {canWriteFinanzas && (
                  <th style={{ width: '40px', textAlign: 'center', verticalAlign: 'top' }}>
                    <div>
                      <input
                        type="checkbox"
                        checked={movimientos.length > 0 && selectedMovimientoIds.length === movimientos.length}
                        onChange={handleSelectAll}
                      />
                    </div>
                  </th>
                )}
                <th onClick={() => toggleSort('fecha')} style={{ width: '130px', verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Fecha <SortIcon columnKey="fecha" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelDateFilter
                      availableDates={availableDates}
                      selectedDates={columnFilters['fecha'] || []}
                      onChange={(opts) => setColumnFilter('fecha', opts)}
                      title="Filtrar Fecha..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('concepto')} style={{ verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Concepto <SortIcon columnKey="concepto" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableConceptos}
                      selectedOptions={columnFilters['concepto'] || []}
                      onChange={(opts) => setColumnFilter('concepto', opts)}
                      title="Buscar Concepto..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('clasificacion')} style={{ verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Clasificación <SortIcon columnKey="clasificacion" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableClasificaciones}
                      selectedOptions={columnFilters['clasificacion'] || []}
                      onChange={(opts) => setColumnFilter('clasificacion', opts)}
                      title="Buscar Clasificación..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('nro_comprobante')} style={{ verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Nro. Comp <SortIcon columnKey="nro_comprobante" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={columnFilters['nro_comprobante'] || ''}
                      onChange={(val) => setColumnFilter('nro_comprobante', val)}
                      placeholder="Nro. Comp..."
                      title="Filtrar Nro. Comp..."
                      hasEmpty={hasEmptyNroComprobante}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('descripcion')} style={{ verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Descripción <SortIcon columnKey="descripcion" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={columnFilters['descripcion'] || ''}
                      onChange={(val) => setColumnFilter('descripcion', val)}
                      placeholder="Descripción..."
                      title="Filtrar Descripción..."
                      hasEmpty={hasEmptyDescripcion}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('info_adicional')} style={{ verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Info Adicional <SortIcon columnKey="info_adicional" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={columnFilters['info_adicional'] || ''}
                      onChange={(val) => setColumnFilter('info_adicional', val)}
                      placeholder="Info Adicional..."
                      title="Filtrar Info Adicional..."
                      hasEmpty={hasEmptyInfoAdicional}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('ingreso')} style={{ textAlign: 'right', verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Ingreso <SortIcon columnKey="ingreso" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={columnFilters['ingreso'] || {}}
                      onChange={(range) => setColumnFilter('ingreso', range)}
                      title="Filtrar Ingreso..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('egreso')} style={{ textAlign: 'right', verticalAlign: 'top', cursor: 'pointer' }}>
                  <div>Egreso <SortIcon columnKey="egreso" sortConfig={sortConfig} /></div>
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={columnFilters['egreso'] || {}}
                      onChange={(range) => setColumnFilter('egreso', range)}
                      title="Filtrar Egreso..."
                    />
                  </div>
                </th>
                {canWriteFinanzas && (
                  <th style={{ width: '100px', textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
                )}
              </tr>
            </thead>
            <tbody>
              {isMovsLoading ? (
                <tr>
                  <td colSpan={canWriteFinanzas ? '10' : '8'} style={{ textAlign: 'center', padding: '30px' }}><span className="spinner"></span></td>
                </tr>
              ) : movimientos.length === 0 ? (
                <tr>
                  <td colSpan={canWriteFinanzas ? '10' : '8'} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>No hay movimientos en esta cuenta para los filtros seleccionados.</td>
                </tr>
              ) : (
                movimientos.map((mov) => {
                  const cat = mov.concepto?.tipo_movimiento;
                  const isIngreso = cat === 'Ingreso' || cat === 'Rescate FCI' || cat === 'Egresos de plazo fijo';
                  const isUnclassified = !mov.concepto
                    || ['INGRESO_NO_CLASIFICADO', 'EGRESO_NO_CLASIFICADO'].includes(mov.concepto.rol_sistema)
                    || (mov.concepto.name || '').toUpperCase().includes('NO CLASIFICADO');

                  let rowStyle = {};
                  if (selectedMovimientoIds.includes(mov.id)) {
                    rowStyle = { backgroundColor: 'rgba(59, 130, 246, 0.05)' };
                  } else if (isUnclassified) {
                    rowStyle = { backgroundColor: 'rgba(245, 158, 11, 0.05)' }; // Subtle warning background
                  }

                  return (
                    <tr key={mov.id} style={rowStyle}>
                      {canWriteFinanzas && (
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={selectedMovimientoIds.includes(mov.id)}
                            onChange={() => handleSelectMovimiento(mov.id)}
                          />
                        </td>
                      )}
                      <td>{mov.fecha}</td>
                      <td>
                        <div style={{ fontWeight: '500', color: isUnclassified ? 'var(--warning)' : 'inherit' }}>
                          {mov.concepto?.name || 'Sin Clasificar'}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{cat || '-'}</div>
                      </td>
                      <td>{mov.concepto?.clasificacion?.name || '-'}</td>
                      <td>{mov.nro_comprobante || '-'}</td>
                      <td>{mov.descripcion || '-'}</td>
                      <td>{mov.info_adicional || '-'}</td>
                      <td style={{ textAlign: 'right', color: isIngreso ? 'var(--accent-secondary)' : 'inherit', fontWeight: isIngreso ? 'bold' : 'normal' }}>
                        {isIngreso ? formatCurrency(mov.monto) : '-'}
                      </td>
                      <td style={{ textAlign: 'right', color: !isIngreso ? 'var(--error)' : 'inherit', fontWeight: !isIngreso ? 'bold' : 'normal' }}>
                        {!isIngreso ? formatCurrency(mov.monto) : '-'}
                      </td>
                      {canWriteFinanzas && (
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            {mov.saldo_disponible > 0 && (
                              <button className="btn-secondary" onClick={() => handleOpenPagoModal(mov)} title={`Imputar Pago (Disponible: ${formatCurrency(mov.saldo_disponible)})`} style={{ padding: '4px 8px', fontSize: '14px' }}>
                                💸
                              </button>
                            )}
                            {mov.cheque_id ? (
                              <span className="badge" style={{ backgroundColor: 'var(--accent-secondary)', fontSize: '10px' }} title={`Cheque ID: ${mov.cheque_id}`}>
                                🏦 Cheque {mov.cheque_id}
                              </span>
                            ) : (
                              <button className="btn-secondary" onClick={() => handleOpenChequeModal(mov)} title="Asignar Cheque" style={{ padding: '4px 8px', fontSize: '14px' }}>
                                🪪
                              </button>
                            )}
                            <button className="btn-secondary" onClick={() => handleEditMovimiento(mov)} title="Editar" style={{ padding: '4px 8px', fontSize: '14px' }}>
                              ✏️
                            </button>
                            <button className="btn-secondary" onClick={() => handleDeleteMovimiento(mov.id)} title="Eliminar" style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }}>
                              🗑️
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
              {hasNextPage && (
                <tr>
                  <td colSpan={canWriteFinanzas ? '10' : '8'} style={{ textAlign: 'center', padding: '15px' }}>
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
            {movimientos.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={canWriteFinanzas ? '7' : '6'} style={{ textAlign: 'right', padding: '16px', fontWeight: 'bold' }}>TOTALES (Mostrando {movimientos.length} de {totalItems}):</td>
                  <td style={{ textAlign: 'right', color: 'var(--accent-secondary)', padding: '16px', fontWeight: 'bold' }}>
                    {formatCurrency(subtotals.ingresos)}
                  </td>
                  <td style={{ textAlign: 'right', color: 'var(--error)', padding: '16px', fontWeight: 'bold' }}>
                    {formatCurrency(subtotals.egresos)}
                  </td>
                  {canWriteFinanzas && <td></td>}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      <CuentaModal
        isOpen={isCuentaModalOpen}
        onClose={() => setIsCuentaModalOpen(false)}
        onSaved={fetchCuentas}
        cuenta={editingCuenta}
      />

      <MovimientoModal
        isOpen={isMovimientoModalOpen}
        onClose={() => setIsMovimientoModalOpen(false)}
        onSaved={() => {
          fetchKpis();
          queryClient.invalidateQueries({ queryKey: ['movimientos'] });
          if (useAppStore.getState().fetchAuxiliares) {
            useAppStore.getState().fetchAuxiliares();
          }
        }}
        movimiento={editingMovimiento}
        cuentaIdDefault={selectedCuentaId}
      />

      <MovimientoPagoModal
        isOpen={isPagoModalOpen}
        onClose={() => setIsPagoModalOpen(false)}
        movimiento={selectedPagoMovimiento}
        onSave={() => {
          setIsPagoModalOpen(false);
          fetchKpis();
          queryClient.invalidateQueries({ queryKey: ['movimientos'] });
        }}
      />

      <ModalAsignarCheque
        isOpen={isChequeModalOpen}
        onClose={() => setIsChequeModalOpen(false)}
        movimiento={selectedMovimientoForCheque}
        onSave={() => {
          setIsChequeModalOpen(false);
          queryClient.invalidateQueries({ queryKey: ['movimientos'] });
        }}
      />

    </div>
  );
};

export default BancosTab;
