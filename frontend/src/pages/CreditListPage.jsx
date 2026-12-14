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

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const CreditListPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isAuditor = user?.rol === 'Auditor / Solo Lectura';
  
  const [fechaCorte, setFechaCorte] = useState(() => getLocalDateISO());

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
      fecha_corte: fCorte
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
    refetch
  } = useQuery({
    queryKey: ['creditos', fechaCorte],
    queryFn: fetchCreditos,
    keepPreviousData: true
  });

  const creditos = useMemo(() => data?.items || [], [data]);
  const totalItems = data?.total || 0;

  const columns = useMemo(() => [
    { key: 'ID', type: 'list' },
    { key: 'ID Externo', type: 'text', treatDashAsEmpty: true },
    { key: 'Socio Originador', type: 'list', treatDashAsEmpty: true },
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
    { key: 'Saldo en Mora', type: 'number' },
    { key: 'Días de Mora', type: 'number' },
    { key: 'Fecha Emisión', type: 'date', treatDashAsEmpty: true },
    { key: 'Primer Vencimiento', type: 'date', treatDashAsEmpty: true },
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
  } = useTableFilters(creditos, columns, {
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

  const handleDelete = async (id) => {
    if (!window.confirm(`¿Está seguro que desea eliminar el crédito #${id}?`)) return;
    try {
      await axiosClient.delete(`/api/v1/creditos/${id}`);
      alert('Crédito eliminado con éxito.');
      queryClient.invalidateQueries({ queryKey: ['creditos'] });
      queryClient.invalidateQueries({ queryKey: ['clientes'] });
    } catch (error) {
      alert("Error eliminando crédito: " + (error.response?.data?.detail || error.message));
    }
  };

  const totalCapital = useMemo(() => {
    return sortedData.reduce((acc, c) => acc + (c.Capital || 0), 0);
  }, [sortedData]);

  const totalMora = useMemo(() => {
    return sortedData.reduce((acc, c) => acc + (c["Saldo en Mora"] || 0), 0);
  }, [sortedData]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <h2>Listado Global de Créditos</h2>
          <p>Vista general de todos los créditos de la base de datos.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.05)', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-primary)', opacity: 0.8 }}>Fecha Corte:</span>
            <input 
              type="date" 
              value={fechaCorte} 
              onChange={e => setFechaCorte(e.target.value)} 
              style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', outline: 'none', fontSize: '12px', cursor: 'pointer', colorScheme: 'dark' }}
            />
          </div>
          <button className="btn-primary" onClick={() => queryClient.invalidateQueries({ queryKey: ['creditos'] })} disabled={loading || isFetching} style={{ width: 'auto' }}>
            {(loading || isFetching) ? "Actualizando..." : "Actualizar Datos"}
          </button>
          <ClearFiltersButton activeCount={activeFilterCount} onClear={clearAllFilters} />
          <ExportExcelButton 
            data={creditos} 
            filteredData={sortedData} 
            filename="creditos_export" 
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
                <th onClick={() => toggleSort('ID')} style={{ cursor: 'pointer', minWidth: '70px', verticalAlign: 'top' }}>
                  ID <SortIcon columnKey="ID" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions['ID'] || []} 
                      selectedOptions={filters['ID'] || []} 
                      onChange={val => setFilter('ID', val)} 
                      title="Filtrar IDs..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('ID Externo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  ID Externo <SortIcon columnKey="ID Externo" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters['ID Externo'] || ''} 
                      onChange={val => setFilter('ID Externo', val)} 
                      placeholder="Filtrar..." 
                      title="Filtrar ID Externo..." 
                      hasEmpty={Boolean(hasEmptyOptions['ID Externo'])} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Socio Originador')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Originador <SortIcon columnKey="Socio Originador" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions['Socio Originador'] || []} 
                      selectedOptions={filters['Socio Originador'] || []} 
                      onChange={val => setFilter('Socio Originador', val)} 
                      title="Filtrar Originador..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Cliente CUIL')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Cliente CUIL <SortIcon columnKey="Cliente CUIL" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelTextFilter 
                      value={filters['Cliente CUIL'] || ''} 
                      onChange={val => setFilter('Cliente CUIL', val)} 
                      placeholder="Filtrar CUIL..." 
                      title="Filtrar CUIL..." 
                      hasEmpty={Boolean(hasEmptyOptions['Cliente CUIL'])} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Capital')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Capital Originado <SortIcon columnKey="Capital" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter 
                      selectedRange={filters['Capital'] || {}} 
                      onChange={range => setFilter('Capital', range)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Plazo')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Plazo <SortIcon columnKey="Plazo" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter 
                      selectedRange={filters['Plazo'] || {}} 
                      onChange={range => setFilter('Plazo', range)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('TNA con IVA')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  TNA <SortIcon columnKey="TNA con IVA" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter 
                      selectedRange={filters['TNA con IVA'] || {}} 
                      onChange={range => setFilter('TNA con IVA', range)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('ID Tasa Comision')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  ID Tasa <SortIcon columnKey="ID Tasa Comision" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions['ID Tasa Comision'] || []} 
                      selectedOptions={filters['ID Tasa Comision'] || []} 
                      onChange={val => setFilter('ID Tasa Comision', val)} 
                      title="Filtrar ID Tasa..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Tipo Crédito')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Tipo Crédito <SortIcon columnKey="Tipo Crédito" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions['Tipo Crédito'] || []} 
                      selectedOptions={filters['Tipo Crédito'] || []} 
                      onChange={val => setFilter('Tipo Crédito', val)} 
                      title="Filtrar Tipo Crédito..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Estado')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Estado <SortIcon columnKey="Estado" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelListFilter 
                      availableOptions={availableOptions['Estado'] || []} 
                      selectedOptions={filters['Estado'] || []} 
                      onChange={val => setFilter('Estado', val)} 
                      title="Filtrar Estado..." 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Saldo en Mora')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Saldo Mora <SortIcon columnKey="Saldo en Mora" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter 
                      selectedRange={filters['Saldo en Mora'] || {}} 
                      onChange={range => setFilter('Saldo en Mora', range)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Días de Mora')} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  Días Mora <SortIcon columnKey="Días de Mora" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelNumberRangeFilter 
                      selectedRange={filters['Días de Mora'] || {}} 
                      onChange={range => setFilter('Días de Mora', range)} 
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Fecha Emisión')} style={{ cursor: 'pointer', minWidth: '110px', verticalAlign: 'top' }}>
                  Fecha Emisión <SortIcon columnKey="Fecha Emisión" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelDateFilter 
                      availableDates={availableOptions['Fecha Emisión'] || []}
                      selectedDates={filters['Fecha Emisión'] || []}
                      onChange={dates => setFilter('Fecha Emisión', dates)}
                    />
                  </div>
                </th>
                <th onClick={() => toggleSort('Primer Vencimiento')} style={{ cursor: 'pointer', minWidth: '110px', verticalAlign: 'top' }}>
                  1er Vencimiento <SortIcon columnKey="Primer Vencimiento" sortConfig={sortConfig} />
                  <div onClick={e => e.stopPropagation()}>
                    <ExcelDateFilter 
                      availableDates={availableOptions['Primer Vencimiento'] || []}
                      selectedDates={filters['Primer Vencimiento'] || []}
                      onChange={dates => setFilter('Primer Vencimiento', dates)}
                    />
                  </div>
                </th>
                <th style={{ verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sortedData.length === 0 ? (
                <tr>
                  <td colSpan="15" className="text-center empty-state" style={{ padding: '40px' }}>
                    {loading ? "Cargando..." : "No hay créditos para mostrar con los filtros actuales."}
                  </td>
                </tr>
              ) : (
                sortedData.map(c => (
                  <tr key={c.ID}>
                    <td>{c.ID}</td>
                    <td>{c["ID Externo"]}</td>
                    <td>{c["Socio Originador"]}</td>
                    <td>{c["Cliente CUIL"]}</td>
                    <td>{formatCurrency(c.Capital)}</td>
                    <td>{c.Plazo}</td>
                    <td>{(c["TNA con IVA"] * 100).toFixed(2)}%</td>
                    <td>{c["ID Tasa Comision"] || '-'}</td>
                    <td>{c["Tipo Crédito"]}</td>
                    <td>
                       <span
                         className={`status-badge status-${(c.Estado || 'activo').toLowerCase()}`}
                         onClick={() => setViewHistorialCredito(c.ID)}
                         style={{ cursor: 'pointer' }}
                         title="Clic para ver historial de cambios de estado"
                       >
                         {c.Estado}
                       </span>
                    </td>
                    <td>{formatCurrency(c["Saldo en Mora"])}</td>
                    <td>{c["Días de Mora"]}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c["Fecha Emisión"]}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c["Primer Vencimiento"] || '-'}</td>
                    <td>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, max-content)', gap: '6px', justifyContent: 'center', alignItems: 'center' }}>
                        <button className="btn-secondary" onClick={() => navigate(`/dashboard-clientes?cuil=${c["Cliente CUIL"]}&credito_id=${c.ID}`)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Dashboard de Cliente">
                          📊
                        </button>
                        <button className="btn-secondary" onClick={() => setCcCuil(c["Cliente CUIL"])} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Cuenta Corriente">
                          👁️
                        </button>
                        <button className="btn-secondary" onClick={() => setViewHistorialCredito(c.ID)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Historial de Estados">
                          🕒
                        </button>
                        <button className="btn-secondary" onClick={() => setViewTransfersCredito(c.ID)} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Transferencias">
                          💸
                        </button>
                        <button className="btn-secondary" onClick={() => setViewLegajoCredito({id: c.ID, estado: c.Estado})} style={{ padding: '4px 8px', fontSize: '14px' }} title="Ver Legajo">
                          📁
                        </button>
                        {!isAuditor && (
                          <>
                            <button
                              className="btn-secondary"
                              onClick={() => setShiftVencimientosCredito({ id: c.ID, estado: c.Estado, diaVto: c["Día Vto"] })}
                              disabled={['CANCELADO', 'RECHAZADO'].includes(c.Estado)}
                              style={{ padding: '4px 8px', fontSize: '14px', opacity: ['CANCELADO', 'RECHAZADO'].includes(c.Estado) ? 0.4 : 1 }}
                              title={
                                c.Estado === 'CANCELADO'
                                  ? "Crédito cancelado"
                                  : c.Estado === 'RECHAZADO'
                                    ? "No disponible para créditos en estado RECHAZADO"
                                    : "Correr Vencimientos"
                              }
                            >
                              📅
                            </button>
                            <button className="btn-secondary" onClick={() => setEditCredito({ id: c.ID, estado: c.Estado })} style={{ padding: '4px 8px', fontSize: '14px' }} title="Editar Estado">
                              ✏️
                            </button>
                            <button
                              className="btn-secondary"
                              onClick={() => handleDelete(c.ID)}
                              disabled={!['APROBADO', 'FIRMADO', 'RECHAZADO'].includes(c.Estado)}
                              style={{
                                padding: '4px 8px',
                                fontSize: '14px',
                                color: 'var(--error)',
                                opacity: ['APROBADO', 'FIRMADO', 'RECHAZADO'].includes(c.Estado) ? 1 : 0.4
                              }}
                              title={['APROBADO', 'FIRMADO', 'RECHAZADO'].includes(c.Estado) ? "Eliminar" : "Solo se puede eliminar en estado APROBADO, FIRMADO o RECHAZADO"}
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
            <tfoot>
              <tr>
                <td colSpan="4" style={{ textAlign: 'right', fontWeight: 'bold' }}>
                  TOTALES (Mostrando {sortedData.length} de {totalItems}):
                </td>
                <td>{formatCurrency(totalCapital)}</td>
                <td colSpan="5"></td>
                <td>{formatCurrency(totalMora)}</td>
                <td colSpan="4"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {ccCuil && <ClientCCModal cuil={ccCuil} onClose={() => setCcCuil(null)} />}
      {editCredito && (
        <CreditEditEstadoModal
          creditoId={editCredito.id}
          currentEstado={editCredito.estado}
          onClose={() => setEditCredito(null)}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ['creditos'] });
            queryClient.invalidateQueries({ queryKey: ['clientes'] });
            refetch();
          }}
        />
      )}
      {shiftVencimientosCredito && <CreditShiftVencimientosModal credito={shiftVencimientosCredito} onClose={() => setShiftVencimientosCredito(null)} onSuccess={() => refetch()} />}
      {viewHistorialCredito && <CreditHistorialModal creditoId={viewHistorialCredito} onClose={() => setViewHistorialCredito(null)} />}
      {viewTransfersCredito && <TransfersModal creditoId={viewTransfersCredito} onClose={() => setViewTransfersCredito(null)} />}
      {viewLegajoCredito && <LegajoModal creditoId={viewLegajoCredito.id} creditoEstado={viewLegajoCredito.estado} onClose={() => { setViewLegajoCredito(null); refetch(); }} />}
    </section>
  );
};

export default CreditListPage;
