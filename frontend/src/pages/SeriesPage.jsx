import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axiosClient from '../api/axiosClient';
import { Plus, X, PlusCircle, MinusCircle, Layers } from 'lucide-react';
import ExportExcelButton from '../components/ExportExcelButton';
import { SERIES_DEUDA_EXPORT_COLUMNS } from '../utils/inversoresExcelColumns';
import { useTableFilters } from '../hooks/useTableFilters';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { parseNumberValue } from '../utils/tableFilterUtils';
import NuevaSeriePreviewModal from '../components/NuevaSeriePreviewModal';
import RenovacionPreviewModal from '../components/RenovacionPreviewModal';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import { getLocalDateISO } from '../utils/dates';
import { ROLES_INVERSORES_WRITE, hasWriteRole } from '../utils/roles';

const SeriesPage = () => {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const { comisionesDeuda } = useAppStore();
  const isAuditor = !hasWriteRole(user, ROLES_INVERSORES_WRITE);
  const [showAddModal, setShowAddModal] = useState(false);
  const [initialAddData, setInitialAddData] = useState(null);
  const [nuevaSeriePreview, setNuevaSeriePreview] = useState(null);

  const [editSerieData, setEditSerieData] = useState(null);
  const [fechaCorte, setFechaCorte] = useState(getLocalDateISO());

  const [showRenovacionModal, setShowRenovacionModal] = useState(false);
  const [selectedSerieVieja, setSelectedSerieVieja] = useState(null);
  const [initialRenovacionData, setInitialRenovacionData] = useState(null);
  const [renovacionPreview, setRenovacionPreview] = useState(null);
  const [renovacionResults, setRenovacionResults] = useState(null);
  const [resumenData, setResumenData] = useState(null);

  // Fetch Series
  const { data, isLoading: isLoadingSeries } = useQuery({
    queryKey: ['series-deuda'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/inversores/series');
      return res.data;
    }
  });

  const { data: movimientosData, isLoading: isLoadingMovimientos } = useQuery({
    queryKey: ['movimientos-deuda'],
    queryFn: async () => {
      const res = await axiosClient.get('/api/v1/inversores/movimientos', { params: { limit: 10000 } });
      return res.data;
    }
  });

  const isLoading = isLoadingSeries || isLoadingMovimientos;

  const series = useMemo(() => data?.items || [], [data?.items]);
  const movimientos = useMemo(() => movimientosData?.items || [], [movimientosData?.items]);
  const formatCurrency = (val) => {
    if (val === null || val === undefined || isNaN(val)) return '$ 0,00';
    const num = Number(val);
    if (Math.abs(num) < 0.005) return '$ 0,00';
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
  };
  const formatDate = (dateObj) => dateObj.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const computedSeries = useMemo(() => {
    const fCorteCutoff = new Date(fechaCorte + 'T23:59:59');
    const fCorte = new Date(fechaCorte + 'T00:00:00');
    const primerDiaMes = new Date(fCorte.getFullYear(), fCorte.getMonth(), 1);

    return series.map(s => {
      let calculatedCapital = 0;

      if (movimientos.length > 0) {
        movimientos.forEach(m => {
          if (m.id_serie === s.id) {
            const fMov = new Date(m.fecha);
            if (fMov <= fCorteCutoff) {
              const tipo = m.tipo_movimiento;
              let multiplier = 1;
              if (['Rescate', 'Renovación rescate', 'Vencimiento', 'Retiro de intereses'].includes(tipo)) {
                multiplier = -1;
              }
              const mov = m.monto * multiplier;
              let cap;
              if (['Suscripción', 'Renovación suscripción'].includes(tipo)) {
                cap = mov;
              } else {
                cap = mov / (1 + s.tna * (s.plazo / 365));
              }
              calculatedCapital += cap;
            }
          }
        });
      } else {
        calculatedCapital = s.capital || 0;
      }
      if (Math.abs(calculatedCapital) < 0.005) {
        calculatedCapital = 0;
      }

      const computedInteres = calculatedCapital * s.tna * (s.plazo / 365);
      const computedTotal = calculatedCapital + computedInteres;
      const fSuscripcion = new Date(s.fecha_suscripcion + 'T00:00:00');
      const fVencimiento = new Date(s.fecha_vencimiento + 'T00:00:00');

      let computedInteresDevengado;
      if (fCorte <= fSuscripcion) {
        computedInteresDevengado = 0;
      } else if (fCorte >= fVencimiento) {
        computedInteresDevengado = computedInteres;
      } else {
        const diasTranscurridos = (fCorte - fSuscripcion) / (1000 * 60 * 60 * 24);
        computedInteresDevengado = calculatedCapital * s.tna * (diasTranscurridos / 365);
      }

      const computedInteresADevengar = Math.max(0, computedInteres - computedInteresDevengado);

      const fechaInicioMensual = fSuscripcion > primerDiaMes ? fSuscripcion : primerDiaMes;
      const fechaFinMensual = fCorte < fVencimiento ? fCorte : fVencimiento;
      let diasMensuales = (fechaFinMensual - fechaInicioMensual) / (1000 * 60 * 60 * 24);
      if (diasMensuales < 0) diasMensuales = 0;
      const computedInteresMensual = calculatedCapital * s.tna * (diasMensuales / 365);

      return {
        ...s,
        fSuscripcion,
        fVencimiento,
        computedTnaPct: Number((s.tna * 100).toFixed(6)),
        computedCapital: calculatedCapital,
        computedInteres,
        computedTotal,
        computedInteresMensual,
        computedInteresDevengado,
        computedInteresADevengar,
        computedCapitalMasDevengado: calculatedCapital + computedInteresDevengado,
      };
    });
  }, [series, movimientos, fechaCorte]);

  const seriesColumns = useMemo(() => [
    { key: 'id', label: 'ID', type: 'list', accessor: 'id' },
    { key: 'name', label: 'Nombre', type: 'list', accessor: 'name' },
    { key: 'fecha_suscripcion', label: 'Fecha de Susc.', type: 'date', accessor: 'fecha_suscripcion' },
    { key: 'tna', label: 'TNA (%)', type: 'number', accessor: 'computedTnaPct' },
    { key: 'plazo', label: 'Plazo (días)', type: 'number', accessor: 'plazo' },
    { key: 'fecha_vencimiento', label: 'Fecha Venc.', type: 'date', accessor: 'fecha_vencimiento' },
    { key: 'capital', label: 'Capital', type: 'number', accessor: 'computedCapital' },
    { key: 'interes', label: 'Interés', type: 'number', accessor: 'computedInteres' },
    { key: 'total', label: 'Total', type: 'number', accessor: 'computedTotal' },
    { key: 'interesMensual', label: 'Int. Mensual', type: 'number', accessor: 'computedInteresMensual' },
    { key: 'interesDevengado', label: 'Int. Devengado', type: 'number', accessor: 'computedInteresDevengado' },
    { key: 'interesADevengar', label: 'Int. a Devengar', type: 'number', accessor: 'computedInteresADevengar' },
    { key: 'capitalMasDevengado', label: 'Cap. + Int. Dev.', type: 'number', accessor: 'computedCapitalMasDevengado' },
    {
      key: 'comision',
      label: 'Comisión',
      type: 'list',
      accessor: (s) => (s.comision ? 'Sí' : 'No'),
      sortAccessor: (s) => (s.comision ? 1 : 0),
    },
  ], []);

  const {
    filters: tableFilters,
    setFilter: setTableFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    sortedData: filteredAndSortedSeries,
    sortConfig,
    toggleSort,
  } = useTableFilters(computedSeries, seriesColumns, {
    initialSort: { key: 'id', direction: 'desc' },
    treatDashAsEmpty: true,
  });

  const totals = useMemo(() => {
    return filteredAndSortedSeries.reduce((acc, s) => {
      acc.capital += s.computedCapital;
      acc.interes += s.computedInteres;
      acc.total += s.computedTotal;
      acc.interesDevengado += s.computedInteresDevengado;
      acc.interesADevengar += s.computedInteresADevengar;
      acc.interesMensual += s.computedInteresMensual;
      acc.capitalMasDevengado += s.computedCapitalMasDevengado;
      return acc;
    }, { capital: 0, interes: 0, total: 0, interesDevengado: 0, interesADevengar: 0, interesMensual: 0, capitalMasDevengado: 0 });
  }, [filteredAndSortedSeries]);

  // Preview Nueva Serie Mutation
  const previewNuevaSerieMutation = useMutation({
    mutationFn: async (nuevaSerieData) => {
      const formData = new FormData();
      formData.append('name', nuevaSerieData.name);
      formData.append('fecha_suscripcion', nuevaSerieData.fecha_suscripcion);
      formData.append('tna', nuevaSerieData.tna);
      formData.append('plazo', nuevaSerieData.plazo);
      formData.append('file', nuevaSerieData.file);
      const res = await axiosClient.post('/api/v1/inversores/series/preview-upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      return res.data;
    },
    onSuccess: (data, variables) => {
      setNuevaSeriePreview({
        preview: data.preview,
        formPayload: variables
      });
      setShowAddModal(false);
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al validar el archivo de la nueva serie');
    }
  });

  // Add Mutation
  const addMutation = useMutation({
    mutationFn: async (nuevaSerie) => {
      let res;
      if (nuevaSerie.file) {
        const formData = new FormData();
        formData.append('name', nuevaSerie.name);
        formData.append('fecha_suscripcion', nuevaSerie.fecha_suscripcion);
        formData.append('tna', nuevaSerie.tna);
        formData.append('plazo', nuevaSerie.plazo);
        formData.append('comision', nuevaSerie.comision ? 'true' : 'false');
        formData.append('file', nuevaSerie.file);
        res = await axiosClient.post('/api/v1/inversores/series/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      } else {
        res = await axiosClient.post('/api/v1/inversores/series', nuevaSerie);
      }
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
      setShowAddModal(false);
      setNuevaSeriePreview(null);
      setInitialAddData(null);
      alert('Serie creada con éxito');
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al crear la serie');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      const res = await axiosClient.delete(`/api/v1/inversores/series/${id}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al eliminar la serie');
    }
  });

  const editMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      const res = await axiosClient.put(`/api/v1/inversores/series/${id}`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
      setEditSerieData(null);
      alert('Serie actualizada con éxito');
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al actualizar la serie');
    }
  });

  // Preview Renovacion Mutation
  const previewRenovacionMutation = useMutation({
    mutationFn: async (renovacionData) => {
      const formData = new FormData();
      formData.append('serie_vieja', renovacionData.serie_vieja);
      if (renovacionData.series_viejas) {
        formData.append('series_viejas', renovacionData.series_viejas);
      }
      formData.append('serie_nueva', renovacionData.serie_nueva);
      formData.append('fecha_suscripcion', renovacionData.fecha_suscripcion);
      formData.append('tna', renovacionData.tna);
      formData.append('plazo', renovacionData.plazo);
      formData.append('file', renovacionData.file);
      
      const res = await axiosClient.post('/api/v1/inversores/series/preview-renovacion', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      return res.data;
    },
    onSuccess: (data, variables) => {
      setRenovacionPreview({
        preview: data.preview,
        formPayload: variables
      });
      setShowRenovacionModal(false);
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al validar el archivo de renovación');
    }
  });

  const renovarMutation = useMutation({
    mutationFn: async (renovacionData) => {
      const formData = new FormData();
      formData.append('serie_vieja', renovacionData.serie_vieja);
      if (renovacionData.series_viejas) {
        formData.append('series_viejas', renovacionData.series_viejas);
      }
      formData.append('serie_nueva', renovacionData.serie_nueva);
      formData.append('fecha_suscripcion', renovacionData.fecha_suscripcion);
      formData.append('tna', renovacionData.tna);
      formData.append('plazo', renovacionData.plazo);
      if (renovacionData.file) {
        formData.append('file', renovacionData.file);
      }
      
      const res = await axiosClient.post('/api/v1/inversores/series/renovacion', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
      queryClient.invalidateQueries({ queryKey: ['movimientos-deuda'] });
      setShowRenovacionModal(false);
      setRenovacionPreview(null);
      setInitialRenovacionData(null);
      if (data.df_ei && data.df_ei.length > 0) {
        setRenovacionResults(data.df_ei);
      } else {
        alert('Serie renovada con éxito. No se detectaron rescates o suscripciones adicionales.');
      }
    },
    onError: (error) => {
      alert(error.response?.data?.detail || 'Error al renovar la serie');
    }
  });

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h2>Series de Deuda</h2>
          <p>Gestione las series emitidas para suscripción de los inversores.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <ClearFiltersButton
            activeCount={activeFilterCount}
            onClear={clearAllFilters}
          />
          <ExportExcelButton
            data={computedSeries}
            filteredData={filteredAndSortedSeries}
            filename={`series_deuda_${fechaCorte}`}
            columns={SERIES_DEUDA_EXPORT_COLUMNS}
          />
          {!isAuditor && (
            <button
              className="btn-primary"
              onClick={() => {
                setInitialAddData(null);
                setShowAddModal(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <Plus size={16} /> Nueva Serie
            </button>
          )}
        </div>
      </header>

      <div className="glass-panel" style={{ padding: '15px', marginBottom: '20px', display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-end', backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: 'var(--text-muted)' }}>CÁLCULO DE INTERESES</span>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label style={{ fontSize: '11px' }}>Fecha de Corte</label>
            <input type="date" value={fechaCorte} onChange={e => setFechaCorte(e.target.value)} style={{ padding: '6px 12px' }} />
          </div>
        </div>
      </div>

      <div className="results-container glass-panel">
        <div className="table-responsive" style={{ overflow: 'auto' }}>
          <table className="data-table" style={{ minWidth: '1600px' }}>
            <thead>
              <tr>
                {seriesColumns.map(col => (
                  <th key={col.key} onClick={() => toggleSort(col.key)} style={{ cursor: 'pointer', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <span>{col.label}</span>
                      <SortIcon columnKey={col.key} sortConfig={sortConfig} />
                    </div>
                    <div onClick={e => e.stopPropagation()}>
                      {col.type === 'number' ? (
                        <ExcelNumberRangeFilter
                          selectedRange={tableFilters[col.key]}
                          onChange={(range) => setTableFilter(col.key, range)}
                          title={`Filtrar ${col.label}`}
                        />
                      ) : col.type === 'date' ? (
                        <ExcelDateFilter
                          availableDates={availableOptions[col.key] || []}
                          selectedDates={tableFilters[col.key] || []}
                          onChange={(dates) => setTableFilter(col.key, dates)}
                          title={`Filtrar ${col.label}`}
                        />
                      ) : (
                        <ExcelListFilter
                          availableOptions={availableOptions[col.key] || []}
                          selectedOptions={tableFilters[col.key] || []}
                          onChange={(selected) => setTableFilter(col.key, selected)}
                          title={`Filtrar ${col.label}`}
                        />
                      )}
                    </div>
                  </th>
                ))}
                <th style={{ whiteSpace: 'nowrap', verticalAlign: 'top' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan="15" style={{ textAlign: 'center', padding: '20px' }}>Cargando...</td></tr>
              ) : filteredAndSortedSeries.length === 0 ? (
                <tr><td colSpan="15" style={{ textAlign: 'center', padding: '20px' }}>No se encontraron series.</td></tr>
              ) : (
                filteredAndSortedSeries.map(s => (
                  <tr key={s.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{s.id}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><strong>{s.name}</strong></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDate(s.fSuscripcion)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{(s.tna * 100).toFixed(2)}%</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{s.plazo}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDate(s.fVencimiento)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedCapital)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedInteres)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedTotal)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedInteresMensual)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedInteresDevengado)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatCurrency(s.computedInteresADevengar)}</td>
                    <td style={{ fontWeight: 'bold', whiteSpace: 'nowrap' }}>{formatCurrency(s.computedCapitalMasDevengado)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {s.comision ? (
                        <span style={{ color: 'var(--accent-secondary)', fontWeight: 'bold' }}>
                          Sí {s.comisiones?.length > 0 ? `(${s.comisiones.length})` : ''}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>No</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button 
                          className="btn-secondary" 
                          style={{ padding: '4px', fontSize: '14px' }}
                          onClick={async () => {
                            try {
                              const res = await axiosClient.get(`/api/v1/inversores/series/${s.id}/resumen`);
                              setResumenData({ serieName: s.name, data: res.data.data });
                            } catch(error) {
                              alert(error.response?.data?.detail || 'Error al obtener el resumen');
                            }
                          }}
                          title="Ver Resumen"
                        >
                          📋
                        </button>
                        {!isAuditor && (
                          <>
                            <button 
                              className="btn-secondary" 
                              style={{ padding: '4px', fontSize: '14px' }}
                              onClick={() => setEditSerieData(s)}
                              title="Editar Serie"
                            >
                              ✏️
                            </button>
                            <button 
                              className="btn-secondary" 
                              style={{ padding: '4px', fontSize: '14px' }}
                              onClick={() => {
                                setInitialRenovacionData(null);
                                setSelectedSerieVieja(s);
                                setShowRenovacionModal(true);
                              }}
                              title="Renovar Serie"
                            >
                              🔄
                            </button>
                            <button 
                              className="btn-secondary" 
                              style={{ padding: '4px', fontSize: '14px', color: 'var(--error)' }}
                              onClick={() => {
                                if (window.confirm('¿Está seguro de eliminar esta serie? Se eliminarán también todos los movimientos asociados.')) {
                                  deleteMutation.mutate(s.id);
                                }
                              }}
                              title="Eliminar Serie"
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
                <td colSpan="6" style={{ textAlign: 'right', fontWeight: 'bold' }}>
                  Totales ({filteredAndSortedSeries.length} series):
                </td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.capital)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.interes)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.total)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.interesMensual)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.interesDevengado)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.interesADevengar)}</td>
                <td style={{ fontWeight: 'bold' }}>{formatCurrency(totals.capitalMasDevengado)}</td>
                <td colSpan="2"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {showAddModal && (
        <AddSerieModal
          initialData={initialAddData}
          onClose={() => {
            setShowAddModal(false);
            setInitialAddData(null);
          }}
          onSubmit={(data) => addMutation.mutate(data)}
          onPreview={(data) => previewNuevaSerieMutation.mutate(data)}
          isPreviewLoading={previewNuevaSerieMutation.isPending}
          isLoading={addMutation.isPending}
          comisionesDeuda={comisionesDeuda}
        />
      )}
      {nuevaSeriePreview && (
        <NuevaSeriePreviewModal
          previewData={nuevaSeriePreview.preview}
          onConfirm={() => addMutation.mutate(nuevaSeriePreview.formPayload)}
          onBack={() => {
            setInitialAddData(nuevaSeriePreview.formPayload);
            setShowAddModal(true);
            setNuevaSeriePreview(null);
          }}
          onClose={() => {
            setNuevaSeriePreview(null);
            setInitialAddData(null);
          }}
          isLoadingConfirm={addMutation.isPending}
        />
      )}
      {editSerieData && (
        <EditSerieModal
          initialData={editSerieData}
          onClose={() => setEditSerieData(null)}
          onSubmit={(data) => editMutation.mutate({ id: editSerieData.id, data })}
          isLoading={editMutation.isPending}
          comisionesDeuda={comisionesDeuda}
          queryClient={queryClient}
        />
      )}
      {showRenovacionModal && selectedSerieVieja && (
        <RenovacionModal
          serieVieja={selectedSerieVieja}
          allSeries={series}
          initialData={initialRenovacionData}
          onClose={() => {
            setShowRenovacionModal(false);
            setInitialRenovacionData(null);
          }}
          onPreview={(data) => previewRenovacionMutation.mutate(data)}
          isPreviewLoading={previewRenovacionMutation.isPending}
        />
      )}
      {renovacionPreview && (
        <RenovacionPreviewModal
          previewData={renovacionPreview.preview}
          onConfirm={() => renovarMutation.mutate(renovacionPreview.formPayload)}
          onBack={() => {
            setInitialRenovacionData(renovacionPreview.formPayload);
            setShowRenovacionModal(true);
            setRenovacionPreview(null);
          }}
          onClose={() => {
            setRenovacionPreview(null);
            setInitialRenovacionData(null);
          }}
          isLoadingConfirm={renovarMutation.isPending}
        />
      )}
      {renovacionResults && (
        <RenovacionResultsModal
          data={renovacionResults}
          onClose={() => setRenovacionResults(null)}
        />
      )}
      {resumenData && (
        <ResumenModal
          serieName={resumenData.serieName}
          data={resumenData.data}
          onClose={() => setResumenData(null)}
        />
      )}
    </section>
  );
};

// Modal Component
const AddSerieModal = ({ onClose, onSubmit, onPreview, isPreviewLoading, isLoading, comisionesDeuda, initialData }) => {
  const [formData, setFormData] = useState({
    name: initialData?.name || '',
    fecha_suscripcion: initialData?.fecha_suscripcion || '',
    tna: initialData?.tna !== undefined ? (initialData.tna * 100).toString() : '',
    plazo: initialData?.plazo !== undefined ? initialData.plazo.toString() : '',
    comision: initialData?.comision || false,
    file: initialData?.file || null
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    const data = {
      name: formData.name,
      fecha_suscripcion: formData.fecha_suscripcion,
      tna: parseFloat(formData.tna) / 100,
      plazo: parseInt(formData.plazo, 10),
      comision: formData.comision,
    };
    if (formData.file) {
      data.file = formData.file;
      onPreview(data);
    } else {
      onSubmit(data);
    }
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', justifyContent: 'center', alignItems: 'center'
    }}>
      <div className="glass-panel" style={{ width: '400px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <X size={20} />
        </button>
        <h3 style={{ marginTop: 0, marginBottom: '20px' }}>Nueva Serie de Deuda</h3>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

          <div className="form-group">
            <label>Nombre de la Serie *</label>
            <input
              type="text"
              required
              maxLength="100"
              value={formData.name}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              placeholder="Ej. Serie I"
            />
          </div>

          <div className="form-group">
            <label>Fecha de Suscripción *</label>
            <input
              type="date"
              required
              value={formData.fecha_suscripcion}
              onChange={e => setFormData({ ...formData, fecha_suscripcion: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Tasa Nominal Anual (TNA %) *</label>
            <input
              type="number"
              required
              step="0.01"
              min="0"
              value={formData.tna}
              onChange={e => setFormData({ ...formData, tna: e.target.value })}
              placeholder="Ej. 45.5"
            />
          </div>

          <div className="form-group">
            <label>Plazo (días) *</label>
            <input
              type="number"
              required
              min="1"
              step="1"
              value={formData.plazo}
              onChange={e => setFormData({ ...formData, plazo: e.target.value })}
              placeholder="Ej. 365"
            />
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <label style={{ margin: 0 }}>¿Lleva Comisión?</label>
            <input
              type="checkbox"
              checked={formData.comision}
              onChange={e => setFormData({ ...formData, comision: e.target.checked })}
              style={{ width: '18px', height: '18px' }}
            />
          </div>

          {formData.comision && (
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0 }}>
              💡 Las comisiones específicas se pueden asignar después de crear la serie desde el modal de edición.
            </p>
          )}

          <div className="form-group">
            <label>Archivo de Suscripciones (Excel/CSV) - Opcional</label>
            <input
              type="file"
              accept=".xlsx,.csv"
              onChange={e => setFormData({ ...formData, file: e.target.files[0] })}
              style={{ padding: '8px 0' }}
            />
            {formData.file && (
              <small style={{ color: 'var(--accent-primary, #6366f1)', display: 'block', marginTop: '4px' }}>
                Archivo: {formData.file.name}. Podrá previsualizar los resultados antes de guardar.
              </small>
            )}
            <small style={{ color: 'var(--text-muted)' }}>Procesa y carga las suscripciones asociadas a la serie.</small>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isLoading || isPreviewLoading}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={isLoading || isPreviewLoading}>
              {formData.file
                ? (isPreviewLoading ? 'Analizando archivo...' : 'Previsualizar Carga')
                : (isLoading ? 'Guardando...' : 'Crear Serie')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Renovacion Modal Component
const RenovacionModal = ({ serieVieja, allSeries = [], onClose, onPreview, isPreviewLoading, initialData }) => {
  const [formData, setFormData] = useState({
    serie_nueva: initialData?.serie_nueva || '',
    fecha_suscripcion: initialData?.fecha_suscripcion || '',
    tna: initialData?.tna !== undefined ? (initialData.tna * 100).toString() : '',
    plazo: initialData?.plazo !== undefined ? initialData.plazo.toString() : '',
    file: initialData?.file || null
  });

  const [selectedMergedSeries, setSelectedMergedSeries] = useState(() => {
    if (initialData?.selectedMergedSeries) return initialData.selectedMergedSeries;
    if (initialData?.series_viejas) {
      try {
        const parsed = JSON.parse(initialData.series_viejas);
        if (Array.isArray(parsed)) {
          return parsed.filter(n => n !== serieVieja.name);
        }
      } catch {
        // ignore
      }
    }
    return [];
  });

  // Series that have the exact same maturity date as serieVieja (excluding serieVieja itself)
  const compatibleSeries = useMemo(() => {
    if (!allSeries || !serieVieja?.fecha_vencimiento) return [];
    return allSeries.filter(
      (s) => s.id !== serieVieja.id && s.fecha_vencimiento === serieVieja.fecha_vencimiento
    );
  }, [allSeries, serieVieja]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.file) {
      alert("Es necesario adjuntar el archivo de liquidación para la renovación.");
      return;
    }
    const allViejasNames = [serieVieja.name, ...selectedMergedSeries];
    const data = {
      serie_vieja: serieVieja.name,
      series_viejas: allViejasNames.length > 1 ? JSON.stringify(allViejasNames) : undefined,
      selectedMergedSeries: selectedMergedSeries,
      serie_nueva: formData.serie_nueva,
      fecha_suscripcion: formData.fecha_suscripcion,
      tna: parseFloat(formData.tna) / 100,
      plazo: parseInt(formData.plazo, 10),
      file: formData.file
    };
    onPreview(data);
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', justifyContent: 'center', alignItems: 'center'
    }}>
      <div className="glass-panel" style={{ width: '460px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <X size={20} />
        </button>
        <h3 style={{ marginTop: 0, marginBottom: '6px' }}>Renovar Serie: {serieVieja.name}</h3>
        <p style={{ margin: '0 0 18px 0', fontSize: '12px', color: 'var(--text-muted)' }}>
          Fecha de vencimiento: <strong>{serieVieja.fecha_vencimiento}</strong>
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

          <div className="form-group">
            <label>Nombre de la Nueva Serie *</label>
            <input
              type="text"
              required
              maxLength="100"
              value={formData.serie_nueva}
              onChange={e => setFormData({ ...formData, serie_nueva: e.target.value })}
              placeholder="Ej. Serie II"
            />
          </div>

          <div className="form-group">
            <label>Fecha de Suscripcion *</label>
            <input
              type="date"
              required
              value={formData.fecha_suscripcion}
              onChange={e => setFormData({ ...formData, fecha_suscripcion: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Tasa Nominal Anual (TNA %) *</label>
            <input
              type="number"
              required
              step="0.01"
              min="0"
              value={formData.tna}
              onChange={e => setFormData({ ...formData, tna: e.target.value })}
              placeholder="Ej. 45.5"
            />
          </div>

          <div className="form-group">
            <label>Plazo (días) *</label>
            <input
              type="number"
              required
              min="1"
              step="1"
              value={formData.plazo}
              onChange={e => setFormData({ ...formData, plazo: e.target.value })}
              placeholder="Ej. 365"
            />
          </div>

          {/* Fusionar con otra(s) serie(s) que vencen en la misma fecha */}
          {compatibleSeries.length > 0 && (
            <div
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '12px',
                backgroundColor: 'rgba(255, 255, 255, 0.02)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <Layers size={16} color="var(--accent-primary, #6366f1)" />
                <label style={{ margin: 0, fontWeight: 600, fontSize: '13px', color: 'var(--text-primary)' }}>
                  Fusionar con otra(s) serie(s)
                </label>
              </div>
              <p style={{ margin: '0 0 10px 0', fontSize: '11px', color: 'var(--text-muted)' }}>
                Series detectadas con mismo vencimiento (<strong>{serieVieja.fecha_vencimiento}</strong>):
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '130px', overflowY: 'auto' }}>
                {compatibleSeries.map(s => {
                  const isSelected = selectedMergedSeries.includes(s.name);
                  return (
                    <label
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 8px',
                        borderRadius: '6px',
                        backgroundColor: isSelected ? 'rgba(99, 102, 241, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                        border: isSelected ? '1px solid var(--accent-primary, #6366f1)' : '1px solid rgba(255, 255, 255, 0.06)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={e => {
                          if (e.target.checked) {
                            setSelectedMergedSeries([...selectedMergedSeries, s.name]);
                          } else {
                            setSelectedMergedSeries(selectedMergedSeries.filter(name => name !== s.name));
                          }
                        }}
                        style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                      />
                      <div style={{ flex: 1, fontSize: '11px', display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{s.name}</span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {(s.tna * 100).toFixed(1)}% | {s.plazo}d
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
              {selectedMergedSeries.length > 0 && (
                <small style={{ color: 'var(--accent-primary, #6366f1)', display: 'block', marginTop: '6px', fontSize: '11px' }}>
                  ✓ Se consolidarán {selectedMergedSeries.length + 1} series en la nueva emisión.
                </small>
              )}
            </div>
          )}

          <div className="form-group">
            <label>Archivo de Liquidación (Excel/CSV) *</label>
            <input
              type="file"
              required={!formData.file}
              accept=".xlsx,.csv"
              onChange={e => setFormData({ ...formData, file: e.target.files[0] })}
              style={{ padding: '8px 0' }}
            />
            {formData.file && (
              <small style={{ color: 'var(--accent-primary, #6366f1)', display: 'block', marginTop: '4px' }}>
                Archivo: {formData.file.name}. Podrá previsualizar los resultados antes de confirmar.
              </small>
            )}
            <small style={{ color: 'var(--text-muted)' }}>Procesa los rescates, renovaciones y suscripciones.</small>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isPreviewLoading}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={isPreviewLoading}>
              {isPreviewLoading ? 'Analizando Liquidación...' : 'Previsualizar Renovación'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Renovacion Results Modal
const RenovacionResultsModal = ({ data, onClose }) => {
  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', justifyContent: 'center', alignItems: 'center'
    }}>
      <div className="glass-panel" style={{ width: '800px', maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <X size={20} />
        </button>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <h3 style={{ margin: 0 }}>Resultados de Renovación (Rescates / Suscripciones)</h3>
          <ExportExcelButton data={data} filename="Renovacion_Resultados" />
        </div>
        
        <div className="table-responsive" style={{ overflow: 'auto', maxHeight: '60vh', minHeight: '200px' }}>
          <table className="data-table" style={{ width: '100%', minWidth: '950px' }}>
            <thead>
              <tr>
                {data.length > 0 && Object.keys(data[0]).map((key) => (
                  <th key={key} style={{ whiteSpace: 'nowrap' }}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row, index) => (
                <tr key={index}>
                  {Object.entries(row).map(([key, val], idx) => {
                    const isMonetaryCol = ["Capital", "Interés", "Total", "Rescate", "Suscripción"].includes(key);
                    const formattedVal = (isMonetaryCol && !isNaN(val) && val !== "" && val !== null)
                      ? (Math.abs(Number(val)) < 0.005 ? '$ 0,00' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(val))
                      : String(val !== null ? val : '');
                    return <td key={idx} style={{ whiteSpace: 'nowrap' }}>{formattedVal}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
          <button type="button" className="btn-primary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

// Resumen Modal
const ResumenModal = ({ serieName, data, onClose }) => {
  const resumenColumns = useMemo(() => {
    if (!data || data.length === 0) return [];
    return Object.keys(data[0]).map((key) => {
      if (['Capital', 'Interés', 'Total', 'Monto', 'Int. Dev.'].includes(key)) {
        return { key, type: 'number', accessor: (row) => row[key] };
      }
      if (String(key).toLowerCase().includes('fecha')) {
        return { key, type: 'date', accessor: (row) => row[key] };
      }
      return { key, type: 'list', accessor: (row) => row[key] };
    });
  }, [data]);

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    sortedData: filteredAndSortedData,
    sortConfig,
    toggleSort,
  } = useTableFilters(data || [], resumenColumns, { treatDashAsEmpty: true });

  // Calculate subtotals
  const subtotals = useMemo(() => {
    const totals = {};
    if (filteredAndSortedData.length > 0) {
      Object.keys(filteredAndSortedData[0]).forEach(key => {
        const isMonetaryCol = ['Capital', 'Interés', 'Total', 'Monto', 'Int. Dev.'].includes(key);
        if (isMonetaryCol) {
          totals[key] = filteredAndSortedData.reduce((acc, row) => {
            return acc + (parseNumberValue(row[key]) ?? 0);
          }, 0);
        } else {
          totals[key] = null; // not a subtotal col
        }
      });
    }
    return totals;
  }, [filteredAndSortedData]);

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', justifyContent: 'center', alignItems: 'center'
    }}>
      <div className="glass-panel" style={{ width: '1100px', maxWidth: '96%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <X size={20} />
        </button>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', paddingRight: '32px' }}>
          <h3 style={{ margin: 0 }}>Resumen de Serie: {serieName}</h3>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <ClearFiltersButton
              activeCount={activeFilterCount}
              onClear={clearAllFilters}
            />
            <ExportExcelButton data={data} filteredData={filteredAndSortedData} filename={`Resumen_Serie_${serieName}`} />
          </div>
        </div>
        
        {data && data.length > 0 ? (
          <>
            <div className="table-responsive" style={{ overflow: 'auto', maxHeight: '60vh', minHeight: '220px' }}>
              <table className="data-table" style={{ width: '100%', minWidth: '1150px' }}>
                <thead>
                  <tr>
                    {resumenColumns.map((col) => (
                      <th key={col.key} onClick={() => toggleSort(col.key)} style={{ cursor: 'pointer', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                          <span>{col.key}</span>
                          <SortIcon columnKey={col.key} sortConfig={sortConfig} />
                        </div>
                        <div onClick={e => e.stopPropagation()}>
                          {col.type === 'number' ? (
                            <ExcelNumberRangeFilter
                              selectedRange={filters[col.key]}
                              onChange={(range) => setFilter(col.key, range)}
                              title={`Filtrar ${col.key}`}
                            />
                          ) : col.type === 'date' ? (
                            <ExcelDateFilter
                              availableDates={availableOptions[col.key] || []}
                              selectedDates={filters[col.key] || []}
                              onChange={(selected) => setFilter(col.key, selected)}
                              title={`Filtrar ${col.key}`}
                            />
                          ) : (
                            <ExcelListFilter
                              availableOptions={availableOptions[col.key] || []}
                              selectedOptions={filters[col.key] || []}
                              onChange={(selected) => setFilter(col.key, selected)}
                              title={`Filtrar ${col.key}`}
                            />
                          )}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredAndSortedData.map((row, index) => (
                    <tr key={index}>
                      {Object.entries(row).map(([key, val], idx) => {
                        const isMonetaryCol = ['Capital', 'Interés', 'Total', 'Monto', 'Int. Dev.'].includes(key);
                        const formattedVal = (isMonetaryCol && !isNaN(val) && val !== "" && val !== null)
                          ? (Math.abs(Number(val)) < 0.005 ? '$ 0,00' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(val))
                          : String(val !== null ? val : '');
                        return <td key={idx} style={{ whiteSpace: 'nowrap' }}>{formattedVal}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    {Object.keys(data[0]).map((key, idx) => {
                      if (idx === 0) return <td key={idx} style={{ fontWeight: 'bold', whiteSpace: 'nowrap' }}>Totales ({filteredAndSortedData.length})</td>;
                      const subtotalVal = subtotals[key];
                      if (subtotalVal !== null && subtotalVal !== undefined) {
                        const formattedSub = Math.abs(Number(subtotalVal)) < 0.005 ? '$ 0,00' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(subtotalVal);
                        return <td key={idx} style={{ fontWeight: 'bold', whiteSpace: 'nowrap' }}>{formattedSub}</td>;
                      }
                      return <td key={idx}></td>;
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : (
          <p style={{ textAlign: 'center', padding: '20px' }}>No hay datos de resumen para esta serie.</p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
          <button type="button" className="btn-primary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default SeriesPage;

// Edit Modal Component
const EditSerieModal = ({ initialData, onClose, onSubmit, isLoading, comisionesDeuda, queryClient }) => {
  const [formData, setFormData] = useState({
    name: initialData.name || '',
    fecha_suscripcion: initialData.fecha_suscripcion || '',
    tna: initialData.tna ? (initialData.tna * 100).toFixed(2) : '',
    plazo: initialData.plazo || '',
    comision: initialData.comision || false,
  });

  // Local state for comisiones list (starts with existing ones)
  const [comisionesAsociadas, setComisionesAsociadas] = useState(initialData.comisiones || []);
  const [selectedNewComision, setSelectedNewComision] = useState('');
  const [comisionLoading, setComisionLoading] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    const data = {
      name: formData.name,
      fecha_suscripcion: formData.fecha_suscripcion,
      tna: parseFloat(formData.tna) / 100,
      plazo: parseInt(formData.plazo, 10),
      comision: formData.comision,
    };
    onSubmit(data);
  };

  const handleAddComision = async () => {
    if (!selectedNewComision) return;
    const idComision = parseInt(selectedNewComision, 10);
    // Prevent duplicates
    if (comisionesAsociadas.some(c => c.id_comision === idComision)) {
      alert('Esta comisión ya está asociada a la serie');
      return;
    }
    setComisionLoading(true);
    try {
      const res = await axiosClient.post(`/api/v1/inversores/series/${initialData.id}/comisiones`, { id_comision: idComision });
      // Find the comision object to show details
      const comision = comisionesDeuda?.find(c => c.id === idComision);
      setComisionesAsociadas(prev => [...prev, {
        id_comisiones_serie: res.data.id,
        id_comision: idComision,
        fecha: comision?.fecha || '',
        porcentaje: comision?.porcentaje || 0,
        socio_comercial: comision?.socio_comercial || null
      }]);
      setSelectedNewComision('');
      if (queryClient) queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
    } catch (err) {
      alert(err.response?.data?.detail || 'Error al asociar comisión');
    } finally {
      setComisionLoading(false);
    }
  };

  const handleRemoveComision = async (comisionSerie) => {
    if (!window.confirm('¿Desea quitar esta comisión de la serie?')) return;
    setComisionLoading(true);
    try {
      await axiosClient.delete(`/api/v1/inversores/series/${initialData.id}/comisiones/${comisionSerie.id_comisiones_serie}`);
      setComisionesAsociadas(prev => prev.filter(c => c.id_comisiones_serie !== comisionSerie.id_comisiones_serie));
      if (queryClient) queryClient.invalidateQueries({ queryKey: ['series-deuda'] });
    } catch (err) {
      alert(err.response?.data?.detail || 'Error al quitar comisión');
    } finally {
      setComisionLoading(false);
    }
  };

  // Available comisiones to add (filter out already associated)
  const availableComisiones = comisionesDeuda?.filter(c => !comisionesAsociadas.some(ca => ca.id_comision === c.id)) || [];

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
        <h3 style={{ marginTop: 0, marginBottom: '20px' }}>Editar Serie</h3>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

          <div className="form-group">
            <label>Nombre de la Serie *</label>
            <input
              type="text"
              required
              maxLength="100"
              value={formData.name}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              placeholder="Ej. Serie I"
            />
          </div>

          <div className="form-group">
            <label>Fecha de Suscripción *</label>
            <input
              type="date"
              required
              value={formData.fecha_suscripcion}
              onChange={e => setFormData({ ...formData, fecha_suscripcion: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Tasa Nominal Anual (TNA %) *</label>
            <input
              type="number"
              required
              step="0.01"
              min="0"
              value={formData.tna}
              onChange={e => setFormData({ ...formData, tna: e.target.value })}
              placeholder="Ej. 45.5"
            />
          </div>

          <div className="form-group">
            <label>Plazo (días) *</label>
            <input
              type="number"
              required
              min="1"
              step="1"
              value={formData.plazo}
              onChange={e => setFormData({ ...formData, plazo: e.target.value })}
              placeholder="Ej. 365"
            />
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <label style={{ margin: 0 }}>¿Lleva Comisión?</label>
            <input
              type="checkbox"
              checked={formData.comision}
              onChange={e => setFormData({ ...formData, comision: e.target.checked })}
              style={{ width: '18px', height: '18px' }}
            />
          </div>

          {/* Comisiones Section */}
          {formData.comision && (
            <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px' }}>
              <label style={{ fontWeight: 'bold', display: 'block', marginBottom: '10px' }}>Comisiones Asociadas</label>
              
              {/* Current comisiones list */}
              {comisionesAsociadas.length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 10px 0' }}>No hay comisiones asociadas.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
                  {comisionesAsociadas.map(cs => (
                    <div key={cs.id_comisiones_serie} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '6px', padding: '8px 10px'
                    }}>
                      <span style={{ fontSize: '13px' }}>
                        <strong>{cs.socio_comercial || `ID ${cs.id_comision}`}</strong>
                        {' — '}{(cs.porcentaje * 100).toFixed(2)}% ({cs.fecha})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveComision(cs)}
                        disabled={comisionLoading}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--error)', padding: '2px' }}
                        title="Quitar comisión"
                      >
                        <MinusCircle size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Add new comision */}
              {availableComisiones.length > 0 && (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <select
                    value={selectedNewComision}
                    onChange={e => setSelectedNewComision(e.target.value)}
                    style={{ flex: 1, padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', backgroundColor: 'var(--surface-color)', color: 'var(--text-primary)' }}
                  >
                    <option value="">Agregar comisión...</option>
                    {availableComisiones.map(c => (
                      <option key={c.id} value={c.id}>
                        ID {c.id} — {(c.porcentaje * 100).toFixed(2)}% — {c.fecha}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddComision}
                    disabled={!selectedNewComision || comisionLoading}
                    className="btn-primary"
                    style={{ padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '4px' }}
                    title="Agregar comisión"
                  >
                    <PlusCircle size={15} /> Agregar
                  </button>
                </div>
              )}
              {availableComisiones.length === 0 && comisionesDeuda?.length > 0 && (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '8px 0 0 0' }}>Todas las comisiones disponibles ya están asociadas.</p>
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isLoading}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={isLoading}>
              {isLoading ? 'Guardando...' : 'Guardar Cambios'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
