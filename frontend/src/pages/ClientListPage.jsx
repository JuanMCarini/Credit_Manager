import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axiosClient from '../api/axiosClient';
import ClientEditModal from '../components/ClientEditModal';
import ClientCCModal from '../components/ClientCCModal';
import ClientViewModal from '../components/ClientViewModal';
import ExportExcelButton from '../components/ExportExcelButton';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { useAuthStore } from '../store/useAuthStore';
import { ROLES_CLIENTES_WRITE, hasWriteRole, isExternalUser } from '../utils/roles';

const ClientListPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isExternal = isExternalUser(user);
  const canEditClient = isExternal || hasWriteRole(user, ROLES_CLIENTES_WRITE);
  const canDeleteClient = !isExternal && hasWriteRole(user, ROLES_CLIENTES_WRITE);

  const [editCuil, setEditCuil] = useState(null);
  const [ccCuil, setCcCuil] = useState(null);
  const [viewClient, setViewClient] = useState(null);

  const fetchClients = async () => {
    const p = {
      skip: 0,
      limit: 100000
    };
    const res = await axiosClient.get('/api/v1/clientes', { params: p });
    return res.data;
  };

  const {
    data,
    isLoading: loading,
    isError,
    error,
    isFetching,
  } = useQuery({
    queryKey: ['clientes'],
    queryFn: fetchClients,
    keepPreviousData: true
  });

  const clients = useMemo(() => data?.items || [], [data]);
  const totalItems = data?.total || 0;

  const columns = useMemo(() => [
    { key: 'CUIL', type: 'text' },
    { key: 'Documento', type: 'text' },
    { key: 'Apellido', type: 'text' },
    { key: 'Nombre', type: 'text' },
    { key: 'Estado', type: 'list' },
    { key: 'Mail', type: 'text' },
    { key: 'Teléfono', type: 'text' },
  ], []);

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
  } = useTableFilters(clients, columns, {
    sortCycle: 'tri-state',
    treatDashAsEmpty: true,
  });

  const handleDelete = async (cuil) => {
    if (!window.confirm(`¿Está seguro que desea eliminar al cliente con CUIL ${cuil}?`)) return;
    try {
      await axiosClient.delete(`/api/v1/clientes/${cuil}`);
      alert('Cliente eliminado con éxito.');
      queryClient.invalidateQueries({ queryKey: ['clientes'] });
    } catch (error) {
      alert("Error eliminando cliente: " + error.message);
    }
  };

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>Listado de Clientes</h2>
          <p>
            {isExternal
              ? 'Clientes asociados a tus créditos y operaciones habilitadas.'
              : 'Visualización de la cartera completa de clientes.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button className="btn-primary" onClick={() => queryClient.invalidateQueries({ queryKey: ['clientes'] })} disabled={loading || isFetching} style={{ width: 'auto' }}>
            {(loading || isFetching) ? "Actualizando..." : "Actualizar Datos"}
          </button>
          <ClearFiltersButton activeCount={activeFilterCount} onClear={clearAllFilters} style={{ height: '100%', padding: '0 12px' }} />
          <ExportExcelButton 
            data={clients} 
            filteredData={sortedData} 
            filename="clientes_export" 
          />
        </div>
      </header>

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
                <th onClick={() => toggleSort('CUIL')} style={{ cursor: 'pointer', minWidth: '130px', verticalAlign: 'top' }}>
                  CUIL <SortIcon columnKey="CUIL" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters.CUIL || ''} 
                      onChange={val => setFilter('CUIL', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar CUIL..." 
                      hasEmpty={Boolean(hasEmptyOptions.CUIL)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Documento')} style={{ cursor: 'pointer', minWidth: '110px', verticalAlign: 'top' }}>
                  Documento <SortIcon columnKey="Documento" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters.Documento || ''} 
                      onChange={val => setFilter('Documento', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar Documento..." 
                      hasEmpty={Boolean(hasEmptyOptions.Documento)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Apellido')} style={{ cursor: 'pointer', minWidth: '130px', verticalAlign: 'top' }}>
                  Apellido <SortIcon columnKey="Apellido" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters.Apellido || ''} 
                      onChange={val => setFilter('Apellido', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar Apellido..." 
                      hasEmpty={Boolean(hasEmptyOptions.Apellido)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Nombre')} style={{ cursor: 'pointer', minWidth: '130px', verticalAlign: 'top' }}>
                  Nombre <SortIcon columnKey="Nombre" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters.Nombre || ''} 
                      onChange={val => setFilter('Nombre', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar Nombre..." 
                      hasEmpty={Boolean(hasEmptyOptions.Nombre)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Estado')} style={{ cursor: 'pointer', minWidth: '120px', verticalAlign: 'top' }}>
                  Estado <SortIcon columnKey="Estado" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions.Estado || []} 
                      selectedOptions={filters.Estado || []} 
                      onChange={val => setFilter('Estado', val)} 
                      title="Filtrar Estado..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Mail')} style={{ cursor: 'pointer', minWidth: '150px', verticalAlign: 'top' }}>
                  Email <SortIcon columnKey="Mail" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters.Mail || ''} 
                      onChange={val => setFilter('Mail', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar Email..." 
                      hasEmpty={Boolean(hasEmptyOptions.Mail)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Teléfono')} style={{ cursor: 'pointer', minWidth: '120px', verticalAlign: 'top' }}>
                  Teléfono <SortIcon columnKey="Teléfono" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters['Teléfono'] || ''} 
                      onChange={val => setFilter('Teléfono', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar Teléfono..." 
                      hasEmpty={Boolean(hasEmptyOptions['Teléfono'])} 
                    />
                  </div>
                </th>
                <th style={{ verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sortedData.length === 0 ? (
                <tr>
                  <td colSpan="8" className="text-center empty-state" style={{ padding: '40px' }}>
                    {loading ? "Cargando..." : "No se encontraron resultados."}
                  </td>
                </tr>
              ) : (
                sortedData.map(c => (
                  <tr key={c.CUIL}>
                    <td>{c.CUIL}</td>
                    <td>{c.Documento}</td>
                    <td>{c.Apellido}</td>
                    <td>{c.Nombre}</td>
                    <td>
                      <span
                        className={`status-badge status-${(c.Estado || 'inactivo').toLowerCase()}`}
                        onClick={() => setViewClient(c)}
                        style={{ cursor: 'pointer' }}
                        title="Clic para ver detalles e historial de estados"
                      >
                        {c.Estado}
                      </span>
                    </td>
                    <td>{c.Mail}</td>
                    <td>{c["Teléfono"]}</td>
                    <td>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, max-content)', gap: '6px', justifyContent: 'center', alignItems: 'center' }}>
                        {!isExternal && (
                          <button className="btn-secondary" onClick={() => navigate(`/dashboard-clientes?cuil=${c.CUIL}`)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Dashboard de Cliente">
                            📊
                          </button>
                        )}
                        <button className="btn-secondary" onClick={() => setViewClient(c)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Detalles">
                          ℹ️
                        </button>
                        <button className="btn-secondary" onClick={() => navigate(`/creditos?cuil=${c.CUIL}`)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Créditos">
                          💳
                        </button>
                        <button className="btn-secondary" onClick={() => setCcCuil(c.CUIL)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Cuenta Corriente">
                          👁️
                        </button>
                        {canEditClient && (
                          <button className="btn-secondary" onClick={() => setEditCuil(c.CUIL)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Editar">
                            ✏️
                          </button>
                        )}
                        {canDeleteClient && (
                          <button className="btn-secondary" onClick={() => handleDelete(c.CUIL)} style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--error)' }} title="Eliminar">
                            🗑️
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="8" style={{ textAlign: 'right', fontWeight: 'bold' }}>
                  TOTALES (Mostrando {sortedData.length} de {totalItems || clients.length})
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      
      {editCuil && <ClientEditModal cuil={editCuil} onClose={() => setEditCuil(null)} onSuccess={() => queryClient.invalidateQueries({ queryKey: ['clientes'] })} />}
      {ccCuil && <ClientCCModal cuil={ccCuil} clientName={clients.find(c => c.CUIL === ccCuil)?.["Apellido y Nombre"]} readOnly={isExternal} onClose={() => setCcCuil(null)} />}
      {viewClient && <ClientViewModal client={viewClient} onClose={() => setViewClient(null)} />}
    </section>
  );
};

export default ClientListPage;

