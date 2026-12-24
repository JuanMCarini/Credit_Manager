import { useState, useEffect } from 'react';
import axiosClient from '../api/axiosClient';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import ExportExcelButton from '../components/ExportExcelButton';
import { getLocalDateISO } from '../utils/dates';
import { useAuthStore } from '../store/useAuthStore';
import { ROLES_LIQUIDACIONES_WRITE, hasWriteRole } from '../utils/roles';

const LIQUIDACIONES_COLUMNS = [
  { key: 'id', label: 'ID' },
  { key: 'proceso_id', label: 'Proceso ID' },
  { key: 'socio_comercial', label: 'Socio Comercial' },
  { key: 'cartera_id', label: 'Cartera ID' },
  { key: 'cuota_id', label: 'Cuota ID' },
  { key: 'cobranza_id', label: 'Cobranza ID' },
  { key: 'fecha_emision_cobranza', label: 'Fecha Emisión Cob.' },
  { key: 'tipo_liquidacion', label: 'Tipo' },
  { key: 'credito_id', label: 'ID Crédito' },
  { key: 'id_externo', label: 'ID Externo' },
  { key: 'nro_cuota', label: 'Nro. Cuota' },
  { key: 'fecha_vencimiento', label: 'Vencimiento' },
  { key: 'capital', label: 'Capital' },
  { key: 'interes', label: 'Interés' },
  { key: 'iva', label: 'IVA' },
  { key: 'importe_total', label: 'Total' },
  { key: 'fecha_pago', label: 'Fecha Pago' },
  { key: 'cancelada', label: 'Estado', format: (val, row) => (row.cancelada ? 'Cancelada' : 'Pendiente') }
];

const PROCESOS_LIQUIDACION_COLUMNS = [
  { key: 'ID', label: 'ID Proceso' },
  { key: 'Dueño', label: 'Dueño' },
  { key: 'Tipo', label: 'Tipo' },
  { key: 'Estado', label: 'Estado' },
  { key: 'Descripción', label: 'Descripción' },
  { key: 'Fecha Ejecución', label: 'Fecha Ejecución' }
];

const LIQUIDACIONES_FILTER_COLUMNS = [
  { key: 'id', type: 'number' },
  { key: 'proceso_id', type: 'list' },
  { key: 'socio_comercial', type: 'list' },
  { key: 'cartera_id', type: 'number' },
  { key: 'cuota_id', type: 'number' },
  { key: 'cobranza_id', type: 'number' },
  { key: 'fecha_emision_cobranza', type: 'date' },
  { key: 'tipo_liquidacion', type: 'list' },
  { key: 'credito_id', type: 'list' },
  { key: 'id_externo', type: 'list' },
  { key: 'nro_cuota', type: 'number' },
  { key: 'fecha_vencimiento', type: 'date' },
  { key: 'capital', type: 'number' },
  { key: 'interes', type: 'number' },
  { key: 'iva', type: 'number' },
  { key: 'importe_total', type: 'number' },
  { key: 'fecha_pago', type: 'date' },
  {
    key: 'cancelada',
    type: 'list',
    accessor: (row) => (row.cancelada ? 'Cancelada' : 'Pendiente'),
  },
];

const PROCESOS_FILTER_COLUMNS = [
  { key: 'ID', type: 'number' },
  {
    key: 'Dueño',
    type: 'list',
    accessor: (row) => row.Dueño || row.dueño || '-',
  },
  { key: 'Tipo', type: 'list' },
  { key: 'Estado', type: 'list' },
  { key: 'Descripción', type: 'text' },
  {
    key: 'Fecha Ejecución',
    type: 'date',
    accessor: (row) => row['Fecha Ejecución'],
  },
];

const PortfolioLiquidationsPage = () => {
  const { user } = useAuthStore();
  const canWriteLiquidaciones = hasWriteRole(user, ROLES_LIQUIDACIONES_WRITE);
  const [activeTab, setActiveTab] = useState('liquidaciones');
  const [liquidaciones, setLiquidaciones] = useState([]);
  const [procesos, setProcesos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingActions, setLoadingActions] = useState({});
  const [payModalLoading, setPayModalLoading] = useState(false);

  const [showPayModal, setShowPayModal] = useState(false);
  const [payModalData, setPayModalData] = useState({
    procesoId: null,
    hasRecurso: false,
    hasSinRecurso: false,
    amount: 0,
    fechaPago: getLocalDateISO()
  });
  const liqTable = useTableFilters(liquidaciones, LIQUIDACIONES_FILTER_COLUMNS, {
    treatDashAsEmpty: true,
  });
  const procTable = useTableFilters(procesos, PROCESOS_FILTER_COLUMNS, {
    treatDashAsEmpty: true,
  });

  const totalCapital = liqTable.filteredData.reduce((acc, curr) => acc + Number(curr.capital || 0), 0);
  const totalInteres = liqTable.filteredData.reduce((acc, curr) => acc + Number(curr.interes || 0), 0);
  const totalIva = liqTable.filteredData.reduce((acc, curr) => acc + Number(curr.iva || 0), 0);
  const totalImporte = liqTable.filteredData.reduce((acc, curr) => acc + Number(curr.importe_total || 0), 0);

  const formatMoney = (amount) => {
    return '$ ' + new Intl.NumberFormat('es-AR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number(amount));
  };


  const fetchLiquidacionesYProcesos = async () => {
    setLoading(true);
    try {
      const [resLiq, resProc] = await Promise.all([
        axiosClient.get(`/api/v1/liquidaciones?t=${new Date().getTime()}`),
        axiosClient.get(`/api/v1/procesos?t=${new Date().getTime()}`)
      ]);
      const liquidacionesData = resLiq.data || [];
      setLiquidaciones(liquidacionesData);

      // Build fallback map for owners from liquidaciones data
      const processOwnersMap = {};
      liquidacionesData.forEach(l => {
        if (l.proceso_id && l.socio_comercial) {
          if (!processOwnersMap[l.proceso_id]) {
            processOwnersMap[l.proceso_id] = new Set();
          }
          processOwnersMap[l.proceso_id].add(l.socio_comercial);
        }
      });

      const mappedProcesos = (resProc.data || [])
        .filter(p => String(p.Tipo).startsWith('LIQUIDACIONES_'))
        .map(p => {
          const ownersFromLiq = processOwnersMap[p.ID]
            ? Array.from(processOwnersMap[p.ID]).sort().join(', ')
            : null;
          const dueño = (p.Dueño && p.Dueño !== '-')
            ? p.Dueño
            : (p.dueño && p.dueño !== '-' ? p.dueño : (ownersFromLiq || '-'));
          return {
            ...p,
            Dueño: dueño,
            dueño: dueño
          };
        });

      setProcesos(mappedProcesos);
    } catch (error) {
      alert("Error cargando datos: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteProceso = async (procesoId) => {
    if (!window.confirm("¿Estás seguro de que deseas eliminar este proceso? Esto borrará todas las liquidaciones asociadas y no se puede deshacer.")) {
      return;
    }
    setLoadingActions(prev => ({ ...prev, [`delete-${procesoId}`]: true }));
    try {
      await axiosClient.delete(`/api/v1/procesos/${procesoId}`);
      alert("Proceso eliminado con éxito.");
      fetchLiquidacionesYProcesos();
    } catch (error) {
      alert("Error al eliminar proceso: " + (error.response?.data?.detail || error.message));
    } finally {
      setLoadingActions(prev => ({ ...prev, [`delete-${procesoId}`]: false }));
    }
  };

  const handlePayProceso = (procesoId) => {
    const liqsProceso = liquidaciones.filter(l => l.proceso_id === procesoId && !l.cancelada);
    const hasRecurso = liqsProceso.some(l => l.tipo_liquidacion === 'RECURSO');
    const hasSinRecurso = liqsProceso.some(l => l.tipo_liquidacion !== 'RECURSO');

    if (!hasRecurso && !hasSinRecurso) {
      alert("No hay liquidaciones pendientes en este proceso.");
      return;
    }

    setPayModalData({
      procesoId,
      hasRecurso,
      hasSinRecurso,
      amount: 0,
      fechaPago: getLocalDateISO()
    });
    setShowPayModal(true);
  };

  const submitPayProceso = async () => {
    const { procesoId, amount, fechaPago } = payModalData;
    
    if (isNaN(amount) || amount < 0) {
      alert("Monto inválido.");
      return;
    }
    if (!fechaPago) {
      alert("Ingrese la fecha de pago.");
      return;
    }

    setPayModalLoading(true);
    try {
      const response = await axiosClient.post(`/api/v1/procesos/${procesoId}/liquidaciones/pagar`, {
        monto: Number(amount),
        fecha_pago: fechaPago
      });
      alert(response.data.message || "Pago registrado con éxito.");
      setShowPayModal(false);
      fetchLiquidacionesYProcesos();
    } catch (error) {
      alert("Error al registrar pago: " + (error.response?.data?.detail || error.message));
    } finally {
      setPayModalLoading(false);
    }
  };

  const handleRevertPayment = async (procesoId) => {
    if (!window.confirm("¿Está seguro de que desea revertir el pago de este proceso? Las liquidaciones volverán a estado pendiente y las cuotas asociadas recuperarán su estado anterior.")) {
      return;
    }
    setLoadingActions(prev => ({ ...prev, [`revert-${procesoId}`]: true }));
    try {
      const response = await axiosClient.post(`/api/v1/procesos/${procesoId}/liquidaciones/revertir-pago`);
      alert(response.data.message || "Pago revertido con éxito.");
      fetchLiquidacionesYProcesos();
    } catch (error) {
      alert("Error al revertir pago: " + (error.response?.data?.detail || error.message));
    } finally {
      setLoadingActions(prev => ({ ...prev, [`revert-${procesoId}`]: false }));
    }
  };

  useEffect(() => {
    fetchLiquidacionesYProcesos();
  }, []);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>Liquidaciones de Cartera</h2>
          <p>Listado de liquidaciones y rendiciones asociadas a las carteras de crédito.</p>
        </div>
        <div style={{ display: 'flex', gap: '12px', marginBottom: '8px' }}>
          <button className="btn-secondary" onClick={fetchLiquidacionesYProcesos} disabled={loading} style={{ height: 'fit-content', width: 'fit-content', paddingLeft: '24px', paddingRight: '24px' }}>
            {loading ? 'Actualizando...' : 'Actualizar Datos'}
          </button>
          {activeTab === 'liquidaciones' && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={liqTable.activeFilterCount}
                onClear={liqTable.clearAllFilters}
              />
              <ExportExcelButton 
                data={liquidaciones} 
                filteredData={liqTable.sortedData} 
                filename="liquidaciones_cartera_export" 
                columns={LIQUIDACIONES_COLUMNS}
              />
            </div>
          )}
          {activeTab === 'procesos' && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={procTable.activeFilterCount}
                onClear={procTable.clearAllFilters}
              />
              <ExportExcelButton 
                data={procesos} 
                filteredData={procTable.sortedData} 
                filename="procesos_liquidaciones_export" 
                columns={PROCESOS_LIQUIDACION_COLUMNS}
              />
            </div>
          )}
        </div>
      </header>

      <div className="tabs-container">
        <button className={`tab-button ${activeTab === 'liquidaciones' ? 'active' : ''}`} onClick={() => setActiveTab('liquidaciones')}>Liquidaciones</button>
        <button className={`tab-button ${activeTab === 'procesos' ? 'active' : ''}`} onClick={() => setActiveTab('procesos')}>Procesos de Liquidaciones</button>
      </div>

      <div className="glass-panel" style={{ overflowX: 'auto', maxHeight: 'calc(100vh - 240px)', overflowY: 'auto' }}>
        {activeTab === 'liquidaciones' ? (
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ minWidth: '85px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('id')}>
                  ID <SortIcon columnKey="id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.id || {}}
                      onChange={(val) => liqTable.setFilter('id', val)}
                      title="Filtrar ID..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('proceso_id')}>
                  Proceso ID <SortIcon columnKey="proceso_id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={liqTable.availableOptions.proceso_id || []}
                      selectedOptions={liqTable.filters.proceso_id || []}
                      onChange={(val) => liqTable.setFilter('proceso_id', val)}
                      title="Filtrar Procesos..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('socio_comercial')}>
                  Socio Comercial <SortIcon columnKey="socio_comercial" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={liqTable.availableOptions.socio_comercial || []}
                      selectedOptions={liqTable.filters.socio_comercial || []}
                      onChange={(val) => liqTable.setFilter('socio_comercial', val)}
                      title="Filtrar Socios..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('cartera_id')}>
                  Cartera ID <SortIcon columnKey="cartera_id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.cartera_id || {}}
                      onChange={(val) => liqTable.setFilter('cartera_id', val)}
                      title="Filtrar Cartera ID..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('cuota_id')}>
                  Cuota ID <SortIcon columnKey="cuota_id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.cuota_id || {}}
                      onChange={(val) => liqTable.setFilter('cuota_id', val)}
                      title="Filtrar Cuota ID..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('cobranza_id')}>
                  Cobranza ID <SortIcon columnKey="cobranza_id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.cobranza_id || {}}
                      onChange={(val) => liqTable.setFilter('cobranza_id', val)}
                      title="Filtrar Cobranza ID..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '130px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('fecha_emision_cobranza')}>
                  Fecha Emisión Cob. <SortIcon columnKey="fecha_emision_cobranza" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter 
                      availableDates={liqTable.availableOptions.fecha_emision_cobranza || []}
                      selectedDates={liqTable.filters.fecha_emision_cobranza || []}
                      onChange={(dates) => liqTable.setFilter('fecha_emision_cobranza', dates)}
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('tipo_liquidacion')}>
                  Tipo <SortIcon columnKey="tipo_liquidacion" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={liqTable.availableOptions.tipo_liquidacion || []}
                      selectedOptions={liqTable.filters.tipo_liquidacion || []}
                      onChange={(val) => liqTable.setFilter('tipo_liquidacion', val)}
                      title="Filtrar Tipos..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('credito_id')}>
                  ID Crédito <SortIcon columnKey="credito_id" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={liqTable.availableOptions.credito_id || []}
                      selectedOptions={liqTable.filters.credito_id || []}
                      onChange={(val) => liqTable.setFilter('credito_id', val)}
                      title="Filtrar IDs..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('id_externo')}>
                  ID Externo <SortIcon columnKey="id_externo" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={liqTable.availableOptions.id_externo || []}
                      selectedOptions={liqTable.filters.id_externo || []}
                      onChange={(val) => liqTable.setFilter('id_externo', val)}
                      title="Filtrar Ext..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('nro_cuota')}>
                  Nro. Cuota <SortIcon columnKey="nro_cuota" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.nro_cuota || {}}
                      onChange={(val) => liqTable.setFilter('nro_cuota', val)}
                      title="Filtrar Cuota..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('fecha_vencimiento')}>
                  Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter 
                      availableDates={liqTable.availableOptions.fecha_vencimiento || []}
                      selectedDates={liqTable.filters.fecha_vencimiento || []}
                      onChange={(dates) => liqTable.setFilter('fecha_vencimiento', dates)}
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('capital')}>
                  Capital <SortIcon columnKey="capital" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.capital || {}}
                      onChange={(val) => liqTable.setFilter('capital', val)}
                      title="Filtrar Capital..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('interes')}>
                  Interés <SortIcon columnKey="interes" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.interes || {}}
                      onChange={(val) => liqTable.setFilter('interes', val)}
                      title="Filtrar Interés..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('iva')}>
                  IVA <SortIcon columnKey="iva" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.iva || {}}
                      onChange={(val) => liqTable.setFilter('iva', val)}
                      title="Filtrar IVA..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('importe_total')}>
                  Total <SortIcon columnKey="importe_total" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={liqTable.filters.importe_total || {}}
                      onChange={(val) => liqTable.setFilter('importe_total', val)}
                      title="Filtrar Total..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('fecha_pago')}>
                  Fecha Pago <SortIcon columnKey="fecha_pago" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter 
                      availableDates={liqTable.availableOptions.fecha_pago || []}
                      selectedDates={liqTable.filters.fecha_pago || []}
                      onChange={(dates) => liqTable.setFilter('fecha_pago', dates)}
                    />
                  </div>
                </th>
                <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => liqTable.toggleSort('cancelada')}>
                  Estado <SortIcon columnKey="cancelada" sortConfig={liqTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={liqTable.availableOptions.cancelada || []}
                      selectedOptions={liqTable.filters.cancelada || []}
                      onChange={(val) => liqTable.setFilter('cancelada', val)}
                      title="Filtrar Estado..."
                    />
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {liqTable.sortedData.length === 0 ? (
                <tr><td colSpan="18" className="text-center empty-state">{loading ? "Cargando..." : "No hay liquidaciones."}</td></tr>
              ) : (
                liqTable.sortedData.map(l => (
                  <tr key={l.id}>
                    <td>{l.id}</td>
                    <td>{l.proceso_id || '-'}</td>
                    <td>{l.socio_comercial || '-'}</td>
                    <td>{l.cartera_id}</td>
                    <td>{l.cuota_id}</td>
                    <td>{l.cobranza_id || '-'}</td>
                    <td>{l.fecha_emision_cobranza || '-'}</td>
                    <td>{l.tipo_liquidacion}</td>
                    <td>{l.credito_id || '-'}</td>
                    <td>{l.id_externo || '-'}</td>
                    <td>{l.nro_cuota || '-'}</td>
                    <td>{l.fecha_vencimiento || '-'}</td>
                    <td>${Number(l.capital).toFixed(2)}</td>
                    <td>${Number(l.interes).toFixed(2)}</td>
                    <td>${Number(l.iva).toFixed(2)}</td>
                    <td>${Number(l.importe_total).toFixed(2)}</td>
                    <td>{l.fecha_pago || '-'}</td>
                    <td>
                      <span className={`status-badge status-${l.cancelada ? 'vendida' : 'pendiente'}`}>
                        {l.cancelada ? 'Cancelada' : 'Pendiente'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="12" style={{ textAlign: 'right', fontWeight: 'bold' }}>Totales Filtrados:</td>
                <td style={{ fontWeight: 'bold' }}>{formatMoney(totalCapital)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatMoney(totalInteres)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatMoney(totalIva)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatMoney(totalImporte)}</td>
                <td colSpan="2"></td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('ID')}>
                  ID Proceso <SortIcon columnKey="ID" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelNumberRangeFilter
                      selectedRange={procTable.filters.ID || {}}
                      onChange={(val) => procTable.setFilter('ID', val)}
                      title="Filtrar ID..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('Dueño')}>
                  Dueño <SortIcon columnKey="Dueño" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={procTable.availableOptions['Dueño'] || []}
                      selectedOptions={procTable.filters['Dueño'] || []}
                      onChange={(val) => procTable.setFilter('Dueño', val)}
                      title="Filtrar Dueños..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('Tipo')}>
                  Tipo <SortIcon columnKey="Tipo" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={procTable.availableOptions.Tipo || []}
                      selectedOptions={procTable.filters.Tipo || []}
                      onChange={(val) => procTable.setFilter('Tipo', val)}
                      title="Filtrar Tipo..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('Estado')}>
                  Estado <SortIcon columnKey="Estado" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelListFilter
                      availableOptions={procTable.availableOptions.Estado || []}
                      selectedOptions={procTable.filters.Estado || []}
                      onChange={(val) => procTable.setFilter('Estado', val)}
                      title="Filtrar Estado..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '180px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('Descripción')}>
                  Descripción <SortIcon columnKey="Descripción" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelTextFilter
                      value={procTable.filters['Descripción'] || ''}
                      onChange={(val) => procTable.setFilter('Descripción', val)}
                      hasEmpty={procTable.hasEmptyOptions['Descripción']}
                      title="Filtrar Descripción..."
                    />
                  </div>
                </th>
                <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => procTable.toggleSort('Fecha Ejecución')}>
                  Fecha Ejecución <SortIcon columnKey="Fecha Ejecución" sortConfig={procTable.sortConfig} />
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExcelDateFilter
                      availableDates={procTable.availableOptions['Fecha Ejecución'] || []}
                      selectedDates={procTable.filters['Fecha Ejecución'] || []}
                      onChange={(dates) => procTable.setFilter('Fecha Ejecución', dates)}
                    />
                  </div>
                </th>
                <th style={{ width: '80px', textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {procTable.sortedData.length === 0 ? (
                <tr><td colSpan="7" className="text-center empty-state">{loading ? "Cargando..." : "No hay procesos de liquidación."}</td></tr>
              ) : (
                procTable.sortedData.map(p => (
                  <tr key={p.ID}>
                    <td>{p.ID}</td>
                    <td><strong>{p.Dueño || p.dueño || '-'}</strong></td>
                    <td>{p.Tipo}</td>
                    <td>
                      <span className={`status-badge status-${(p.Estado || '').toLowerCase()}`}>
                        {p.Estado}
                      </span>
                    </td>
                    <td>{p.Descripción}</td>
                    <td>{p['Fecha Ejecución'] && p['Fecha Ejecución'] !== '-' ? new Date(p['Fecha Ejecución']).toLocaleString() : '-'}</td>
                    <td style={{ textAlign: 'center', display: 'flex', justifyContent: 'center', gap: '8px' }}>
                      <button 
                        className="btn-secondary" 
                        title="Ver Liquidaciones"
                        onClick={() => {
                          liqTable.clearAllFilters();
                          liqTable.setFilter('proceso_id', [String(p.ID)]);
                          setActiveTab('liquidaciones');
                        }}
                        style={{ padding: '4px 8px', fontSize: '14px' }}
                      >
                        👁️
                      </button>
                      {canWriteLiquidaciones && (
                        p.Estado !== 'COMPLETADO' ? (
                          <>
                            <button 
                              className="btn-secondary" 
                              title="Ingresar Pago"
                              onClick={() => handlePayProceso(p.ID)}
                              style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--accent-primary)' }}
                            >
                              💲
                            </button>
                            <button 
                              className="btn-secondary" 
                              title="Eliminar Proceso"
                              onClick={() => handleDeleteProceso(p.ID)}
                              style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }}
                              disabled={loadingActions[`delete-${p.ID}`]}
                            >
                              {loadingActions[`delete-${p.ID}`] ? '⏳' : '🗑️'}
                            </button>
                          </>
                        ) : (
                          <button 
                            className="btn-secondary" 
                            title="Revertir Pago"
                            onClick={() => handleRevertPayment(p.ID)}
                            style={{ padding: '4px 8px', fontSize: '14px', color: '#f59e0b' }}
                            disabled={loadingActions[`revert-${p.ID}`]}
                          >
                            {loadingActions[`revert-${p.ID}`] ? '⏳' : '↩️'}
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
      {showPayModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 2000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
          backdropFilter: 'blur(5px)'
        }}>
          <div className="glass-panel" style={{
            width: '100%', maxWidth: '400px', position: 'relative', padding: '24px'
          }}>
            <button onClick={() => setShowPayModal(false)} className="btn-secondary" style={{
              position: 'absolute', top: '16px', right: '16px', padding: '4px 12px'
            }}>X</button>
            <h3 style={{ marginBottom: '24px', fontFamily: 'var(--font-heading)' }}>Ingresar Pago</h3>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {payModalData.hasRecurso ? (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Monto a Pagar (0 para usar anticipos)</label>
                  <input 
                    type="number" 
                    min="0"
                    step="0.01"
                    className="input-field"
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'white' }}
                    value={payModalData.amount}
                    onChange={(e) => setPayModalData({...payModalData, amount: e.target.value})}
                  />
                </div>
              ) : (
                <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                  Confirmar el pago de las liquidaciones SIN RECURSO del proceso.
                </p>
              )}
              
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Fecha de Pago</label>
                <input 
                  type="date" 
                  className="input-field"
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'white' }}
                  value={payModalData.fechaPago}
                  onChange={(e) => setPayModalData({...payModalData, fechaPago: e.target.value})}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '16px' }}>
                <button className="btn-secondary" onClick={() => setShowPayModal(false)} disabled={payModalLoading}>Cancelar</button>
                <button className="btn-primary" onClick={submitPayProceso} style={{ width: 'auto' }} disabled={payModalLoading}>
                  {payModalLoading ? '⏳ Procesando...' : 'Aceptar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default PortfolioLiquidationsPage;
