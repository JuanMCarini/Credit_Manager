import { useState, useMemo, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import axiosClient, { downloadFile } from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import ExportExcelButton from '../components/ExportExcelButton';
import ProcesoDetalleModal from '../components/ProcesoDetalleModal';

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const INITIAL_COBRANZAS_FILTER = {
  ID: '',
  ProcesoID: [],
  CUIL: '',
  CreditoID: [],
  CuotaNro: '',
  FechaVto: [],
  Tipo: [],
  Capital: {},
  Interes: {},
  IVA: {},
  Total: {},
  FechaPago: [],
};

const isRangeActive = (range) =>
  range &&
  ((range.min !== undefined && range.min !== null && String(range.min).trim() !== '') ||
    (range.max !== undefined && range.max !== null && String(range.max).trim() !== ''));

const buildCobranzasParams = (f, sort, { skip, limit: reqLimit }) => ({
  skip,
  limit: reqLimit,
  ...(f.ID && { id_cobranza: f.ID }),
  ...(Array.isArray(f.ProcesoID) && f.ProcesoID.length > 0 && { proceso_id: f.ProcesoID.join(',') }),
  ...(f.CUIL && { cuil: f.CUIL }),
  ...(Array.isArray(f.CreditoID) && f.CreditoID.length > 0 && { credito_id: f.CreditoID.join(',') }),
  ...(f.CuotaNro && { cuota_nro: f.CuotaNro }),
  ...(Array.isArray(f.Tipo) && f.Tipo.length > 0 && { tipo: f.Tipo.join(',') }),
  ...(f.Capital?.min !== undefined && { capital_min: f.Capital.min }),
  ...(f.Capital?.max !== undefined && { capital_max: f.Capital.max }),
  ...(f.Interes?.min !== undefined && { interes_min: f.Interes.min }),
  ...(f.Interes?.max !== undefined && { interes_max: f.Interes.max }),
  ...(f.IVA?.min !== undefined && { iva_min: f.IVA.min }),
  ...(f.IVA?.max !== undefined && { iva_max: f.IVA.max }),
  ...(f.Total?.min !== undefined && { total_min: f.Total.min }),
  ...(f.Total?.max !== undefined && { total_max: f.Total.max }),
  ...(Array.isArray(f.FechaVto) && f.FechaVto.length > 0 && { vto_dates: f.FechaVto.join(',') }),
  ...(Array.isArray(f.FechaPago) && f.FechaPago.length > 0 && { pago_dates: f.FechaPago.join(',') }),
  ...(sort?.key && sort?.direction && { sort_by: sort.key, sort_dir: sort.direction }),
});

const CollectionsListPage = () => {
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const initialProcesoId = queryParams.get('proceso_id') || '';
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const userRol = user?.rol?.nombre || user?.rol || '';
  const canWriteCobranzas = ['Administrador', 'Gerente', 'Operador de Cobranzas'].includes(userRol);

  // Tab State
  const [activeTab, setActiveTab] = useState('cobranzas');

  // --- COBRANZAS STATE ---
  const limit = 1000;

  const [filter, setFilter] = useState(() => ({
    ...INITIAL_COBRANZAS_FILTER,
    ProcesoID: initialProcesoId ? [String(initialProcesoId)] : [],
  }));
  const [cobranzasSort, setCobranzasSort] = useState({ key: null, direction: null });

  // --- PROCESOS STATE ---
  const [procesos, setProcesos] = useState([]);
  const [loadingProcesos, setLoadingProcesos] = useState(false);

  // Edit Modal State for Procesos
  const [isEditing, setIsEditing] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [editFormData, setEditFormData] = useState({ estado: '', descripcion: '' });
  const [feedback, setFeedback] = useState(null);
  const [detalleModal, setDetalleModal] = useState(null);
  const [procesoFeedback, setProcesoFeedback] = useState(null);

  const toggleCobranzasSort = (key) => {
    setCobranzasSort((prev) => {
      if (prev.key !== key) return { key, direction: 'asc' };
      if (prev.direction === 'asc') return { key, direction: 'desc' };
      return { key: null, direction: null };
    });
  };

  // --- COBRANZAS FETCH ---
  const fetchCobranzas = async ({ pageParam = 0, queryKey }) => {
    const [_key, filters, sort] = queryKey;
    const p = buildCobranzasParams(filters, sort, {
      skip: pageParam * limit,
      limit,
    });

    const res = await axiosClient.get('/api/v1/cobranzas', { params: p });
    return res.data;
  };

  const {
    data,
    isLoading,
    isError,
    error,
    isFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage
  } = useInfiniteQuery({
    queryKey: ['cobranzas', filter, cobranzasSort],
    queryFn: fetchCobranzas,
    getNextPageParam: (lastPage, pages) => {
      const loadedItems = pages.length * limit;
      if (loadedItems < lastPage.total) {
        return pages.length;
      }
      return undefined;
    }
  });

  const { data: procesosData } = useQuery({
    queryKey: ['procesos_list'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/procesos');
      return res.data;
    }
  });

  const cobranzas = useMemo(() => data?.pages.flatMap(page => page.items) || [], [data]);

  const totalItems = data?.pages[0]?.total || 0;
  const scopeTotalItems = data?.pages[0]?.scope_total ?? totalItems;
  const availableTipos = data?.pages[0]?.available_tipos || [];
  const availableVtoDates = data?.pages[0]?.available_vto_dates || [];
  const availablePagoDates = data?.pages[0]?.available_pago_dates || [];
  const availableCreditoIds = data?.pages[0]?.available_credito_ids || [];
  const availableProcesoIds = data?.pages[0]?.available_proceso_ids || [];

  const activeCobranzasFilterCount = useMemo(() => {
    let count = 0;
    if (filter.ID && String(filter.ID).trim() !== '') count++;
    if (Array.isArray(filter.ProcesoID) && filter.ProcesoID.length > 0) count++;
    if (filter.CUIL && String(filter.CUIL).trim() !== '') count++;
    if (Array.isArray(filter.CreditoID) && filter.CreditoID.length > 0) count++;
    if (filter.CuotaNro && String(filter.CuotaNro).trim() !== '') count++;
    if (Array.isArray(filter.FechaVto) && filter.FechaVto.length > 0) count++;
    if (Array.isArray(filter.Tipo) && filter.Tipo.length > 0) count++;
    if (isRangeActive(filter.Capital)) count++;
    if (isRangeActive(filter.Interes)) count++;
    if (isRangeActive(filter.IVA)) count++;
    if (isRangeActive(filter.Total)) count++;
    if (Array.isArray(filter.FechaPago) && filter.FechaPago.length > 0) count++;
    return count;
  }, [filter]);

  const handleFilterChange = (key, value) => {
    setFilter(prev => ({ ...prev, [key]: value }));
  };

  const clearCobranzasFilters = () => {
    setFilter({ ...INITIAL_COBRANZAS_FILTER });
  };

  const handleDeleteCobranza = async (id) => {
    if (window.confirm(`¿Estás seguro de que deseas eliminar la cobranza #${id}? Esta acción no se puede deshacer.`)) {
      try {
        await axiosClient.delete(`/api/v1/cobranzas/${id}`);
        queryClient.invalidateQueries({ queryKey: ['cobranzas'] });
        alert('Cobranza eliminada exitosamente.');
      } catch (err) {
        console.error('Error al eliminar cobranza:', err);
        alert(`Error al eliminar cobranza: ${err.response?.data?.detail || err.message}`);
      }
    }
  };

  const totals = useMemo(() => {
    if (data?.pages?.[0]?.global_totals) {
      return data.pages[0].global_totals;
    }
    return cobranzas.reduce((acc, curr) => ({
      capital: acc.capital + (curr.Capital || 0),
      interes: acc.interes + (curr['Interes'] || 0),
      iva: acc.iva + (curr.IVA || 0),
      total: acc.total + (curr.Total || 0)
    }), { capital: 0, interes: 0, iva: 0, total: 0 });
  }, [cobranzas, data]);

  // --- PROCESOS FETCH ---
  const fetchProcesos = async () => {
    setLoadingProcesos(true);
    try {
      const res = await axiosClient.get('/api/v1/procesos');
      setProcesos(res.data);
    } catch (err) {
      alert("Error cargando procesos: " + err.message);
    } finally {
      setLoadingProcesos(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'procesos' && procesos.length === 0) {
      fetchProcesos();
    }
  }, [activeTab]);

  const handleDeleteProceso = async (id) => {
    if (!window.confirm(`¿Está seguro que desea eliminar el proceso de ingesta #${id} junto con todas sus cobranzas asociadas?`)) return;
    try {
      await axiosClient.delete(`/api/v1/procesos/${id}`);
      alert('Proceso eliminado con éxito.');
      fetchProcesos();
      // Invalidate cobranzas query as they might have been deleted
      queryClient.invalidateQueries({ queryKey: ['cobranzas'] });
    } catch (err) {
      alert("Error eliminando proceso: " + (err.response?.data?.detail || err.message));
    }
  };

  const handleEditOpen = (record) => {
    setEditingRecord(record);
    setEditFormData({
      estado: record.Estado || '',
      descripcion: record['Descripción'] && record['Descripción'] !== '-' ? record['Descripción'] : ''
    });
    setFeedback(null);
    setIsEditing(true);
  };

  const handleEditClose = () => {
    setIsEditing(false);
    setEditingRecord(null);
    setEditFormData({ estado: '', descripcion: '' });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await axiosClient.put(`/api/v1/procesos/${editingRecord.ID}`, {
        descripcion: editFormData.descripcion || null
      });
      setFeedback({ type: 'success', message: 'Proceso actualizado exitosamente.' });
      await fetchProcesos();
      queryClient.invalidateQueries({ queryKey: ['procesos_list'] });
      setTimeout(() => handleEditClose(), 1500);
    } catch (err) {
      setFeedback({ type: 'error', message: err.response?.data?.detail || "Error al actualizar el proceso." });
    }
  };

  const handleExportProcesoSnapshot = async (procesoId) => {
    try {
      await downloadFile(
        `/api/v1/procesos/${procesoId}/export`,
        {},
        `proceso_${procesoId}_snapshot.xlsx`
      );
    } catch (err) {
      alert('Error al exportar snapshot del proceso: ' + (err.response?.data?.detail || err.message));
    }
  };

  const handleProcesoReverted = async (result) => {
    setProcesoFeedback({
      type: 'success',
      message: result?.message || 'Proceso revertido exitosamente.',
      warnings: Array.isArray(result?.warnings) ? result.warnings : [],
    });
    await fetchProcesos();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['cobranzas'] }),
      queryClient.invalidateQueries({ queryKey: ['procesos_list'] }),
      queryClient.invalidateQueries({ queryKey: ['creditos'] }),
      queryClient.invalidateQueries({ queryKey: ['clientes'] }),
    ]);
  };

  const ingestionProcesos = useMemo(
    () => procesos.filter(p => !(p.Tipo || '').startsWith('LIQUIDACIONES_')),
    [procesos]
  );

  const procesosColumns = useMemo(() => [
    { key: 'ID', type: 'text', sortAccessor: (r) => Number(r.ID) },
    { key: 'Tipo', type: 'list' },
    { key: 'Estado', type: 'list' },
    { key: 'Descripción', type: 'text' },
    {
      key: 'FechaCobro',
      type: 'date',
      accessor: (r) => r['Fecha de Cobro'] || r['Fecha Emisión Cobranza']
    },
    { key: 'Fecha Ejecución', type: 'date' },
  ], []);

  const {
    filters: procesosFilters,
    setFilter: setProcesosFilter,
    clearAllFilters: clearAllProcesosFilters,
    activeFilterCount: activeProcesosFilterCount,
    availableOptions: procesosAvailableOptions,
    hasEmptyOptions: procesosHasEmptyOptions,
    sortedData: filteredAndSortedProcesos,
    sortConfig: procesosSortConfig,
    toggleSort: toggleProcesosSort,
  } = useTableFilters(ingestionProcesos, procesosColumns, { treatDashAsEmpty: true });

  const fetchExportData = async (type) => {
    const exportFilter =
      type === 'completa'
        ? { ...INITIAL_COBRANZAS_FILTER, ProcesoID: filter.ProcesoID }
        : filter;
    const exportSort = type === 'completa' ? null : cobranzasSort;
    const p = buildCobranzasParams(exportFilter, exportSort, {
      skip: 0,
      limit: 1000000,
    });
    const res = await axiosClient.get('/api/v1/cobranzas', { params: p });
    return res.data.items;
  };

  const singleSelectedProceso = useMemo(() => {
    if (filter.ProcesoID.length !== 1 || !procesosData) return null;
    return procesosData.find(p => String(p.ID) === String(filter.ProcesoID[0])) || null;
  }, [filter.ProcesoID, procesosData]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>Listado Global de Cobranzas y Procesos</h2>
          <p>Vista general de las últimas cobranzas, ajustes aplicados y procesos de ingesta.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {activeTab === 'cobranzas' && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={activeCobranzasFilterCount}
                onClear={clearCobranzasFilters}
              />
              <ExportExcelButton
                data={cobranzas}
                filteredData={cobranzas}
                totalCount={scopeTotalItems}
                filteredCount={totalItems}
                filename="cobranzas_export"
                fetchData={fetchExportData}
              />
            </div>
          )}
          {activeTab === 'procesos' && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={activeProcesosFilterCount}
                onClear={clearAllProcesosFilters}
              />
              <ExportExcelButton
                data={ingestionProcesos}
                filteredData={filteredAndSortedProcesos}
                filename="procesos_ingesta_export"
              />
            </div>
          )}
        </div>
      </header>

      <div className="tabs-container">
        <button className={`tab-button ${activeTab === 'cobranzas' ? 'active' : ''}`} onClick={() => setActiveTab('cobranzas')}>Cobranzas</button>
        <button className={`tab-button ${activeTab === 'procesos' ? 'active' : ''}`} onClick={() => setActiveTab('procesos')}>Procesos de Ingesta</button>
      </div>

      {activeTab === 'cobranzas' && (
        <>
          <div className="filter-panel glass-panel" style={{ marginBottom: '15px', padding: '15px', display: 'flex', gap: '15px', alignItems: 'flex-end' }}>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', marginBottom: '5px', fontSize: '12px', fontWeight: 'bold' }}>Filtrar por Proceso de Ingesta</label>
              <select
                value={filter.ProcesoID.length === 1 ? filter.ProcesoID[0] : ''}
                onChange={e => handleFilterChange('ProcesoID', e.target.value ? [e.target.value] : [])}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-base)', color: 'var(--text-primary)' }}
              >
                <option value="">-- Todos los Procesos --</option>
                {procesosData && procesosData.map(p => (
                  <option key={p.ID} value={String(p.ID)}>
                    Lote #{p.ID} - {p.Tipo} ({p.Estado}){(p["Fecha de Cobro"] || p["Fecha Emisión Cobranza"]) && (p["Fecha de Cobro"] || p["Fecha Emisión Cobranza"]) !== '-' ? ` | Cobro: ${p["Fecha de Cobro"] || p["Fecha Emisión Cobranza"]}` : ''} - {p["Fecha Ejecución"]}
                  </option>
                ))}
              </select>
              {singleSelectedProceso && (
                <div style={{ marginTop: '8px', fontSize: '12px', fontWeight: 'bold', display: 'flex', gap: '15px', padding: '6px', background: 'rgba(0,0,0,0.2)', borderRadius: '4px' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Fecha Cobro: {singleSelectedProceso["Fecha de Cobro"] || singleSelectedProceso["Fecha Emisión Cobranza"] || "-"}</span>
                  <span style={{ color: 'var(--text-secondary)' }}>Capital: {formatCurrency(singleSelectedProceso.Capital)}</span>
                  <span style={{ color: 'var(--text-secondary)' }}>Interés: {formatCurrency(singleSelectedProceso.Interes)}</span>
                  <span style={{ color: 'var(--text-secondary)' }}>IVA: {formatCurrency(singleSelectedProceso.IVA)}</span>
                  <span style={{ color: 'var(--accent-primary)' }}>Total: {formatCurrency(singleSelectedProceso.Total)}</span>
                </div>
              )}
            </div>
            <div style={{ flex: 1 }}>
                <p style={{ fontSize: '12px', opacity: 0.7 }}>
                  Mostrando {cobranzas.length} de {totalItems} registros.
                  {(isFetching || isFetchingNextPage) && <span style={{ marginLeft: '10px', color: 'var(--accent-primary)' }}>Actualizando...</span>}
                </p>
            </div>
          </div>

          <div className="results-container glass-panel">
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th onClick={() => toggleCobranzasSort('id')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>ID <SortIcon columnKey="id" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelTextFilter
                          value={filter.ID}
                          onChange={val => handleFilterChange('ID', val)}
                          placeholder="ID..."
                          title="Filtrar ID..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('proceso_id')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Lote <SortIcon columnKey="proceso_id" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelListFilter
                          availableOptions={availableProcesoIds}
                          selectedOptions={filter.ProcesoID}
                          onChange={val => handleFilterChange('ProcesoID', val)}
                          title="Filtrar Lote..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('cuil')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>CUIL <SortIcon columnKey="cuil" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelTextFilter
                          value={filter.CUIL}
                          onChange={val => handleFilterChange('CUIL', val)}
                          placeholder="CUIL..."
                          title="Filtrar CUIL..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('credito_id')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Crédito <SortIcon columnKey="credito_id" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelListFilter
                          availableOptions={availableCreditoIds}
                          selectedOptions={filter.CreditoID}
                          onChange={val => handleFilterChange('CreditoID', val)}
                          title="Filtrar IDs..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('cuota_nro')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Cuota <SortIcon columnKey="cuota_nro" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelTextFilter
                          value={filter.CuotaNro}
                          onChange={val => handleFilterChange('CuotaNro', val)}
                          placeholder="Cuota..."
                          title="Filtrar Cuota..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('fecha_vencimiento')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Fecha Vto <SortIcon columnKey="fecha_vencimiento" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelDateFilter
                          availableDates={availableVtoDates}
                          selectedDates={filter.FechaVto || []}
                          onChange={dates => handleFilterChange('FechaVto', dates)}
                          title="Filtrar Fecha Vto..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('tipo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Tipo <SortIcon columnKey="tipo" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelListFilter
                          availableOptions={availableTipos}
                          selectedOptions={filter.Tipo}
                          onChange={val => handleFilterChange('Tipo', val)}
                          title="Filtrar Tipo..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('capital')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Capital <SortIcon columnKey="capital" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelNumberRangeFilter
                          selectedRange={filter.Capital}
                          onChange={r => handleFilterChange('Capital', r)}
                          title="Filtrar Capital..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('interes')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Interés <SortIcon columnKey="interes" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelNumberRangeFilter
                          selectedRange={filter.Interes}
                          onChange={r => handleFilterChange('Interes', r)}
                          title="Filtrar Interés..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('iva')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>IVA <SortIcon columnKey="iva" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelNumberRangeFilter
                          selectedRange={filter.IVA}
                          onChange={r => handleFilterChange('IVA', r)}
                          title="Filtrar IVA..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('total')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Total Cobrado <SortIcon columnKey="total" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelNumberRangeFilter
                          selectedRange={filter.Total}
                          onChange={r => handleFilterChange('Total', r)}
                          title="Filtrar Total..."
                        />
                      </div>
                    </th>
                    <th onClick={() => toggleCobranzasSort('fecha_emision')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      <div>Fecha Pago <SortIcon columnKey="fecha_emision" sortConfig={cobranzasSort} /></div>
                      <div onClick={e => e.stopPropagation()}>
                        <ExcelDateFilter
                          availableDates={availablePagoDates}
                          selectedDates={filter.FechaPago || []}
                          onChange={dates => handleFilterChange('FechaPago', dates)}
                          title="Filtrar Fecha Pago..."
                        />
                      </div>
                    </th>
                    {canWriteCobranzas && <th style={{ verticalAlign: 'top' }}>Acciones</th>}
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={canWriteCobranzas ? "13" : "12"} className="text-center empty-state" style={{ padding: '40px' }}>
                        Cargando datos...
                      </td>
                    </tr>
                  ) : isError ? (
                    <tr>
                      <td colSpan={canWriteCobranzas ? "13" : "12"} className="text-center empty-state" style={{ padding: '40px', color: 'var(--error)' }}>
                        Error cargando datos: {error.message}
                      </td>
                    </tr>
                  ) : cobranzas.length === 0 ? (
                    <tr>
                      <td colSpan={canWriteCobranzas ? "13" : "12"} className="text-center empty-state" style={{ padding: '40px' }}>
                        No hay cobranzas para mostrar con los filtros actuales.
                      </td>
                    </tr>
                  ) : (
                    cobranzas.map(c => (
                      <tr key={c.ID}>
                        <td>{c.ID}</td>
                        <td>{c["Proceso ID"]}</td>
                        <td>{c["Cliente CUIL"]}</td>
                        <td>{c["Credito ID"]}</td>
                        <td>{c["Cuota Nro"]}</td>
                        <td>{c["Fecha Vencimiento"]}</td>
                        <td>
                           <span className={`status-badge status-${(c.Tipo || '').toLowerCase().replace(/ /g, '-')}`}>
                             {c.Tipo}
                           </span>
                        </td>
                        <td>{formatCurrency(c.Capital)}</td>
                        <td>{formatCurrency(c['Interes'])}</td>
                        <td>{formatCurrency(c.IVA)}</td>
                        <td style={{ fontWeight: 'bold' }}>{formatCurrency(c.Total)}</td>
                        <td>{c["Fecha Emision"]}</td>
                        {canWriteCobranzas && (
                          <td>
                            <button
                              className="btn-danger"
                              onClick={() => handleDeleteCobranza(c.ID)}
                              title="Eliminar Cobranza"
                              style={{ padding: '5px 10px', fontSize: '14px', background: 'transparent', color: 'var(--error)' }}
                            >
                              🗑️
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                  {hasNextPage && (
                    <tr>
                      <td colSpan={canWriteCobranzas ? "13" : "12"} style={{ textAlign: 'center', padding: '15px' }}>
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
                <tfoot>
                  {(() => {
                    let loteRow = null;

                    if (singleSelectedProceso) {
                      loteRow = (
                        <tr style={{ opacity: 0.8, fontSize: '0.95em' }}>
                          <td colSpan="7" style={{ textAlign: 'right' }}>TOTALES (Lote #{singleSelectedProceso.ID}):</td>
                          <td>{formatCurrency(singleSelectedProceso.Capital)}</td>
                          <td>{formatCurrency(singleSelectedProceso.Interes)}</td>
                          <td>{formatCurrency(singleSelectedProceso.IVA)}</td>
                          <td style={{ color: 'var(--text-muted)' }}>{formatCurrency(singleSelectedProceso.Total)}</td>
                          <td></td>
                          {canWriteCobranzas && <td></td>}
                        </tr>
                      );
                    }

                    return (
                      <>
                        {loteRow}
                        <tr>
                          <td colSpan="7" style={{ textAlign: 'right' }}>TOTALES (Filtro Actual):</td>
                          <td>{formatCurrency(totals.capital)}</td>
                          <td>{formatCurrency(totals.interes)}</td>
                          <td>{formatCurrency(totals.iva)}</td>
                          <td style={{ color: 'var(--accent-secondary)' }}>{formatCurrency(totals.total)}</td>
                          <td></td>
                          {canWriteCobranzas && <td></td>}
                        </tr>
                      </>
                    );
                  })()}
                </tfoot>
              </table>
            </div>

          </div>
        </>
      )}

      {activeTab === 'procesos' && (
        <div className="results-container glass-panel">
          {procesoFeedback && (
            <div
              role="status"
              style={{
                marginBottom: '12px',
                padding: '10px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: 'var(--accent-secondary)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: '12px',
              }}
            >
              <div>
                <strong>{procesoFeedback.message}</strong>
                {procesoFeedback.warnings?.length > 0 && (
                  <div style={{ marginTop: '4px', color: '#fde68a', fontSize: '12px' }}>
                    {procesoFeedback.warnings.map((w, idx) => (
                      <div key={idx}>⚠️ {w}</div>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setProcesoFeedback(null)}
                style={{ padding: '2px 8px', fontSize: '12px' }}
              >
                ✕
              </button>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
            <button className="btn-secondary" onClick={fetchProcesos} disabled={loadingProcesos} style={{ width: 'auto', padding: '5px 15px', fontSize: '12px' }}>
              {loadingProcesos ? "Actualizando..." : "Actualizar Datos"}
            </button>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th onClick={() => toggleProcesosSort('ID')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>ID Lote <SortIcon columnKey="ID" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={procesosFilters.ID || ''}
                        onChange={val => setProcesosFilter('ID', val)}
                        placeholder="Filtrar ID..."
                        title="Filtrar ID..."
                        hasEmpty={procesosHasEmptyOptions.ID}
                      />
                    </div>
                  </th>

                  <th onClick={() => toggleProcesosSort('Tipo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>Tipo <SortIcon columnKey="Tipo" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={procesosAvailableOptions.Tipo || []}
                        selectedOptions={procesosFilters.Tipo || []}
                        onChange={vals => setProcesosFilter('Tipo', vals)}
                        title="Filtrar Tipo..."
                      />
                    </div>
                  </th>

                  <th onClick={() => toggleProcesosSort('Estado')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>Estado <SortIcon columnKey="Estado" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={procesosAvailableOptions.Estado || []}
                        selectedOptions={procesosFilters.Estado || []}
                        onChange={vals => setProcesosFilter('Estado', vals)}
                        title="Filtrar Estado..."
                      />
                    </div>
                  </th>

                  <th onClick={() => toggleProcesosSort('Descripción')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>Descripción <SortIcon columnKey="Descripción" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={procesosFilters['Descripción'] || ''}
                        onChange={val => setProcesosFilter('Descripción', val)}
                        placeholder="Filtrar Descripción..."
                        title="Filtrar Descripción..."
                        hasEmpty={procesosHasEmptyOptions['Descripción']}
                      />
                    </div>
                  </th>

                  <th onClick={() => toggleProcesosSort('FechaCobro')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>Fecha de Cobro <SortIcon columnKey="FechaCobro" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelDateFilter
                        availableDates={procesosAvailableOptions.FechaCobro || []}
                        selectedDates={procesosFilters.FechaCobro || []}
                        onChange={dates => setProcesosFilter('FechaCobro', dates)}
                        title="Filtrar Fecha de Cobro..."
                      />
                    </div>
                  </th>

                  <th onClick={() => toggleProcesosSort('Fecha Ejecución')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div>Fecha Ejecución <SortIcon columnKey="Fecha Ejecución" sortConfig={procesosSortConfig} /></div>
                    <div onClick={e => e.stopPropagation()}>
                      <ExcelDateFilter
                        availableDates={procesosAvailableOptions['Fecha Ejecución'] || []}
                        selectedDates={procesosFilters['Fecha Ejecución'] || []}
                        onChange={dates => setProcesosFilter('Fecha Ejecución', dates)}
                        title="Filtrar Fecha Ejecución..."
                      />
                    </div>
                  </th>

                  <th style={{ textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredAndSortedProcesos.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="text-center empty-state" style={{ padding: '40px' }}>
                      {loadingProcesos ? "Cargando..." : "No hay procesos para mostrar con los filtros actuales."}
                    </td>
                  </tr>
                ) : (
                  filteredAndSortedProcesos.map(p => {
                    const canDeleteProceso =
                      canWriteCobranzas &&
                      (p.Estado === 'FALLIDO' ||
                        (p.Estado === 'PENDIENTE' && Number(p.Total || 0) === 0));
                    const canViewSnapshot =
                      p.Estado === 'REVERTIDO' || p.Estado === 'COMPLETADO';
                    const canExportSnapshot =
                      (p.Estado === 'REVERTIDO' && Boolean(p['Tiene Snapshot'])) ||
                      p.Estado === 'COMPLETADO';
                    const canRevertProceso =
                      canWriteCobranzas && p.Estado === 'COMPLETADO';
                    const hasReversionAudit =
                      p.Estado === 'REVERTIDO' &&
                      (p['Motivo Reversión'] || p['Usuario Reversión'] || p['Fecha Reversión']);

                    return (
                      <tr key={p.ID}>
                        <td>{p.ID}</td>
                        <td>
                           <span className={`status-badge status-${(p.Tipo || '').toLowerCase().replace(/ /g, '-')}`}>
                             {p.Tipo}
                           </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                           <span
                             className={`status-badge status-${(p.Estado || '').toLowerCase()}`}
                             title={
                               hasReversionAudit
                                 ? `Revertido por ${p['Usuario Reversión'] || '-'} (${p['Fecha Reversión'] || '-'}): ${p['Motivo Reversión'] || '-'}`
                                 : undefined
                             }
                           >
                             {p.Estado}
                           </span>
                           {hasReversionAudit && (
                             <div
                               style={{
                                 marginTop: '4px',
                                 fontSize: '11px',
                                 color: 'var(--text-secondary)',
                                 maxWidth: '220px',
                                 marginInline: 'auto',
                                 overflow: 'hidden',
                                 textOverflow: 'ellipsis',
                                 whiteSpace: 'nowrap',
                               }}
                               title={`Motivo: ${p['Motivo Reversión'] || '-'} | Usuario: ${p['Usuario Reversión'] || '-'} | Fecha: ${p['Fecha Reversión'] || '-'}`}
                             >
                               {p['Usuario Reversión'] ? `${p['Usuario Reversión']}` : 'Revertido'}
                               {p['Motivo Reversión'] ? ` · ${p['Motivo Reversión']}` : ''}
                             </div>
                           )}
                        </td>
                        <td>{p["Descripción"] || "-"}</td>
                        <td>{p["Fecha de Cobro"] || p["Fecha Emisión Cobranza"] || "-"}</td>
                        <td>{p["Fecha Ejecución"]}</td>
                        <td>
                          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {p.Estado !== 'REVERTIDO' && (
                              <button
                                className="btn-secondary"
                                onClick={() => {
                                  setFilter(prev => ({ ...prev, ProcesoID: [String(p.ID)] }));
                                  setActiveTab('cobranzas');
                                }}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Ver Cobranzas del Lote"
                              >
                                👁️
                              </button>
                            )}
                            {canViewSnapshot && (
                              <button
                                className="btn-secondary"
                                onClick={() => setDetalleModal({ procesoId: p.ID, mode: 'snapshot' })}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Ver Snapshot / Detalle"
                              >
                                📋
                              </button>
                            )}
                            {canExportSnapshot && (
                              <button
                                className="btn-secondary"
                                onClick={() => handleExportProcesoSnapshot(p.ID)}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Exportar Snapshot (.xlsx)"
                              >
                                📥
                              </button>
                            )}
                            {canRevertProceso && (
                              <button
                                className="btn-secondary"
                                onClick={() => setDetalleModal({ procesoId: p.ID, mode: 'revert' })}
                                style={{
                                  padding: '4px 10px',
                                  fontSize: '12px',
                                  color: '#fca5a5',
                                  borderColor: 'rgba(239, 68, 68, 0.4)',
                                  backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                }}
                                title="Revertir Proceso"
                              >
                                ↩️ Revertir Proceso
                              </button>
                            )}
                            {canWriteCobranzas && (
                              <button
                                className="btn-secondary"
                                onClick={() => handleEditOpen(p)}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Editar Descripción"
                              >
                                ✏️
                              </button>
                            )}
                            {canDeleteProceso && (
                              <button
                                className="btn-secondary"
                                onClick={() => handleDeleteProceso(p.ID)}
                                style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }}
                                title="Eliminar Proceso"
                              >
                                🗑️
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
      )}

      {canWriteCobranzas && isEditing && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
          backdropFilter: 'blur(4px)'
        }}>
          <div className="glass-panel" style={{
            width: '100%', maxWidth: '500px',
            position: 'relative', padding: '32px'
          }}>
            <button onClick={handleEditClose} className="btn-secondary" style={{
              position: 'absolute', top: '16px', right: '16px', padding: '4px 12px'
            }}>X</button>
            <h3 style={{ marginBottom: '24px', fontFamily: 'var(--font-heading)' }}>
              Editar Proceso #{editingRecord?.ID}
            </h3>

            {feedback && (
              <div style={{
                marginBottom: '20px', padding: '12px', borderRadius: '8px', fontSize: '14px',
                backgroundColor: feedback.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
                color: feedback.type === 'error' ? 'var(--error)' : 'var(--accent-secondary)'
              }}>
                {feedback.message}
              </div>
            )}

            <form onSubmit={handleEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group">
                <label>Estado del Proceso</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', borderRadius: '6px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)' }}>
                  <span className={`status-badge status-${(editFormData.estado || '').toLowerCase()}`}>
                    {editFormData.estado || '-'}
                  </span>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    (Solo lectura; use &quot;Revertir Proceso&quot; para anular un lote completado)
                  </span>
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="edit-proceso-descripcion">Descripción / Observaciones</label>
                <textarea
                  id="edit-proceso-descripcion"
                  value={editFormData.descripcion}
                  onChange={e => setEditFormData({...editFormData, descripcion: e.target.value})}
                  className="input-field"
                  rows="3"
                  placeholder="Ingrese observaciones sobre este lote de cobranzas..."
                />
              </div>

              <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
                <button type="button" onClick={handleEditClose} className="btn-secondary">
                  Cancelar
                </button>
                <button type="submit" className="btn-primary">
                  Guardar Cambios
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detalleModal && (
        <ProcesoDetalleModal
          procesoId={detalleModal.procesoId}
          mode={detalleModal.mode}
          onClose={() => setDetalleModal(null)}
          onReverted={handleProcesoReverted}
        />
      )}

    </section>
  );
};

export default CollectionsListPage;
