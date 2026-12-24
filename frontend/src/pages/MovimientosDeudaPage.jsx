import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axiosClient from '../api/axiosClient';
import { Plus, X } from 'lucide-react';
import { useTableFilters } from '../hooks/useTableFilters';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import ExportExcelButton from '../components/ExportExcelButton';
import { MOVIMIENTOS_DEUDA_EXPORT_COLUMNS, getMontoMultiplier } from '../utils/inversoresExcelColumns';
import { normalizeDateToISO } from '../utils/tableFilterUtils';
import CurrencyInput from '../components/CurrencyInput';
import { useAuthStore } from '../store/useAuthStore';
import { getLocalDateISO, parseLocalDate } from '../utils/dates';
import { ROLES_INVERSORES_WRITE, hasWriteRole } from '../utils/roles';

const MovimientosDeudaPage = () => {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isAuditor = !hasWriteRole(user, ROLES_INVERSORES_WRITE);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMovimiento, setEditingMovimiento] = useState(null);
  const [viewTitularesMovimiento, setViewTitularesMovimiento] = useState(null);

  // Fetch Movimientos
  const { data, isLoading } = useQuery({
    queryKey: ['movimientos-deuda'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/inversores/movimientos', { params: { limit: 1000 } });
      return res.data;
    }
  });

  const movimientos = data?.items || [];

  const columns = useMemo(() => [
    { key: 'id', label: 'ID', type: 'list', accessor: 'id' },
    {
      key: 'fecha',
      label: 'Fecha',
      type: 'date',
      accessor: (m) => (m.fecha ? normalizeDateToISO(parseLocalDate(m.fecha)) || m.fecha : null),
    },
    {
      key: 'cuenta',
      label: 'Cuenta (Externa)',
      type: 'list',
      accessor: (m) => (m.cuenta_externo ? `${m.cuenta_externo} (ID ${m.id_cuenta_comitente})` : `ID ${m.id_cuenta_comitente}`),
    },
    {
      key: 'serie',
      label: 'Serie',
      type: 'list',
      accessor: (m) =>
        m.tipo_movimiento === 'Renovación rescate' && m.id_serie_destino
          ? `${m.serie_name || `ID ${m.id_serie}`} ➔ ${m.serie_destino_name || `ID ${m.id_serie_destino}`}`
          : m.serie_name || `ID ${m.id_serie}`,
    },
    { key: 'tipo', label: 'Tipo de Movimiento', type: 'list', accessor: 'tipo_movimiento' },
    {
      key: 'monto',
      label: 'Monto',
      type: 'number',
      accessor: (m) => Number(m.monto) * getMontoMultiplier(m.tipo_movimiento),
    },
  ], []);

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    sortedData: filteredMovimientos,
    sortConfig,
    toggleSort,
  } = useTableFilters(movimientos, columns, { treatDashAsEmpty: true });

  // Add Mutation
  const addMutation = useMutation({
    mutationFn: async (nuevoMovimiento) => {
      const res = await axiosClient.post('/api/v1/inversores/movimientos', nuevoMovimiento);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['movimientos-deuda'] });
      setShowAddModal(false);
      alert('Movimiento registrado con éxito');
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al registrar el movimiento');
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      const res = await axiosClient.put(`/api/v1/inversores/movimientos/${id}`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['movimientos-deuda'] });
      setShowAddModal(false);
      setEditingMovimiento(null);
      alert('Movimiento actualizado con éxito');
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al actualizar el movimiento');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      const res = await axiosClient.delete(`/api/v1/inversores/movimientos/${id}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['movimientos-deuda'] });
      alert('Movimiento eliminado con éxito');
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al eliminar el movimiento');
    }
  });

  const handleDelete = (id) => {
    if (window.confirm('¿Está seguro de eliminar este movimiento?')) {
      deleteMutation.mutate(id);
    }
  };

  const handleEdit = (m) => {
    setEditingMovimiento(m);
    setShowAddModal(true);
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(amount);
  };

  const getTipoBadge = (tipo) => {
    switch (tipo) {
      case 'Suscripción':
      case 'Renovación suscripción':
        return <span className="status-badge status-activo">{tipo}</span>;
      case 'Rescate':
      case 'Renovación rescate':
      case 'Retiro de intereses':
        return <span className="status-badge status-inactivo" style={{ background: 'var(--error)' }}>{tipo}</span>;
      case 'Vencimiento':
        return <span className="status-badge" style={{ background: 'var(--text-secondary)' }}>{tipo}</span>;
      default: return <span className="status-badge">{tipo}</span>;
    }
  };

  // getMontoMultiplier moved up

  const subtotal = filteredMovimientos.reduce((acc, m) => acc + (m.monto * getMontoMultiplier(m.tipo_movimiento)), 0);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>Movimientos de Deuda</h2>
          <p>Gestione suscripciones, rescates y vencimientos de las cuentas comitentes.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <ClearFiltersButton
            activeCount={activeFilterCount}
            onClear={clearAllFilters}
          />
          <ExportExcelButton
            data={movimientos}
            filteredData={filteredMovimientos}
            filename="movimientos_deuda_export"
            columns={MOVIMIENTOS_DEUDA_EXPORT_COLUMNS}
          />
          {!isAuditor && (
            <button className="btn-primary" onClick={() => setShowAddModal(true)} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Plus size={16} /> Registrar Movimiento
            </button>
          )}
        </div>
      </header>

      <div className="results-container glass-panel">
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                {columns.map(col => (
                  <th key={col.key} onClick={() => toggleSort(col.key)} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <span>{col.label}</span>
                      <SortIcon columnKey={col.key} sortConfig={sortConfig} />
                    </div>
                    <div onClick={e => e.stopPropagation()}>
                      {col.type === 'number' ? (
                        <ExcelNumberRangeFilter
                          selectedRange={filters[col.key]}
                          onChange={(range) => setFilter(col.key, range)}
                          title={`Filtrar ${col.label}`}
                        />
                      ) : col.type === 'date' ? (
                        <ExcelDateFilter
                          availableDates={availableOptions[col.key] || []}
                          selectedDates={filters[col.key] || []}
                          onChange={(selected) => setFilter(col.key, selected)}
                          title={`Filtrar ${col.label}`}
                        />
                      ) : (
                        <ExcelListFilter
                          availableOptions={availableOptions[col.key] || []}
                          selectedOptions={filters[col.key] || []}
                          onChange={(selected) => setFilter(col.key, selected)}
                          title={`Filtrar ${col.label}`}
                        />
                      )}
                    </div>
                  </th>
                ))}
                <th style={{ verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan="7" style={{ textAlign: 'center', padding: '20px' }}>Cargando...</td></tr>
              ) : filteredMovimientos.length === 0 ? (
                <tr><td colSpan="7" style={{ textAlign: 'center', padding: '20px' }}>No se registraron movimientos.</td></tr>
              ) : (
                filteredMovimientos.map(m => (
                  <tr key={m.id}>
                    <td>{m.id}</td>
                    <td>{parseLocalDate(m.fecha).toLocaleDateString()}</td>
                    <td>{m.cuenta_externo ? `${m.cuenta_externo} (ID ${m.id_cuenta_comitente})` : `ID ${m.id_cuenta_comitente}`}</td>
                    <td>
                      {m.tipo_movimiento === 'Renovación rescate' && m.id_serie_destino
                        ? `${m.serie_name || `ID ${m.id_serie}`} ➔ ${m.serie_destino_name || `ID ${m.id_serie_destino}`}`
                        : m.serie_name || `ID ${m.id_serie}`}
                    </td>
                    <td>{getTipoBadge(m.tipo_movimiento)}</td>
                    <td style={{ fontWeight: 'bold' }}>{formatCurrency(m.monto * getMontoMultiplier(m.tipo_movimiento))}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'nowrap', alignItems: 'center' }}>
                        {m.observaciones && (
                          <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '14px' }} onClick={() => alert(`Observación:\n\n${m.observaciones}`)} title="Ver Observación">💬</button>
                        )}
                        <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '14px' }} onClick={() => setViewTitularesMovimiento(m)} title="Ver Inversores">👥</button>
                        {!isAuditor && (
                          <>
                            <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '14px' }} onClick={() => handleEdit(m)} title="Editar">✏️</button>
                            <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }} onClick={() => handleDelete(m.id)} title="Eliminar">🗑️</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="5" style={{ textAlign: 'right', fontWeight: 'bold' }}>
                  Total Movimientos: {filteredMovimientos.length} | Subtotal:
                </td>
                <td style={{ fontWeight: 'bold', color: subtotal >= 0 ? 'var(--accent-primary)' : 'var(--error)' }}>
                  {formatCurrency(subtotal)}
                </td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {showAddModal && (
        <AddMovimientoModal
          initialData={editingMovimiento}
          onClose={() => {
            setShowAddModal(false);
            setEditingMovimiento(null);
          }}
          onSubmit={(data) => {
            if (editingMovimiento) {
              updateMutation.mutate({ id: editingMovimiento.id, data });
            } else {
              addMutation.mutate(data);
            }
          }}
          isLoading={addMutation.isPending || updateMutation.isPending}
        />
      )}

      {viewTitularesMovimiento && (
        <div className="modal-overlay" style={{ animation: 'fadeIn 0.2s ease' }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '600px', width: '90%' }}>
            <button onClick={() => setViewTitularesMovimiento(null)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
              <X size={20} />
            </button>
            <h3 style={{ marginTop: 0, marginBottom: '20px' }}>Inversores del Movimiento #{viewTitularesMovimiento.id}</h3>
            <p style={{ marginBottom: '16px', color: 'var(--text-secondary)' }}>
              Cuenta Externa: {viewTitularesMovimiento.cuenta_externo || 'N/A'} (Interno: {viewTitularesMovimiento.id_cuenta_comitente})
            </p>

            {viewTitularesMovimiento.titulares && viewTitularesMovimiento.titulares.length > 0 ? (
              <table className="data-table" style={{ marginTop: '0' }}>
                <thead>
                  <tr>
                    <th>Orden</th>
                    <th>Razón Social</th>
                    <th>CUIT</th>
                  </tr>
                </thead>
                <tbody>
                  {viewTitularesMovimiento.titulares.map((t, idx) => (
                    <tr key={idx}>
                      <td>{t.orden}</td>
                      <td>{t.inversor_razon_social}</td>
                      <td>{t.inversor_cuit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="empty-state" style={{ padding: '20px', textAlign: 'center' }}>
                No hay inversores asociados a esta cuenta.
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: '24px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn-primary" onClick={() => setViewTitularesMovimiento(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

// Modal Component
const AddMovimientoModal = ({ initialData, onClose, onSubmit, isLoading }) => {
  const [formData, setFormData] = useState({
    id_cuenta_comitente: initialData?.id_cuenta_comitente || '',
    id_serie: initialData?.id_serie || '',
    id_serie_destino: initialData?.id_serie_destino || '',
    fecha: initialData?.fecha ? String(initialData.fecha).split('T')[0] : getLocalDateISO(),
    monto: initialData?.monto || '',
    tipo_movimiento: initialData?.tipo_movimiento || 'Suscripción',
    observaciones: initialData?.observaciones || ''
  });

  // Fetch Cuentas
  const { data: cuentasData } = useQuery({
    queryKey: ['cuentas-list'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/inversores/cuentas', { params: { limit: 1000 } });
      return res.data.items || [];
    }
  });

  // Fetch Series
  const { data: seriesData } = useQuery({
    queryKey: ['series-list'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/inversores/series', { params: { limit: 1000 } });
      return res.data.items || [];
    }
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    const data = {
      id_cuenta_comitente: parseInt(formData.id_cuenta_comitente),
      id_serie: parseInt(formData.id_serie),
      fecha: formData.fecha,
      monto: parseFloat(formData.monto),
      tipo_movimiento: formData.tipo_movimiento,
      observaciones: formData.observaciones || null
    };
    if ((formData.tipo_movimiento === 'Renovación suscripción' || formData.tipo_movimiento === 'Renovación rescate') && formData.id_serie_destino) {
      data.id_serie_destino = parseInt(formData.id_serie_destino);
    }
    onSubmit(data);
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', justifyContent: 'center', alignItems: 'center'
    }}>
      <div className="glass-panel" style={{ width: '500px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <X size={20} />
        </button>
        <h3 style={{ marginTop: 0, marginBottom: '20px' }}>{initialData ? 'Editar Movimiento' : 'Registrar Movimiento'}</h3>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

          <div className="form-group">
            <label>Cuenta Comitente *</label>
            <select
              required
              value={formData.id_cuenta_comitente}
              onChange={(e) => setFormData({ ...formData, id_cuenta_comitente: e.target.value })}
              style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)' }}
            >
              <option value="">-- Seleccionar Cuenta --</option>
              {cuentasData?.map(cta => (
                <option key={cta.id} value={cta.id}>ID Externo: {cta.id_externo} {cta.conjunta ? '(Conjunta)' : '(Indistinta)'}</option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>{(formData.tipo_movimiento === 'Renovación suscripción' || formData.tipo_movimiento === 'Renovación rescate') ? 'Serie de Salida (vence) *' : 'Serie *'}</label>
            <select
              required
              value={formData.id_serie}
              onChange={(e) => setFormData({ ...formData, id_serie: e.target.value })}
              style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)' }}
            >
              <option value="">-- Seleccionar Serie --</option>
              {seriesData?.map(s => (
                <option key={s.id} value={s.id}>{s.name} (TNA: {(Number(s.tna) * 100).toFixed(2)}%)</option>
              ))}
            </select>
          </div>

          {(formData.tipo_movimiento === 'Renovación suscripción' || formData.tipo_movimiento === 'Renovación rescate') && (
            <div className="form-group">
              <label>Serie de Entrada (suscribe) *</label>
              <select
                required
                value={formData.id_serie_destino}
                onChange={(e) => setFormData({ ...formData, id_serie_destino: e.target.value })}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)' }}
              >
                <option value="">-- Seleccionar Serie --</option>
                {seriesData?.map(s => (
                  <option key={s.id} value={s.id}>{s.name} (TNA: {(Number(s.tna) * 100).toFixed(2)}%)</option>
                ))}
              </select>
            </div>
          )}

          <div className="form-group">
            <label>Tipo de Movimiento *</label>
            <select
              required
              value={formData.tipo_movimiento}
              onChange={(e) => setFormData({ ...formData, tipo_movimiento: e.target.value })}
              style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)' }}
            >
              <option value="Suscripción">Suscripción</option>
              <option value="Rescate">Rescate</option>
              <option value="Vencimiento">Vencimiento</option>
              <option value="Retiro de intereses">Retiro de intereses</option>
              <option value="Renovación suscripción">Renovación suscripción</option>
              <option value="Renovación rescate">Renovación rescate</option>
            </select>
          </div>

          <div className="form-group">
            <label>Fecha *</label>
            <input
              type="date"
              required
              value={formData.fecha}
              onChange={e => setFormData({ ...formData, fecha: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Monto *</label>
            <CurrencyInput
              required
              value={formData.monto}
              onChange={(val) => setFormData({ ...formData, monto: val })}
              placeholder="Ej. $ 1.000.000,00"
            />
          </div>

          <div className="form-group">
            <label>Observaciones</label>
            <textarea
              value={formData.observaciones}
              onChange={e => setFormData({ ...formData, observaciones: e.target.value })}
              placeholder="Opcional..."
              style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)', minHeight: '60px' }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isLoading}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={isLoading}>
              {isLoading ? (initialData ? 'Actualizando...' : 'Registrando...') : (initialData ? 'Actualizar' : 'Registrar')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default MovimientosDeudaPage;
