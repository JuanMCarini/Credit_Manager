import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axiosClient from '../api/axiosClient';
import ClientCCModal from '../components/ClientCCModal';
import CreditEditEstadoModal from '../components/CreditEditEstadoModal';
import CreditShiftVencimientosModal from '../components/CreditShiftVencimientosModal';
import CreditHistorialModal from '../components/CreditHistorialModal';
import TransfersModal from '../components/TransfersModal';
import LegajoModal from '../components/LegajoModal';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExportExcelButton from '../components/ExportExcelButton';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { useAuthStore } from '../store/useAuthStore';
import { getLocalDateISO } from '../utils/dates';
import {
  ESTADOS_TRAMITE_EXTERNO,
  getUserRole,
  isExternalSupervisor,
  isExternalUser,
  isInternalApprover,
} from '../utils/roles';

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const PAPELERIA_STATES = ['CARGANDO', 'OBSERVADO', 'PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'];

const CreditListPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  const role = getUserRole(user);
  const isAdmin = role === 'Administrador';
  const isExternal = isExternalUser(user);
  const isComercializador = role === 'Comercializador';
  const isExtSupervisor = isExternalSupervisor(user);
  const isInternalReviewRole = !isExternal && (isInternalApprover(user) || !role);
  const isReadOnlyInternal = !isExternal && !isInternalReviewRole;

  const [fechaCorte, setFechaCorte] = useState(() => getLocalDateISO());
  const [quickFilter, setQuickFilter] = useState('TODOS');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [ccCuil, setCcCuil] = useState(null);
  const [editCredito, setEditCredito] = useState(null);
  const [viewTransfersCredito, setViewTransfersCredito] = useState(null);
  const [viewLegajoCredito, setViewLegajoCredito] = useState(null);
  const [viewHistorialCredito, setViewHistorialCredito] = useState(null);
  const [shiftVencimientosCredito, setShiftVencimientosCredito] = useState(null);

  const initialFilters = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const cuilParam = params.get('cuil');
    return cuilParam ? { 'Cliente CUIL': cuilParam } : {};
  }, [location.search]);

  const lastCuilParamRef = useRef(new URLSearchParams(location.search).get('cuil'));

  const fetchCreditos = async ({ queryKey }) => {
    const [_key, fCorte] = queryKey;
    const p = {
      skip: 0,
      limit: 100000,
      fecha_corte: fCorte,
    };

    const res = await axiosClient.get('/api/v1/creditos', { params: p });
    return res.data;
  };

  const {
    data,
    isLoading: loading,
    isError,
    error,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['creditos', fechaCorte],
    queryFn: fetchCreditos,
    keepPreviousData: true,
  });

  const creditos = useMemo(() => data?.items || [], [data]);
  const totalItems = data?.total || 0;

  const quickFilterPills = useMemo(() => {
    if (isComercializador) {
      return [
        { key: 'TODOS', label: 'Todos', count: creditos.length },
        {
          key: 'CARGA_OBSERVADOS',
          label: 'En Carga / Observados',
          count: creditos.filter((c) => ['CARGANDO', 'OBSERVADO'].includes(c.Estado)).length,
        },
        {
          key: 'EN_ANALISIS',
          label: 'En Análisis',
          count: creditos.filter((c) =>
            ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(c.Estado)
          ).length,
        },
      ];
    }
    if (isExtSupervisor) {
      return [
        { key: 'TODOS', label: 'Todos', count: creditos.length },
        {
          key: 'PENDIENTES_ANALISIS',
          label: 'Pendientes de Análisis',
          count: creditos.filter((c) => c.Estado === 'PENDIENTE_ANALISIS').length,
        },
        {
          key: 'EN_CARGA',
          label: 'En Carga',
          count: creditos.filter((c) => ['CARGANDO', 'OBSERVADO'].includes(c.Estado)).length,
        },
        {
          key: 'ANALIZADOS_FIRMADOS',
          label: 'Analizados / Firmados',
          count: creditos.filter((c) => ['ANALIZADO', 'FIRMADO'].includes(c.Estado)).length,
        },
      ];
    }
    if (isInternalReviewRole) {
      return [
        { key: 'TODOS', label: 'Todos', count: creditos.length },
        {
          key: 'BANDEJA_REVISION',
          label: 'Pendientes de Revisión/Aprobación',
          count: creditos.filter((c) =>
            ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(c.Estado)
          ).length,
        },
      ];
    }
    return [];
  }, [creditos, isComercializador, isExtSupervisor, isInternalReviewRole]);

  const quickFilteredCreditos = useMemo(() => {
    if (quickFilter === 'TODOS') return creditos;
    if (quickFilter === 'CARGA_OBSERVADOS' || quickFilter === 'EN_CARGA') {
      return creditos.filter((c) => ['CARGANDO', 'OBSERVADO'].includes(c.Estado));
    }
    if (quickFilter === 'EN_ANALISIS') {
      return creditos.filter((c) =>
        ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(c.Estado)
      );
    }
    if (quickFilter === 'PENDIENTES_ANALISIS') {
      return creditos.filter((c) => c.Estado === 'PENDIENTE_ANALISIS');
    }
    if (quickFilter === 'ANALIZADOS_FIRMADOS') {
      return creditos.filter((c) => ['ANALIZADO', 'FIRMADO'].includes(c.Estado));
    }
    if (quickFilter === 'BANDEJA_REVISION') {
      return creditos.filter((c) =>
        ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(c.Estado)
      );
    }
    return creditos;
  }, [creditos, quickFilter]);

  const columns = useMemo(
    () => [
      { key: 'ID', type: 'list' },
      { key: 'ID Externo', type: 'text', treatDashAsEmpty: true },
      { key: 'Socio Originador', type: 'list', treatDashAsEmpty: true },
      { key: 'Comercializador', type: 'list', treatDashAsEmpty: true },
      { key: 'Cliente CUIL', type: 'text', treatDashAsEmpty: true },
      { key: 'Capital', type: 'number' },
      { key: 'Plazo', type: 'number' },
      {
        key: 'TNA con IVA',
        type: 'number',
        accessor: (row) =>
          row['TNA con IVA'] != null
            ? Number((Number(row['TNA con IVA']) * 100).toFixed(2))
            : null,
      },
      { key: 'ID Tasa Comision', type: 'list', treatDashAsEmpty: true },
      { key: 'Tipo Crédito', type: 'list', treatDashAsEmpty: true },
      { key: 'Estado', type: 'list', treatDashAsEmpty: true },
      { key: 'Documentos Count', type: 'number', accessor: (row) => row['Documentos Count'] ?? 0 },
      { key: 'Saldo en Mora', type: 'number' },
      { key: 'Días de Mora', type: 'number' },
      { key: 'Fecha Emisión', type: 'date', treatDashAsEmpty: true },
      { key: 'Primer Vencimiento', type: 'date', treatDashAsEmpty: true },
    ],
    []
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
  } = useTableFilters(quickFilteredCreditos, columns, {
    initialFilters,
    initialSort: { key: 'ID', direction: 'desc' },
    sortCycle: 'tri-state',
  });

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const cuilParam = params.get('cuil');
    if (cuilParam !== lastCuilParamRef.current) {
      lastCuilParamRef.current = cuilParam;
      setFilter('Cliente CUIL', cuilParam || '');
    }
  }, [location.search, setFilter]);

  const invalidateCreditosAndClientes = () => {
    queryClient.invalidateQueries({ queryKey: ['creditos'] });
    queryClient.invalidateQueries({ queryKey: ['clientes'] });
    refetch();
  };

  const handleDelete = async (id) => {
    if (!window.confirm(`¿Está seguro que desea eliminar el crédito #${id}?`)) return;
    try {
      await axiosClient.delete(`/api/v1/creditos/${id}`);
      alert('Crédito eliminado con éxito.');
      invalidateCreditosAndClientes();
    } catch (err) {
      alert('Error eliminando crédito: ' + (err.response?.data?.detail || err.message));
    }
  };

  const handleSendToAnalysis = async (row) => {
    if ((row['Documentos Count'] ?? 0) < 1) return;
    const actionLabel = row.Estado === 'OBSERVADO' ? 'reenviar a análisis' : 'enviar a análisis';
    if (!window.confirm(`¿Desea ${actionLabel} la solicitud #${row.ID}?`)) return;
    setActionLoadingId(row.ID);
    try {
      const res = await axiosClient.post(`/api/v1/creditos/${row.ID}/enviar-analisis`);
      alert(`Solicitud #${row.ID} enviada a ${res.data?.estado || 'análisis'}.`);
      invalidateCreditosAndClientes();
    } catch (err) {
      alert('Error al enviar a análisis: ' + (err.response?.data?.detail || err.message));
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleQuickTransition = async (row, targetEstado, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setActionLoadingId(row.ID);
    try {
      await axiosClient.patch(`/api/v1/creditos/${row.ID}/estado`, {
        estado: targetEstado,
        motivo: null,
      });
      invalidateCreditosAndClientes();
    } catch (err) {
      alert('Error cambiando estado: ' + (err.response?.data?.detail || err.message));
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDownloadPapeleria = async (creditoId) => {
    setActionLoadingId(creditoId);
    try {
      const response = await axiosClient.post(
        `/api/v1/papeleria/generar_por_credito/${creditoId}`,
        {},
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Papeleria_Credito_${creditoId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      alert('Error al generar la papelería PDF: ' + (err.response?.data?.detail || err.message));
    } finally {
      setActionLoadingId(null);
    }
  };

  const totalCapital = useMemo(() => {
    return sortedData.reduce((acc, c) => acc + (c.Capital || 0), 0);
  }, [sortedData]);

  const totalMora = useMemo(() => {
    return sortedData.reduce((acc, c) => acc + (c['Saldo en Mora'] || 0), 0);
  }, [sortedData]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>{isExternal ? 'Bandeja de Créditos y Solicitudes' : 'Listado Global de Créditos'}</h2>
          <p>
            {isComercializador
              ? 'Seguimiento de tus solicitudes en carga, observadas y enviadas a análisis.'
              : isExtSupervisor
                ? 'Supervisión, análisis previo y firma de legajos de tus socios asignados.'
                : 'Vista general y bandeja de revisión/aprobación de créditos.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.05)', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-primary)', opacity: 0.8 }}>Fecha Corte:</span>
            <input
              type="date"
              value={fechaCorte}
              onChange={(e) => setFechaCorte(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', outline: 'none', fontSize: '12px', cursor: 'pointer', colorScheme: 'dark' }}
            />
          </div>
          <button
            className="btn-primary"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['creditos'] })}
            disabled={loading || isFetching}
            style={{ width: 'auto' }}
          >
            {loading || isFetching ? 'Actualizando...' : 'Actualizar Datos'}
          </button>
          <ClearFiltersButton activeCount={activeFilterCount} onClear={clearAllFilters} />
          <ExportExcelButton data={creditos} filteredData={sortedData} filename="creditos_export" />
        </div>
      </header>

      {quickFilterPills.length > 0 && (
        <div
          className="glass-panel"
          style={{
            padding: '10px 14px',
            marginBottom: '16px',
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          {quickFilterPills.map((pill) => (
            <button
              key={pill.key}
              type="button"
              className={quickFilter === pill.key ? 'btn-primary' : 'btn-secondary'}
              onClick={() => setQuickFilter(pill.key)}
              style={{ width: 'auto', padding: '6px 12px', fontSize: '13px' }}
            >
              {pill.label}{' '}
              <span
                style={{
                  marginLeft: '6px',
                  padding: '1px 7px',
                  borderRadius: '999px',
                  background: 'rgba(0,0,0,0.25)',
                  fontSize: '11px',
                }}
              >
                {pill.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {isError && (
        <div style={{ padding: '20px', background: 'rgba(255,0,0,0.1)', color: 'red', border: '1px solid red', borderRadius: '4px', marginBottom: '16px' }}>
          <strong>Error de conexión con el servidor:</strong> {error?.message}
          <br />
          <small>Por favor, recargue la página o revise la consola.</small>
        </div>
      )}

      <div className="results-container glass-panel">
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th onClick={() => toggleSort('ID')} style={{ cursor: 'pointer', minWidth: '70px', verticalAlign: 'top' }}>
                  ID <SortIcon columnKey="ID" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['ID'] || []}
                      selectedOptions={filters['ID'] || []}
                      onChange={(val) => setFilter('ID', val)}
                      title="Filtrar IDs..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('ID Externo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  ID Externo <SortIcon columnKey="ID Externo" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={filters['ID Externo'] || ''}
                      onChange={(val) => setFilter('ID Externo', val)}
                      placeholder="Filtrar..."
                      title="Filtrar ID Externo..."
                      hasEmpty={Boolean(hasEmptyOptions['ID Externo'])}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Socio Originador')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Originador <SortIcon columnKey="Socio Originador" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['Socio Originador'] || []}
                      selectedOptions={filters['Socio Originador'] || []}
                      onChange={(val) => setFilter('Socio Originador', val)}
                      title="Filtrar Originador..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Comercializador')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Comercializador <SortIcon columnKey="Comercializador" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['Comercializador'] || []}
                      selectedOptions={filters['Comercializador'] || []}
                      onChange={(val) => setFilter('Comercializador', val)}
                      title="Filtrar Comercializador..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Cliente CUIL')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Cliente CUIL <SortIcon columnKey="Cliente CUIL" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={filters['Cliente CUIL'] || ''}
                      onChange={(val) => setFilter('Cliente CUIL', val)}
                      placeholder="Filtrar CUIL..."
                      title="Filtrar CUIL..."
                      hasEmpty={Boolean(hasEmptyOptions['Cliente CUIL'])}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Capital')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Capital Originado <SortIcon columnKey="Capital" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={filters['Capital'] || {}}
                      onChange={(range) => setFilter('Capital', range)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Plazo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Plazo <SortIcon columnKey="Plazo" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={filters['Plazo'] || {}}
                      onChange={(range) => setFilter('Plazo', range)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('TNA con IVA')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  TNA <SortIcon columnKey="TNA con IVA" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={filters['TNA con IVA'] || {}}
                      onChange={(range) => setFilter('TNA con IVA', range)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('ID Tasa Comision')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  ID Tasa <SortIcon columnKey="ID Tasa Comision" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['ID Tasa Comision'] || []}
                      selectedOptions={filters['ID Tasa Comision'] || []}
                      onChange={(val) => setFilter('ID Tasa Comision', val)}
                      title="Filtrar ID Tasa..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Tipo Crédito')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Tipo Crédito <SortIcon columnKey="Tipo Crédito" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['Tipo Crédito'] || []}
                      selectedOptions={filters['Tipo Crédito'] || []}
                      onChange={(val) => setFilter('Tipo Crédito', val)}
                      title="Filtrar Tipo Crédito..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Estado')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Estado <SortIcon columnKey="Estado" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={availableOptions['Estado'] || []}
                      selectedOptions={filters['Estado'] || []}
                      onChange={(val) => setFilter('Estado', val)}
                      title="Filtrar Estado..."
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Documentos Count')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Legajo <SortIcon columnKey="Documentos Count" sortConfig={sortConfig} />
                </th>
                <th onClick={() => toggleSort('Saldo en Mora')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Saldo Mora <SortIcon columnKey="Saldo en Mora" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={filters['Saldo en Mora'] || {}}
                      onChange={(range) => setFilter('Saldo en Mora', range)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Días de Mora')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Días Mora <SortIcon columnKey="Días de Mora" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={filters['Días de Mora'] || {}}
                      onChange={(range) => setFilter('Días de Mora', range)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Fecha Emisión')} style={{ cursor: 'pointer', minWidth: '110px', verticalAlign: 'top' }}>
                  Fecha Emisión <SortIcon columnKey="Fecha Emisión" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter
                      availableDates={availableOptions['Fecha Emisión'] || []}
                      selectedDates={filters['Fecha Emisión'] || []}
                      onChange={(dates) => setFilter('Fecha Emisión', dates)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Primer Vencimiento')} style={{ cursor: 'pointer', minWidth: '110px', verticalAlign: 'top' }}>
                  1er Vencimiento <SortIcon columnKey="Primer Vencimiento" sortConfig={sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter
                      availableDates={availableOptions['Primer Vencimiento'] || []}
                      selectedDates={filters['Primer Vencimiento'] || []}
                      onChange={(dates) => setFilter('Primer Vencimiento', dates)}
                    />
                  </div>
                </th>
                <th style={{ verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sortedData.length === 0 ? (
                <tr>
                  <td colSpan="17" className="text-center empty-state" style={{ padding: '40px' }}>
                    {loading ? 'Cargando...' : 'No hay créditos para mostrar con los filtros actuales.'}
                  </td>
                </tr>
              ) : (
                sortedData.map((c) => {
                  const estado = c.Estado || '';
                  const docsCount = c['Documentos Count'] ?? 0;
                  const hasSignedDoc = Boolean(c['Tiene Legajo Firmado']);
                  const ultimoMotivo = c['Ultimo Motivo'];
                  const isPreApprovalNoCuotas =
                    ESTADOS_TRAMITE_EXTERNO.includes(estado) ||
                    (estado === 'FIRMADO' && (!c['Primer Vencimiento'] || c['Primer Vencimiento'] === '-'));

                  const isCreator =
                    user?.id != null && c['Creado Por Usuario ID'] != null
                      ? Number(user.id) === Number(c['Creado Por Usuario ID'])
                      : true;

                  const canEditRequest =
                    !isReadOnlyInternal &&
                    isPreApprovalNoCuotas &&
                    (isExtSupervisor ||
                      isInternalReviewRole ||
                      (isComercializador &&
                        (estado === 'OBSERVADO' || (estado === 'CARGANDO' && isCreator))));

                  const canSendAnalysis =
                    !isReadOnlyInternal &&
                    ((estado === 'CARGANDO' && (isCreator || isExtSupervisor || !isExternal)) ||
                      (estado === 'OBSERVADO' && (isCreator || isExtSupervisor || !isExternal)));

                  const legajoReadOnly =
                    isReadOnlyInternal ||
                    (isExternal &&
                      !(
                        (estado === 'CARGANDO' && isCreator) ||
                        estado === 'OBSERVADO' ||
                        (isExtSupervisor && ['PENDIENTE_ANALISIS', 'ANALIZADO'].includes(estado))
                      ));

                  const legajoAllowUploadOnly =
                    isExternal &&
                    isExtSupervisor &&
                    ['PENDIENTE_ANALISIS', 'ANALIZADO'].includes(estado);

                  const isBusy = actionLoadingId === c.ID;

                  const canDeleteCredito =
                    ['APROBADO', 'FIRMADO'].includes(estado) ||
                    (estado === 'RECHAZADO' && isAdmin);
                  const deleteCreditoTitle = canDeleteCredito
                    ? 'Eliminar'
                    : estado === 'RECHAZADO'
                      ? 'Solo el Administrador puede eliminar solicitudes o créditos en estado RECHAZADO'
                      : isAdmin
                        ? 'Solo se puede eliminar en estado APROBADO, FIRMADO o RECHAZADO'
                        : 'Solo se puede eliminar en estado APROBADO o FIRMADO';

                  const hasWorkflowActions =
                    canEditRequest ||
                    canSendAnalysis ||
                    (isComercializador && estado === 'CARGANDO' && isCreator) ||
                    (isExtSupervisor && ['CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO', 'ANALIZADO'].includes(estado)) ||
                    (!isReadOnlyInternal && !isExternal && ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(estado));

                  return (
                    <tr key={c.ID}>
                      <td>{c.ID}</td>
                      <td>{c['ID Externo']}</td>
                      <td>{c['Socio Originador']}</td>
                      <td>{c['Comercializador'] || '-'}</td>
                      <td>{c['Cliente CUIL']}</td>
                      <td>{formatCurrency(c.Capital)}</td>
                      <td>{c.Plazo}</td>
                      <td>{(c['TNA con IVA'] * 100).toFixed(2)}%</td>
                      <td>{c['ID Tasa Comision'] || '-'}</td>
                      <td>{c['Tipo Crédito']}</td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          <span
                            className={`status-badge status-${(estado || 'activo').toLowerCase()}`}
                            onClick={() => setViewHistorialCredito(c.ID)}
                            style={{ cursor: 'pointer' }}
                            title="Clic para ver historial de cambios de estado"
                          >
                            {estado}
                          </span>
                          {['OBSERVADO', 'RECHAZADO'].includes(estado) && ultimoMotivo && (
                            <span
                              title={ultimoMotivo}
                              style={{
                                fontSize: '11px',
                                color: '#fbbf24',
                                maxWidth: '170px',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {ultimoMotivo}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span title="Documentos en legajo">📄 {docsCount}</span>
                          {hasSignedDoc && (
                            <span className="status-badge status-firmado" style={{ fontSize: '10px', padding: '1px 5px' }}>
                              ✍️ Firmado
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{formatCurrency(c['Saldo en Mora'])}</td>
                      <td>{c['Días de Mora']}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{c['Fecha Emisión']}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{c['Primer Vencimiento'] || '-'}</td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(4, max-content)',
                              gap: '6px',
                              justifyContent: 'center',
                              alignItems: 'center',
                            }}
                          >
                            {!isExternal && (
                              <button
                                className="btn-secondary"
                                onClick={() => navigate(`/dashboard-clientes?cuil=${c['Cliente CUIL']}&credito_id=${c.ID}`)}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Dashboard de Cliente"
                              >
                                📊
                              </button>
                            )}

                            {!isPreApprovalNoCuotas && (
                              <button
                                className="btn-secondary"
                                onClick={() => setCcCuil(c['Cliente CUIL'])}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Ver Cuenta Corriente"
                              >
                                👁️
                              </button>
                            )}

                            <button
                              className="btn-secondary"
                              onClick={() => setViewHistorialCredito(c.ID)}
                              style={{ padding: '4px 8px', fontSize: '14px' }}
                              title="Ver Historial de Estados"
                            >
                              🕒
                            </button>

                            <button
                              className="btn-secondary"
                              onClick={() => setViewTransfersCredito(c.ID)}
                              style={{ padding: '4px 8px', fontSize: '14px' }}
                              title="Ver Transferencias"
                            >
                              💸
                            </button>

                            <button
                              className="btn-secondary"
                              onClick={() =>
                                setViewLegajoCredito({
                                  id: c.ID,
                                  estado,
                                  readOnly: legajoReadOnly,
                                  allowUploadOnly: legajoAllowUploadOnly,
                                })
                              }
                              style={{ padding: '4px 8px', fontSize: '14px' }}
                              title="Ver Legajo"
                            >
                              📁
                            </button>

                            {!isReadOnlyInternal && PAPELERIA_STATES.includes(estado) && (
                              <button
                                className="btn-secondary"
                                onClick={() => handleDownloadPapeleria(c.ID)}
                                disabled={isBusy}
                                style={{ padding: '4px 8px', fontSize: '14px' }}
                                title="Descargar Papelería PDF"
                              >
                                🖨️
                              </button>
                            )}

                            {!isReadOnlyInternal && !isExternal && (
                              <>
                                <button
                                  className="btn-secondary"
                                  onClick={() =>
                                    setShiftVencimientosCredito({
                                      id: c.ID,
                                      estado,
                                      diaVto: c['Día Vto'],
                                    })
                                  }
                                  disabled={['CANCELADO', 'RECHAZADO', ...ESTADOS_TRAMITE_EXTERNO].includes(estado)}
                                  style={{
                                    padding: '4px 8px',
                                    fontSize: '14px',
                                    opacity: ['CANCELADO', 'RECHAZADO', ...ESTADOS_TRAMITE_EXTERNO].includes(estado) ? 0.4 : 1,
                                  }}
                                  title={
                                    estado === 'CANCELADO'
                                      ? 'Crédito cancelado'
                                      : estado === 'RECHAZADO'
                                        ? 'No disponible para créditos en estado RECHAZADO'
                                        : ESTADOS_TRAMITE_EXTERNO.includes(estado)
                                          ? 'Sin cuotas generadas todavía'
                                          : 'Correr Vencimientos'
                                  }
                                >
                                  📅
                                </button>
                                <button
                                  className="btn-secondary"
                                  onClick={() =>
                                    setEditCredito({
                                      id: c.ID,
                                      estado,
                                      docsCount,
                                      hasSignedDoc,
                                    })
                                  }
                                  style={{ padding: '4px 8px', fontSize: '14px' }}
                                  title="Editar Estado"
                                >
                                  ✏️
                                </button>
                                <button
                                  className="btn-secondary"
                                  onClick={() => handleDelete(c.ID)}
                                  disabled={!canDeleteCredito}
                                  style={{
                                    padding: '4px 8px',
                                    fontSize: '14px',
                                    color: 'var(--error)',
                                    opacity: canDeleteCredito ? 1 : 0.4,
                                  }}
                                  title={deleteCreditoTitle}
                                >
                                  🗑️
                                </button>
                              </>
                            )}
                          </div>

                          {hasWorkflowActions && (
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: '6px',
                                justifyContent: 'center',
                                alignItems: 'center',
                                maxWidth: '240px',
                              }}
                            >
                              {canEditRequest && (
                                <button
                                  className="btn-secondary"
                                  onClick={() => navigate(`/alta-credito?editId=${c.ID}`)}
                                  style={{ padding: '4px 8px', fontSize: '12px' }}
                                  title="Editar Solicitud"
                                >
                                  Editar Solicitud
                                </button>
                              )}

                              {canSendAnalysis && (
                                <button
                                  className="btn-primary"
                                  onClick={() => handleSendToAnalysis(c)}
                                  disabled={docsCount === 0 || isBusy}
                                  style={{ padding: '4px 8px', fontSize: '12px', width: 'auto', opacity: docsCount === 0 ? 0.5 : 1 }}
                                  title={
                                    docsCount === 0
                                      ? 'Subí al menos 1 documento en el legajo antes de enviar a análisis'
                                      : estado === 'OBSERVADO'
                                        ? 'Reenviar a Análisis'
                                        : 'Enviar a Análisis'
                                  }
                                >
                                  {estado === 'OBSERVADO' ? 'Reenviar a Análisis' : 'Enviar a Análisis'}
                                </button>
                              )}

                              {isComercializador && estado === 'CARGANDO' && isCreator && (
                                <button
                                  className="btn-secondary"
                                  onClick={() =>
                                    setEditCredito({
                                      id: c.ID,
                                      estado,
                                      docsCount,
                                      hasSignedDoc,
                                      initialTargetEstado: 'RECHAZADO',
                                    })
                                  }
                                  style={{ padding: '4px 8px', fontSize: '12px', color: 'var(--error)' }}
                                  title="Cancelar Solicitud"
                                >
                                  Cancelar Solicitud
                                </button>
                              )}

                              {isExtSupervisor && ['CARGANDO', 'PENDIENTE_ANALISIS', 'OBSERVADO'].includes(estado) && (
                                <>
                                  <button
                                    className="btn-secondary"
                                    onClick={() =>
                                      handleQuickTransition(
                                        c,
                                        'ANALIZADO',
                                        `¿Confirmar pre-aprobación (ANALIZADO) para el crédito #${c.ID}?`
                                      )
                                    }
                                    disabled={docsCount === 0 || isBusy}
                                    style={{ padding: '4px 8px', fontSize: '12px', opacity: docsCount === 0 ? 0.5 : 1 }}
                                    title={
                                      docsCount === 0
                                        ? 'Debe cargar al menos un documento antes de pasar a ANALIZADO'
                                        : 'Pasar a ANALIZADO'
                                    }
                                  >
                                    Pasar a ANALIZADO
                                  </button>
                                  {estado === 'PENDIENTE_ANALISIS' && (
                                    <button
                                      className="btn-secondary"
                                      onClick={() =>
                                        setEditCredito({
                                          id: c.ID,
                                          estado,
                                          docsCount,
                                          hasSignedDoc,
                                          initialTargetEstado: 'OBSERVADO',
                                        })
                                      }
                                      style={{ padding: '4px 8px', fontSize: '12px' }}
                                    >
                                      Observar
                                    </button>
                                  )}
                                  <button
                                    className="btn-secondary"
                                    onClick={() =>
                                      setEditCredito({
                                        id: c.ID,
                                        estado,
                                        docsCount,
                                        hasSignedDoc,
                                        initialTargetEstado: 'RECHAZADO',
                                      })
                                    }
                                    style={{ padding: '4px 8px', fontSize: '12px', color: 'var(--error)' }}
                                  >
                                    Rechazar
                                  </button>
                                </>
                              )}

                              {isExtSupervisor && estado === 'ANALIZADO' && (
                                <>
                                  <button
                                    className="btn-secondary"
                                    onClick={() =>
                                      setViewLegajoCredito({
                                        id: c.ID,
                                        estado,
                                        readOnly: false,
                                        allowUploadOnly: true,
                                      })
                                    }
                                    style={{ padding: '4px 8px', fontSize: '12px' }}
                                  >
                                    Subir Legajo Firmado
                                  </button>
                                  <button
                                    className="btn-primary"
                                    onClick={() =>
                                      handleQuickTransition(
                                        c,
                                        'FIRMADO',
                                        `¿Pasar el crédito #${c.ID} a FIRMADO?`
                                      )
                                    }
                                    disabled={!hasSignedDoc || isBusy}
                                    style={{ padding: '4px 8px', fontSize: '12px', width: 'auto', opacity: !hasSignedDoc ? 0.5 : 1 }}
                                    title={
                                      !hasSignedDoc
                                        ? 'Requiere al menos un documento marcado como legajo firmado'
                                        : 'Pasar a FIRMADO'
                                    }
                                  >
                                    Pasar a FIRMADO
                                  </button>
                                </>
                              )}

                              {!isReadOnlyInternal && !isExternal && ['PENDIENTE_ANALISIS', 'ANALIZADO', 'FIRMADO'].includes(estado) && (
                                <>
                                  {estado === 'PENDIENTE_ANALISIS' && (
                                    <button
                                      className="btn-secondary"
                                      onClick={() =>
                                        handleQuickTransition(
                                          c,
                                          'ANALIZADO',
                                          `¿Poner el crédito #${c.ID} en ANALIZADO?`
                                        )
                                      }
                                      disabled={docsCount === 0 || isBusy}
                                      style={{ padding: '4px 8px', fontSize: '12px', opacity: docsCount === 0 ? 0.5 : 1 }}
                                    >
                                      Poner en ANALIZADO
                                    </button>
                                  )}
                                  {['PENDIENTE_ANALISIS', 'ANALIZADO'].includes(estado) && (
                                    <button
                                      className="btn-secondary"
                                      onClick={() =>
                                        handleQuickTransition(
                                          c,
                                          'FIRMADO',
                                          `¿Pasar el crédito #${c.ID} a FIRMADO?`
                                        )
                                      }
                                      disabled={!hasSignedDoc || isBusy}
                                      style={{ padding: '4px 8px', fontSize: '12px', opacity: !hasSignedDoc ? 0.5 : 1 }}
                                      title={
                                        !hasSignedDoc
                                          ? 'Requiere al menos un documento marcado como legajo firmado'
                                          : 'Pasar a FIRMADO'
                                      }
                                    >
                                      Pasar a FIRMADO
                                    </button>
                                  )}
                                  {(estado !== 'FIRMADO' || isPreApprovalNoCuotas) && (
                                    <button
                                      className="btn-primary"
                                      onClick={() =>
                                        handleQuickTransition(
                                          c,
                                          'APROBADO',
                                          `¿Aprobar definitivamente el crédito #${c.ID}? Se generarán las cuotas y el cálculo UIF.`
                                        )
                                      }
                                      disabled={!hasSignedDoc || isBusy}
                                      style={{ padding: '4px 8px', fontSize: '12px', width: 'auto', opacity: !hasSignedDoc ? 0.5 : 1 }}
                                      title={
                                        !hasSignedDoc
                                          ? 'No se puede aprobar sin un documento marcado como legajo firmado'
                                          : 'Aprobar Definitivo'
                                      }
                                    >
                                      Aprobar Definitivo
                                    </button>
                                  )}
                                  <button
                                    className="btn-secondary"
                                    onClick={() =>
                                      setEditCredito({
                                        id: c.ID,
                                        estado,
                                        docsCount,
                                        hasSignedDoc,
                                        initialTargetEstado: 'OBSERVADO',
                                      })
                                    }
                                    style={{ padding: '4px 8px', fontSize: '12px' }}
                                  >
                                    Observar
                                  </button>
                                  <button
                                    className="btn-secondary"
                                    onClick={() =>
                                      setEditCredito({
                                        id: c.ID,
                                        estado,
                                        docsCount,
                                        hasSignedDoc,
                                        initialTargetEstado: 'RECHAZADO',
                                      })
                                    }
                                    style={{ padding: '4px 8px', fontSize: '12px', color: 'var(--error)' }}
                                  >
                                    Rechazar
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="5" style={{ textAlign: 'right', fontWeight: 'bold' }}>
                  TOTALES (Mostrando {sortedData.length} de {totalItems}):
                </td>
                <td>{formatCurrency(totalCapital)}</td>
                <td colSpan="6"></td>
                <td>{formatCurrency(totalMora)}</td>
                <td colSpan="4"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {ccCuil && <ClientCCModal cuil={ccCuil} readOnly={isExternal} onClose={() => setCcCuil(null)} />}
      {editCredito && (
        <CreditEditEstadoModal
          creditoId={editCredito.id}
          currentEstado={editCredito.estado}
          documentosCount={editCredito.docsCount ?? null}
          tieneLegajoFirmado={editCredito.hasSignedDoc ?? null}
          initialTargetEstado={editCredito.initialTargetEstado ?? null}
          onClose={() => setEditCredito(null)}
          onSuccess={invalidateCreditosAndClientes}
        />
      )}
      {shiftVencimientosCredito && (
        <CreditShiftVencimientosModal
          credito={shiftVencimientosCredito}
          onClose={() => setShiftVencimientosCredito(null)}
          onSuccess={() => refetch()}
        />
      )}
      {viewHistorialCredito && (
        <CreditHistorialModal
          creditoId={viewHistorialCredito}
          onClose={() => setViewHistorialCredito(null)}
        />
      )}
      {viewTransfersCredito && (
        <TransfersModal
          creditoId={viewTransfersCredito}
          onClose={() => setViewTransfersCredito(null)}
        />
      )}
      {viewLegajoCredito && (
        <LegajoModal
          creditoId={viewLegajoCredito.id}
          creditoEstado={viewLegajoCredito.estado}
          readOnly={Boolean(viewLegajoCredito.readOnly)}
          allowUploadOnly={Boolean(viewLegajoCredito.allowUploadOnly)}
          onDocumentsChanged={() => {
            invalidateCreditosAndClientes();
          }}
          onClose={() => {
            setViewLegajoCredito(null);
            invalidateCreditosAndClientes();
          }}
        />
      )}
    </section>
  );
};

export default CreditListPage;
