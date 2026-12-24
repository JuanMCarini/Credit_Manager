import React, { useState, useCallback, useEffect, useMemo, Fragment } from 'react';
import axiosClient from '../api/axiosClient';
import { FileText, Users, Plus, CreditCard, PieChart } from 'lucide-react';
import ComprobanteModal from '../components/Finanzas/ComprobanteModal';
import ProveedorModal from '../components/Finanzas/ProveedorModal';
import CancelacionModal from '../components/Finanzas/CancelacionModal';
import DashboardComprobantesTab from '../components/Finanzas/DashboardComprobantesTab';
import PlanPagoForm from '../components/Finanzas/PlanPagoForm';
import CancelacionesListModal from '../components/Finanzas/CancelacionesListModal';
import { useTableFilters } from '../hooks/useTableFilters';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useAuthStore } from '../store/useAuthStore';
import { ROLES_FINANZAS_WRITE, hasWriteRole } from '../utils/roles';

const formatComprobanteNumero = (c) =>
  `${c.tipo_comprobante || ''} ${String(c.punto_venta ?? 0).padStart(4, '0')}-${String(c.numero_comprobante ?? 0).padStart(8, '0')}`.trim();

const getComprobanteEstado = (c) => {
  const saldo = Math.max(0, parseFloat(c.importe_total || 0) - parseFloat(c.importe_cancelado || 0));
  if (saldo <= 0.005) {
    return 'pagado';
  }
  let st = (c.estado || 'pendiente').toLowerCase();
  if (c.fecha_vencimiento) {
    const today = new Date();
    const venc = new Date(c.fecha_vencimiento + 'T00:00:00');
    today.setHours(0, 0, 0, 0);
    if (venc < today) {
      st = 'vencido';
    }
  }
  return st;
};

const ComprobantesPage = () => {
  const { user } = useAuthStore();
  const canWriteFinanzas = hasWriteRole(user, ROLES_FINANZAS_WRITE);
  const [activeTab, setActiveTab] = useState('resumen');

  const [comprobantes, setComprobantes] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [conceptos, setConceptos] = useState([]);
  const [planes, setPlanes] = useState([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  
  // Modals state
  const [isComprobanteModalOpen, setIsComprobanteModalOpen] = useState(false);
  const [isProveedorModalOpen, setIsProveedorModalOpen] = useState(false);
  const [isCancelacionModalOpen, setIsCancelacionModalOpen] = useState(false);
  const [isCancelacionesListModalOpen, setIsCancelacionesListModalOpen] = useState(false);
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [selectedComprobante, setSelectedComprobante] = useState(null);
  const [selectedProveedor, setSelectedProveedor] = useState(null);
  const [selectedPlan, setSelectedPlan] = useState(null);

  const [expandedPlanes, setExpandedPlanes] = useState({});

  const togglePlanExpand = (planId) => {
    setExpandedPlanes(prev => ({ ...prev, [planId]: !prev[planId] }));
  };

  const comprobantesColumns = useMemo(() => [
    { key: 'fecha_emision', label: 'Fecha Emisión', type: 'date', accessor: 'fecha_emision' },
    { key: 'fecha_vencimiento', label: 'Vencimiento', type: 'date', accessor: 'fecha_vencimiento' },
    { key: 'proveedor', label: 'Proveedor', type: 'list', accessor: (c) => c.proveedor?.razon_social },
    { key: 'numero', label: 'Comprobante', type: 'text', accessor: formatComprobanteNumero },
    { key: 'concepto', label: 'Concepto', type: 'list', accessor: (c) => c.concepto?.name },
    { key: 'importe_total', label: 'Total', type: 'number', accessor: 'importe_total' },
    {
      key: 'saldo',
      label: 'Saldo',
      type: 'number',
      accessor: (c) => Math.max(0, parseFloat(c.importe_total || 0) - parseFloat(c.importe_cancelado || 0)),
    },
    { key: 'estado_calc', label: 'Estado', type: 'list', accessor: (c) => getComprobanteEstado(c).toUpperCase() },
  ], []);

  const compFilters = useTableFilters(comprobantes, comprobantesColumns, {
    initialSort: { key: 'fecha_emision', direction: 'desc' },
    treatDashAsEmpty: true,
  });

  const proveedoresColumns = useMemo(() => [
    { key: 'id', label: 'ID', type: 'text', accessor: 'id' },
    { key: 'razon_social', label: 'Razón Social', type: 'text', accessor: 'razon_social' },
    { key: 'nro_documento', label: 'CUIT/Doc', type: 'text', accessor: 'nro_documento' },
    { key: 'categoria_impositiva', label: 'Categoría', type: 'list', accessor: 'categoria_impositiva' },
    { key: 'concepto', label: 'Concepto Predeterminado', type: 'list', accessor: (p) => p.concepto?.name },
  ], []);

  const provFilters = useTableFilters(proveedores, proveedoresColumns, {
    initialSort: { key: 'id', direction: 'asc' },
    treatDashAsEmpty: true,
  });

  const planesColumns = useMemo(() => [
    { key: 'id_origen', label: 'ID Origen', type: 'text', accessor: 'id_origen' },
    { key: 'fecha', label: 'Fecha', type: 'date', accessor: 'fecha' },
    {
      key: 'proveedor',
      label: 'Proveedor',
      type: 'list',
      accessor: (p) => p.proveedor?.razon_social || (p.proveedor_id ? String(p.proveedor_id) : null),
    },
    { key: 'capital', label: 'Capital', type: 'number', accessor: 'capital' },
    { key: 'anticipo', label: 'Anticipo', type: 'number', accessor: 'anticipo' },
    { key: 'plazo', label: 'Cuotas', type: 'number', accessor: 'plazo' },
    { key: 'valor_cuota', label: 'Valor Cuota', type: 'number', accessor: 'valor_cuota' },
    {
      key: 'tna',
      label: 'TNA',
      type: 'number',
      accessor: (p) => (p.tna !== null && p.tna !== undefined ? Number((Number(p.tna) * 100).toFixed(6)) : null),
    },
    {
      key: 'pendientes',
      label: 'Pendientes',
      type: 'number',
      accessor: (p) => (p.cuotas_pendientes ? p.cuotas_pendientes.length : 0),
    },
  ], []);

  const planFilters = useTableFilters(planes, planesColumns, {
    initialSort: { key: 'fecha', direction: 'desc' },
    treatDashAsEmpty: true,
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [resComp, resProv, resConceptos, resPlanes] = await Promise.all([
        axiosClient.get('/api/finanzas/comprobantes'),
        axiosClient.get('/api/finanzas/proveedores'),
        axiosClient.get('/api/finanzas/conceptos'),
        axiosClient.get('/api/finanzas/planes')
      ]);
      setComprobantes(resComp.data);
      setProveedores(resProv.data);
      setConceptos(resConceptos.data);
      setPlanes(resPlanes.data);
    } catch (err) {
      console.error(err);
      setError('Error al cargar los datos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const formatCurrency = (value) => {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency: 'ARS',
      minimumFractionDigits: 2
    }).format(value || 0);
  };

  const handleOpenComprobanteModal = (comp = null) => {
    setSelectedComprobante(comp);
    setIsComprobanteModalOpen(true);
  };

  const handleOpenProveedorModal = (prov = null) => {
    setSelectedProveedor(prov);
    setIsProveedorModalOpen(true);
  };

  const handleOpenPlanModal = (plan = null) => {
    setSelectedPlan(plan);
    setIsPlanModalOpen(true);
  };

  const handleOpenCancelacionModal = (comp) => {
    setSelectedComprobante(comp);
    setIsCancelacionModalOpen(true);
  };

  const handleOpenCancelacionesListModal = (comp) => {
    setSelectedComprobante(comp);
    setIsCancelacionesListModalOpen(true);
  };

  const handleDeleteComprobante = async (id) => {
    if (!window.confirm("¿Está seguro de eliminar este comprobante?")) return;
    try {
      await axiosClient.delete(`/api/finanzas/comprobantes/${id}`);
      fetchData();
    } catch (err) {
      alert("Error al eliminar el comprobante.");
    }
  };

  const handleDeleteProveedor = async (id) => {
    if (!window.confirm("¿Está seguro de eliminar este proveedor?")) return;
    try {
      await axiosClient.delete(`/api/finanzas/proveedores/${id}`);
      fetchData();
    } catch (err) {
      alert(err.response?.data?.detail || "Error al eliminar el proveedor.");
    }
  };

  const handleDeletePlan = async (id) => {
    if (!window.confirm("¿Está seguro de eliminar este plan de pago? Se eliminarán todas las cuotas asociadas.")) return;
    try {
      await axiosClient.delete(`/api/finanzas/planes/${id}`);
      fetchData();
    } catch (err) {
      alert(err.response?.data?.detail || "Error al eliminar el plan.");
    }
  };

  const handleDownloadPdf = async (filepath) => {
    if (!filepath) return;
    try {
      const normalized = filepath.replace(/\\/g, '/');
      const relativePath = normalized.includes('uploads/')
        ? normalized.split('uploads/')[1]
        : normalized.replace(/^\/+/, '');
      const response = await axiosClient.get(`/api/v1/uploads/${relativePath}`, {
        responseType: 'blob',
      });
      const contentType = response.headers['content-type'] || 'application/pdf';
      const blobUrl = window.URL.createObjectURL(new Blob([response.data], { type: contentType }));
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
    } catch (err) {
      alert(err.response?.data?.detail || "Error al abrir el comprobante.");
    }
  };

  return (
    <div className="page-container" style={{ padding: '24px', margin: '0 auto' }}>
      <header className="page-header" style={{ marginBottom: '32px' }}>
        <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '28px', fontWeight: 'bold' }}>
          <FileText size={32} color="var(--accent-primary)" />
          Gestión de Comprobantes
        </h1>
        <p className="page-description" style={{ color: 'var(--text-muted)', fontSize: '15px', marginTop: '8px' }}>
          Administre las facturas y comprobantes recibidos, así como el listado de proveedores.
        </p>
      </header>

      <div style={{ display: 'flex', gap: '16px', borderBottom: '1px solid var(--border-color)', marginBottom: '24px' }}>
        <button
          onClick={() => setActiveTab('resumen')}
          style={{
            padding: '12px 24px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'resumen' ? '3px solid var(--accent-primary)' : '3px solid transparent',
            color: activeTab === 'resumen' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'resumen' ? '600' : '400',
            cursor: 'pointer',
            fontSize: '16px',
            transition: 'all 0.2s',
            display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <PieChart size={18} />
          Resumen
        </button>
        <button
          onClick={() => setActiveTab('comprobantes')}
          style={{
            padding: '12px 24px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'comprobantes' ? '3px solid var(--accent-primary)' : '3px solid transparent',
            color: activeTab === 'comprobantes' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'comprobantes' ? '600' : '400',
            cursor: 'pointer',
            fontSize: '16px',
            transition: 'all 0.2s',
            display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <FileText size={18} />
          Comprobantes
        </button>
        <button
          onClick={() => setActiveTab('proveedores')}
          style={{
            padding: '12px 24px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'proveedores' ? '3px solid var(--accent-primary)' : '3px solid transparent',
            color: activeTab === 'proveedores' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'proveedores' ? '600' : '400',
            cursor: 'pointer',
            fontSize: '16px',
            transition: 'all 0.2s',
            display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <Users size={18} />
          Proveedores
        </button>
        <button
          onClick={() => setActiveTab('planes')}
          style={{
            padding: '12px 24px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'planes' ? '3px solid var(--accent-primary)' : '3px solid transparent',
            color: activeTab === 'planes' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'planes' ? '600' : '400',
            cursor: 'pointer',
            fontSize: '16px',
            transition: 'all 0.2s',
            display: 'flex', alignItems: 'center', gap: '8px'
          }}
        >
          <CreditCard size={18} />
          Planes de Pago
        </button>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{error}</div>}

      {activeTab === 'resumen' && (
        <DashboardComprobantesTab comprobantes={comprobantes} />
      )}

      {activeTab === 'comprobantes' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', margin: 0 }}>Listado de Comprobantes</h3>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={compFilters.activeFilterCount}
                onClear={compFilters.clearAllFilters}
              />
              {canWriteFinanzas && (
                <button className="btn btn-primary" onClick={() => handleOpenComprobanteModal()} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Plus size={18} /> Nuevo Comprobante
                </button>
              )}
            </div>
          </div>

          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  {comprobantesColumns.map(col => (
                    <th key={col.key} onClick={() => compFilters.toggleSort(col.key)} style={{ textAlign: 'center', cursor: 'pointer', verticalAlign: 'top' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '8px' }}>
                        <span>{col.label}</span>
                        <SortIcon columnKey={col.key} sortConfig={compFilters.sortConfig} />
                      </div>
                      <div onClick={e => e.stopPropagation()}>
                        {col.type === 'date' ? (
                          <ExcelDateFilter
                            availableDates={compFilters.availableOptions[col.key] || []}
                            selectedDates={compFilters.filters[col.key] || []}
                            onChange={val => compFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        ) : col.type === 'number' ? (
                          <ExcelNumberRangeFilter
                            selectedRange={compFilters.filters[col.key] || {}}
                            onChange={val => compFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        ) : col.type === 'text' ? (
                          <ExcelTextFilter
                            value={compFilters.filters[col.key] || ''}
                            onChange={val => compFilters.setFilter(col.key, val)}
                            placeholder={`Filtrar ${col.label}...`}
                            title={`Filtrar ${col.label}...`}
                            hasEmpty={compFilters.hasEmptyOptions[col.key]}
                          />
                        ) : (
                          <ExcelListFilter
                            availableOptions={compFilters.availableOptions[col.key] || []}
                            selectedOptions={compFilters.filters[col.key] || []}
                            onChange={val => compFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        )}
                      </div>
                    </th>
                  ))}
                  <th style={{ textAlign: 'center', verticalAlign: 'top' }}>PDF</th>
                  <th style={{ textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
                </tr>
              </thead>

              <tbody>
                {loading ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', padding: '20px' }}>Cargando...</td></tr>
                ) : compFilters.sortedData.length === 0 ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>No hay comprobantes cargados.</td></tr>
                ) : (
                  compFilters.sortedData.map(c => {
                    const displayEstado = getComprobanteEstado(c);

                    let rowStyle = {};
                    if (displayEstado === 'pagado') rowStyle = { backgroundColor: 'rgba(81, 207, 102, 0.05)' };
                    else if (displayEstado === 'vencido') rowStyle = { backgroundColor: 'rgba(255, 107, 107, 0.08)' };
                    else if (displayEstado === 'parcial') rowStyle = { backgroundColor: 'rgba(252, 196, 25, 0.05)' };

                    return (
                      <tr key={c.id} style={rowStyle}>
                        <td style={{ textAlign: 'center' }}>{c.fecha_emision}</td>
                        <td style={{ textAlign: 'center' }}>{c.fecha_vencimiento || '-'}</td>
                        <td>{c.proveedor?.razon_social}</td>
                        <td style={{ textAlign: 'center' }}>{formatComprobanteNumero(c)}</td>
                        <td>{c.concepto?.name || '-'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{formatCurrency(c.importe_total)}</td>
                        <td style={{ textAlign: 'right', color: 'var(--accent-primary)' }}>{formatCurrency(Math.max(0, parseFloat(c.importe_total) - parseFloat(c.importe_cancelado || 0)))}</td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`status-badge ${displayEstado === 'pagado' ? 'status-completed' : displayEstado === 'vencido' ? 'status-fallido' : displayEstado === 'parcial' ? 'status-active' : 'status-pendiente'}`}>
                            {displayEstado.toUpperCase()}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {c.archivo_pdf ? (
                            <button className="btn-secondary" onClick={() => handleDownloadPdf(c.archivo_pdf)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver PDF">
                              📥
                            </button>
                          ) : '-'}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            <button className="btn-secondary" onClick={() => handleOpenCancelacionesListModal(c)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Historial de Pagos">
                              📑
                            </button>
                            {canWriteFinanzas && displayEstado !== 'pagado' && (
                              <button className="btn-secondary" onClick={() => handleOpenCancelacionModal(c)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Registrar Pago">
                                💸
                              </button>
                            )}
                            {canWriteFinanzas && (
                              <>
                                <button className="btn-secondary" onClick={() => handleOpenComprobanteModal(c)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Editar">
                                  ✏️
                                </button>
                                <button className="btn-secondary" onClick={() => handleDeleteComprobante(c.id)} style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }} title="Eliminar">
                                  🗑️
                                </button>
                              </>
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

      {activeTab === 'proveedores' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', margin: 0 }}>Listado de Proveedores</h3>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={provFilters.activeFilterCount}
                onClear={provFilters.clearAllFilters}
              />
              {canWriteFinanzas && (
                <button className="btn btn-primary" onClick={() => handleOpenProveedorModal()} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Plus size={18} /> Nuevo Proveedor
                </button>
              )}
            </div>
          </div>

          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  {proveedoresColumns.map(col => (
                    <th key={col.key} onClick={() => provFilters.toggleSort(col.key)} style={{ textAlign: 'center', cursor: 'pointer', verticalAlign: 'top' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '8px' }}>
                        <span>{col.label}</span>
                        <SortIcon columnKey={col.key} sortConfig={provFilters.sortConfig} />
                      </div>
                      <div onClick={e => e.stopPropagation()}>
                        {col.type === 'text' ? (
                          <ExcelTextFilter
                            value={provFilters.filters[col.key] || ''}
                            onChange={val => provFilters.setFilter(col.key, val)}
                            placeholder={`Filtrar ${col.label}...`}
                            title={`Filtrar ${col.label}...`}
                            hasEmpty={provFilters.hasEmptyOptions[col.key]}
                          />
                        ) : (
                          <ExcelListFilter
                            availableOptions={provFilters.availableOptions[col.key] || []}
                            selectedOptions={provFilters.filters[col.key] || []}
                            onChange={val => provFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        )}
                      </div>
                    </th>
                  ))}
                  <th style={{ textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>Cargando...</td></tr>
                ) : provFilters.sortedData.length === 0 ? (
                  <tr><td colSpan="6" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>No hay proveedores cargados.</td></tr>
                ) : (
                  provFilters.sortedData.map(p => (
                    <tr key={p.id}>
                      <td style={{ textAlign: 'center' }}>{p.id}</td>
                      <td>{p.razon_social}</td>
                      <td style={{ textAlign: 'center' }}>{p.nro_documento}</td>
                      <td>{p.categoria_impositiva}</td>
                      <td>{p.concepto?.name || '-'}</td>
                      <td style={{ textAlign: 'center' }}>
                        {canWriteFinanzas && (
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            <button className="btn-secondary" onClick={() => handleOpenProveedorModal(p)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Editar">
                              ✏️
                            </button>
                            <button className="btn-secondary" onClick={() => handleDeleteProveedor(p.id)} style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }} title="Eliminar">
                              🗑️
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'planes' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', margin: 0 }}>Listado de Planes de Pago</h3>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={planFilters.activeFilterCount}
                onClear={planFilters.clearAllFilters}
              />
              {canWriteFinanzas && (
                <button className="btn btn-primary" onClick={() => handleOpenPlanModal()} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Plus size={18} /> Nuevo Plan
                </button>
              )}
            </div>
          </div>

          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  {planesColumns.map(col => (
                    <th key={col.key} onClick={() => planFilters.toggleSort(col.key)} style={{ textAlign: 'center', cursor: 'pointer', verticalAlign: 'top' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '8px' }}>
                        <span>{col.label}</span>
                        <SortIcon columnKey={col.key} sortConfig={planFilters.sortConfig} />
                      </div>
                      <div onClick={e => e.stopPropagation()}>
                        {col.type === 'date' ? (
                          <ExcelDateFilter
                            availableDates={planFilters.availableOptions[col.key] || []}
                            selectedDates={planFilters.filters[col.key] || []}
                            onChange={val => planFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        ) : col.type === 'number' ? (
                          <ExcelNumberRangeFilter
                            selectedRange={planFilters.filters[col.key] || {}}
                            onChange={val => planFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        ) : col.type === 'text' ? (
                          <ExcelTextFilter
                            value={planFilters.filters[col.key] || ''}
                            onChange={val => planFilters.setFilter(col.key, val)}
                            placeholder={`Filtrar ${col.label}...`}
                            title={`Filtrar ${col.label}...`}
                            hasEmpty={planFilters.hasEmptyOptions[col.key]}
                          />
                        ) : (
                          <ExcelListFilter
                            availableOptions={planFilters.availableOptions[col.key] || []}
                            selectedOptions={planFilters.filters[col.key] || []}
                            onChange={val => planFilters.setFilter(col.key, val)}
                            title={`Filtrar ${col.label}...`}
                          />
                        )}
                      </div>
                    </th>
                  ))}
                  <th style={{ textAlign: 'center', verticalAlign: 'top' }}>Acciones</th>
                </tr>
              </thead>

              <tbody>
                {loading ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', padding: '20px' }}>Cargando...</td></tr>
                ) : planFilters.sortedData.length === 0 ? (
                  <tr><td colSpan="10" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>No hay planes cargados.</td></tr>
                ) : (
                  planFilters.sortedData.map(p => (
                    <Fragment key={p.id}>
                      <tr>
                        <td style={{ textAlign: 'center' }}>{p.id_origen}</td>
                        <td style={{ textAlign: 'center' }}>{p.fecha}</td>
                        <td>{p.proveedor?.razon_social || p.proveedor_id}</td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{formatCurrency(p.capital)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(p.anticipo)}</td>
                        <td style={{ textAlign: 'center' }}>{p.plazo}</td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{formatCurrency(p.valor_cuota)}</td>
                        <td style={{ textAlign: 'center' }}>{(p.tna * 100).toFixed(2)}%</td>
                        <td style={{ textAlign: 'center' }}>
                          {p.cuotas_pendientes ? p.cuotas_pendientes.length : 0}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            {p.cuotas_pendientes && p.cuotas_pendientes.length > 0 && (
                              <button className="btn-secondary" onClick={() => togglePlanExpand(p.id)} style={{ padding: '4px 8px', fontSize: '14px' }} title={expandedPlanes[p.id] ? "Ocultar Cuotas" : "Ver Cuotas"}>
                                👁️
                              </button>
                            )}
                            {canWriteFinanzas && (
                              <>
                                <button className="btn-secondary" onClick={() => handleOpenPlanModal(p)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Editar">
                                  ✏️
                                </button>
                                <button className="btn-secondary" onClick={() => handleDeletePlan(p.id)} style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }} title="Eliminar">
                                  🗑️
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      {expandedPlanes[p.id] && p.cuotas_pendientes && p.cuotas_pendientes.length > 0 && (
                        <tr>
                          <td colSpan="10" style={{ padding: '10px 20px', backgroundColor: 'var(--bg-base)' }}>
                            <div style={{ padding: '10px', backgroundColor: 'var(--surface-color)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                              <h4 style={{ margin: '0 0 10px 0', fontSize: '14px', color: 'var(--text-primary)' }}>Cuotas Pendientes de Cancelar</h4>
                              <table className="data-table" style={{ width: '100%', fontSize: '13px' }}>
                                <thead>
                                  <tr>
                                    <th>Nro Comprobante</th>
                                    <th>Vencimiento</th>
                                    <th style={{ textAlign: 'right' }}>Importe Total</th>
                                    <th style={{ textAlign: 'right' }}>Cancelado</th>
                                    <th style={{ textAlign: 'right' }}>Saldo Restante</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {p.cuotas_pendientes.map(cuota => (
                                    <tr key={cuota.id}>
                                      <td>{cuota.numero_comprobante}</td>
                                      <td>{cuota.fecha_vencimiento}</td>
                                      <td style={{ textAlign: 'right' }}>{formatCurrency(cuota.importe_total)}</td>
                                      <td style={{ textAlign: 'right' }}>{formatCurrency(cuota.importe_cancelado)}</td>
                                      <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{formatCurrency(cuota.importe_total - cuota.importe_cancelado)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ComprobanteModal 
        isOpen={isComprobanteModalOpen} 
        onClose={() => setIsComprobanteModalOpen(false)} 
        comprobante={selectedComprobante} 
        proveedores={proveedores} 
        conceptos={conceptos}
        onSave={() => {
          setIsComprobanteModalOpen(false);
          fetchData();
        }} 
        onNewProveedor={() => setIsProveedorModalOpen(true)}
      />

      <ProveedorModal
        isOpen={isProveedorModalOpen}
        onClose={() => setIsProveedorModalOpen(false)}
        onSave={() => { setIsProveedorModalOpen(false); fetchData(); }}
        proveedor={selectedProveedor}
        conceptos={conceptos}
      />

      <CancelacionModal
        isOpen={isCancelacionModalOpen}
        onClose={() => setIsCancelacionModalOpen(false)}
        onSave={() => { setIsCancelacionModalOpen(false); fetchData(); }}
        comprobante={selectedComprobante}
      />

      <CancelacionesListModal
        isOpen={isCancelacionesListModalOpen}
        readOnly={!canWriteFinanzas}
        onClose={() => setIsCancelacionesListModalOpen(false)}
        onSave={() => { fetchData(); }}
        comprobante={selectedComprobante}
      />

      <PlanPagoForm
        isOpen={isPlanModalOpen}
        onClose={() => setIsPlanModalOpen(false)}
        proveedores={proveedores}
        conceptos={conceptos}
        editPlan={selectedPlan}
        onSave={() => { setIsPlanModalOpen(false); fetchData(); }}
      />
    </div>
  );
};

export default ComprobantesPage;
