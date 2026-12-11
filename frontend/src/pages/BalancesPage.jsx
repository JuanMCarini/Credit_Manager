import React, { useState, useMemo } from 'react';
import axiosClient, { downloadFile } from '../api/axiosClient';
import ExportExcelButton from '../components/ExportExcelButton';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { getLocalDateISO } from '../utils/dates';

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const MORA_TRAMO_RANGES = {
  '1-30': { min: 1, max: 30 },
  '31-60': { min: 31, max: 60 },
  '61-90': { min: 61, max: 90 },
  '91-180': { min: 91, max: 180 },
  '181-365': { min: 181, max: 365 },
  '366+': { min: 366, max: null },
  '1-60': { min: 1, max: 60 },
  '1-90': { min: 1, max: 90 },
  '1-180': { min: 1, max: 180 },
  '1-365': { min: 1, max: 365 },
  '31+': { min: 31, max: null },
  '61+': { min: 61, max: null },
  '91+': { min: 91, max: null },
  '181+': { min: 181, max: null },
};

const TRAMO_MORA_ORDER = {
  'Al día': 0,
  '1 - 30 días': 1,
  '31 - 60 días': 2,
  '61 - 90 días': 3,
  '91 - 180 días': 4,
  '181 - 365 días': 5,
  '> 365 días': 6,
};

const getTramoMoraOrder = (val) => {
  if (val === null || val === undefined || val === '') return null;
  return val in TRAMO_MORA_ORDER ? TRAMO_MORA_ORDER[val] : 999;
};

const compareTramoMora = (a, b) =>
  (TRAMO_MORA_ORDER[a] ?? 999) - (TRAMO_MORA_ORDER[b] ?? 999);

const BalancesPage = () => {
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [activeGroups, setActiveGroups] = useState([]);
  const [reportDate, setReportDate] = useState(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [filters, setFilters] = useState({
    fecha: getLocalDateISO(),
    conSaldo: true,
    propias: '',
    moroso: '',
    tramoMora: '',
    diasMoraMin: '',
    diasMoraMax: '',
  });

  const availableGroups = {
    credito: 'ID Crédito',
    clientes: 'Cliente',
    carteras: 'Cartera',
    socios: 'Proveedor/Socio',
    originador: 'Originador',
    vencimientos: 'Vencimiento',
    dueno: 'Dueño',
    recurso: 'Recurso',
    iva: 'Tasa IVA',
    estado_credito: 'Estado Crédito',
    tramo_mora: 'Tramo de Mora',
  };

  const [selectedGroupings, setSelectedGroupings] = useState([]);

  const handleGroupChange = (key) => {
    setSelectedGroupings(prev => {
      if (prev.includes(key)) {
        return prev.filter(k => k !== key);
      } else {
        return [...prev, key];
      }
    });
  };

  const handleMorosoChange = (value) => {
    setFilters(prev => {
      if (value === 'false' || value === '') {
        return {
          ...prev,
          moroso: value,
          tramoMora: '',
          diasMoraMin: '',
          diasMoraMax: '',
        };
      }
      return {
        ...prev,
        moroso: value,
      };
    });
  };

  const handleTramoMoraChange = (value) => {
    setFilters(prev => {
      if (value === '') {
        return {
          ...prev,
          tramoMora: '',
          diasMoraMin: '',
          diasMoraMax: '',
        };
      }
      if (value === 'custom') {
        return {
          ...prev,
          moroso: 'true',
          tramoMora: 'custom',
        };
      }
      return {
        ...prev,
        moroso: 'true',
        tramoMora: value,
        diasMoraMin: '',
        diasMoraMax: '',
      };
    });
  };

  const validateMoraRange = () => {
    if (filters.moroso !== 'false' && filters.tramoMora === 'custom') {
      if (
        filters.diasMoraMin !== '' &&
        filters.diasMoraMax !== '' &&
        Number(filters.diasMoraMin) > Number(filters.diasMoraMax)
      ) {
        alert('El mínimo de días de mora no puede ser mayor que el máximo.');
        return false;
      }
    }
    return true;
  };

  const buildParams = () => {
    const params = new URLSearchParams();
    if (filters.fecha) params.append('fecha', filters.fecha);
    if (!filters.conSaldo) params.append('con_saldo', 'false');
    if (filters.propias !== '') params.append('propias', filters.propias);
    if (filters.moroso !== '') params.append('moroso', filters.moroso);

    if (filters.moroso !== 'false' && filters.tramoMora) {
      if (filters.tramoMora === 'custom') {
        if (filters.diasMoraMin !== '') params.append('dias_mora_min', filters.diasMoraMin);
        if (filters.diasMoraMax !== '') params.append('dias_mora_max', filters.diasMoraMax);
      } else if (MORA_TRAMO_RANGES[filters.tramoMora]) {
        const { min, max } = MORA_TRAMO_RANGES[filters.tramoMora];
        if (min !== null) params.append('dias_mora_min', String(min));
        if (max !== null) params.append('dias_mora_max', String(max));
      }
    }

    if (selectedGroupings.length > 0) {
      params.append('agrupar', 'true');
      params.append('agrupadores', selectedGroupings.join(','));
    }
    return params;
  };

  const isGrouping = activeGroups.length > 0;

  const columns = useMemo(() => {
    const groupTypeMap = {
      'ID Credito': 'list',
      'CUIL Cliente': 'text',
      'ID Cartera': 'list',
      'Proveedor': 'list',
      'Originador': 'list',
      'Fecha Vencimiento': 'date',
      'Dueño': 'list',
      'recurso': 'list',
      'iva_operado': 'list',
      'Estado Credito': 'list',
      'Tramo de Mora': 'list',
    };

    const baseCols = isGrouping
      ? activeGroups.map((g) => {
          const type = groupTypeMap[g.id] || 'text';
          if (g.id === 'recurso' || g.id === 'iva_operado') {
            return {
              key: g.id,
              label: g.label,
              type,
              accessor: (row) =>
                row[g.id] === true ? 'Sí' : row[g.id] === false ? 'No' : (row[g.id] ?? null),
            };
          }
          if (g.id === 'Tramo de Mora') {
            return {
              key: g.id,
              label: g.label,
              type,
              sortAccessor: (row) => getTramoMoraOrder(row[g.id]),
              optionComparator: compareTramoMora,
            };
          }
          return { key: g.id, label: g.label, type };
        })
      : [
          { key: 'ID Credito', label: 'ID Crédito', type: 'list' },
          { key: 'Proveedor', label: 'Proveedor', type: 'list' },
          { key: 'Originador', label: 'Originador', type: 'list' },
          { key: 'CUIL Cliente', label: 'Cliente CUIL', type: 'text' },
          { key: 'ID Cartera', label: 'Cartera', type: 'list' },
          { key: 'Nro. Cuota', label: 'Nro. Cuota', type: 'number' },
          { key: 'Fecha Vencimiento', label: 'Fecha Vencimiento', type: 'date' },
          { key: 'Estado Credito', label: 'Estado Crédito', type: 'list' },
          { key: 'Días de Mora', label: 'Días de Mora', type: 'number' },
          {
            key: 'Tramo de Mora',
            label: 'Tramo de Mora',
            type: 'list',
            sortAccessor: (row) => getTramoMoraOrder(row['Tramo de Mora']),
            optionComparator: compareTramoMora,
          },
        ];

    return baseCols.concat([
      { key: 'Capital', label: 'Capital', type: 'number' },
      { key: 'Interés', label: 'Interés', type: 'number' },
      { key: 'IVA', label: 'IVA', type: 'number' },
      {
        key: 'Total',
        label: 'Total Saldo',
        type: 'number',
        accessor: (row) => row.Total ?? row.total,
      },
    ]);
  }, [isGrouping, activeGroups]);

  const {
    filters: tableFilters,
    setFilter: setTableFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    hasEmptyOptions,
    sortedData,
    sortConfig,
    setSortConfig,
    toggleSort,
  } = useTableFilters(results, columns, {
    sortCycle: 'tri-state',
    treatDashAsEmpty: true,
  });

  const handleConsultar = async (e) => {
    e.preventDefault();
    if (!validateMoraRange()) return;
    setLoading(true);
    try {
      const params = buildParams();
      const res = await axiosClient.get(`/api/v1/reports/balances?${params}`);
      
      const groupMapper = {
        credito: { id: 'ID Credito', label: 'ID Crédito' },
        clientes: { id: 'CUIL Cliente', label: 'Cliente' },
        carteras: { id: 'ID Cartera', label: 'Cartera' },
        socios: { id: 'Proveedor', label: 'Proveedor/Socio' },
        originador: { id: 'Originador', label: 'Originador' },
        vencimientos: { id: 'Fecha Vencimiento', label: 'Vencimiento' },
        dueno: { id: 'Dueño', label: 'Dueño' },
        recurso: { id: 'recurso', label: 'Recurso' },
        iva: { id: 'iva_operado', label: 'Tasa IVA' },
        estado_credito: { id: 'Estado Credito', label: 'Estado Crédito' },
        tramo_mora: { id: 'Tramo de Mora', label: 'Tramo de Mora' },
      };
      
      const newActiveGroups = selectedGroupings.map(k => groupMapper[k]);
      setActiveGroups(newActiveGroups);
      setResults(res.data);
      clearAllFilters();
      setSortConfig({ key: null, direction: null });
      setReportDate(filters.fecha ? new Date(filters.fecha + 'T00:00:00') : new Date());
      setHasSearched(true);
    } catch (error) {
      alert("Error: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleExportarExcel = async () => {
    if (!validateMoraRange()) return;
    try {
      const params = buildParams();
      await downloadFile(`/api/v1/reports/balances/excel`, params, 'reporte_saldos.xlsx');
    } catch (error) {
      alert("Error descargando Excel: " + error.message);
    }
  };

  const totals = useMemo(() => {
    return sortedData.reduce((acc, curr) => ({
      capital: acc.capital + (curr.Capital || 0),
      interes: acc.interes + (curr['Interés'] || 0),
      iva: acc.iva + (curr.IVA || 0),
      total: acc.total + (curr.Total ?? curr.total ?? 0)
    }), { capital: 0, interes: 0, iva: 0, total: 0 });
  }, [sortedData]);

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <h2>Reporte de Saldos de Cartera</h2>
        <p>Métricas consolidadas directamente del Core Engine de base de datos.</p>
      </header>

      <div className="controls-panel glass-panel form-container" style={{ marginBottom: '32px' }}>
        <form onSubmit={handleConsultar} className="balances-controls" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', gap: '24px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="form-group inline" style={{ marginBottom: 0, flexDirection: 'row', alignItems: 'center' }}>
              <label style={{ marginRight: '8px' }}>Fecha de Corte:</label>
              <input type="date" value={filters.fecha} onChange={e => setFilters({...filters, fecha: e.target.value})} style={{ width: 'auto' }} />
            </div>

            <div className="filters-options" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center', background: 'rgba(0,0,0,0.2)', padding: '10px', borderRadius: 'var(--radius-sm)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={filters.conSaldo} onChange={e => setFilters({...filters, conSaldo: e.target.checked})} /> Con Saldo Deudor
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                Propiedad:
                <select value={filters.propias} onChange={e => setFilters({...filters, propias: e.target.value})} style={{ marginLeft: '8px', padding: '4px', width: 'auto' }}>
                  <option value="">Todas</option>
                  <option value="true">Propias</option>
                  <option value="false">Terceros</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                Estado Mora:
                <select
                  aria-label="Estado Mora"
                  value={filters.moroso}
                  onChange={e => handleMorosoChange(e.target.value)}
                  style={{ marginLeft: '8px', padding: '4px', width: 'auto' }}
                >
                  <option value="">Todos</option>
                  <option value="true">Morosos</option>
                  <option value="false">No Morosos (Al día)</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                Morosidad:
                <select
                  aria-label="Tramo de Morosidad"
                  value={filters.tramoMora}
                  onChange={e => handleTramoMoraChange(e.target.value)}
                  disabled={filters.moroso === 'false'}
                  style={{ marginLeft: '8px', padding: '4px', width: 'auto' }}
                >
                  <option value="">{filters.moroso === 'false' ? 'Al día (0 días)' : 'Todos los tramos'}</option>
                  <optgroup label="Tramos de Mora">
                    <option value="1-30">1 a 30 días</option>
                    <option value="31-60">31 a 60 días</option>
                    <option value="61-90">61 a 90 días</option>
                    <option value="91-180">91 a 180 días</option>
                    <option value="181-365">181 a 365 días</option>
                    <option value="366+">Más de 365 días</option>
                  </optgroup>
                  <optgroup label="Acumulados">
                    <option value="1-60">1 a 60 días</option>
                    <option value="1-90">1 a 90 días</option>
                    <option value="1-180">1 a 180 días</option>
                    <option value="1-365">1 a 365 días</option>
                    <option value="31+">Más de 30 días</option>
                    <option value="61+">Más de 60 días</option>
                    <option value="91+">Más de 90 días</option>
                    <option value="181+">Más de 180 días</option>
                  </optgroup>
                  <optgroup label="Personalizado">
                    <option value="custom">Rango personalizado...</option>
                  </optgroup>
                </select>
              </label>
              {filters.moroso !== 'false' && filters.tramoMora === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    Desde (días):
                    <input
                      type="number"
                      min="1"
                      placeholder="1"
                      aria-label="Días de mora desde"
                      value={filters.diasMoraMin}
                      onChange={e => setFilters({ ...filters, diasMoraMin: e.target.value })}
                      style={{ width: '72px', padding: '4px' }}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    Hasta (días):
                    <input
                      type="number"
                      min="1"
                      placeholder="60"
                      aria-label="Días de mora hasta"
                      value={filters.diasMoraMax}
                      onChange={e => setFilters({ ...filters, diasMoraMax: e.target.value })}
                      style={{ width: '72px', padding: '4px' }}
                    />
                  </label>
                </div>
              )}
            </div>
          </div>

          <div className="input-group">
            <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>Agrupar por (el orden de selección define la jerarquía):</label>
            
            {selectedGroupings.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Orden:</span>
                {selectedGroupings.map((key, index) => (
                  <React.Fragment key={`pill-${key}`}>
                    <div style={{ 
                      background: 'var(--accent-primary)', 
                      color: 'white', 
                      padding: '4px 12px', 
                      borderRadius: '16px',
                      fontSize: '0.85rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}>
                      <span style={{ opacity: 0.7 }}>{index + 1}.</span> 
                      {availableGroups[key]}
                      <button type="button" onClick={() => handleGroupChange(key)} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: '0 0 0 4px', fontSize: '1rem', lineHeight: 1 }}>&times;</button>
                    </div>
                    {index < selectedGroupings.length - 1 && <span style={{ color: 'var(--text-secondary)' }}>&gt;</span>}
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="grouping-options" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', background: 'rgba(0,0,0,0.2)', padding: '10px', borderRadius: 'var(--radius-sm)' }}>
              {Object.entries(availableGroups).map(([key, label]) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={selectedGroupings.includes(key)} onChange={() => handleGroupChange(key)} /> 
                  {label}
                </label>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
            <button type="button" className="btn-secondary" onClick={handleExportarExcel} style={{ minWidth: '150px' }}>
               Descargar Excel
            </button>
            <button type="submit" className="btn-primary" disabled={loading} style={{ minWidth: '200px' }}>
              {loading ? "Consultando..." : "Consultar Reporte"}
            </button>
          </div>
        </form>
      </div>

      {hasSearched && (
        <div className="table-container glass-panel fade-in" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)' }}>Resultados del Reporte</h3>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <ClearFiltersButton activeCount={activeFilterCount} onClear={clearAllFilters} style={{ height: '100%', padding: '0 12px' }} />
              <ExportExcelButton data={results} filteredData={sortedData} filename="balances_export" />
            </div>
          </div>
          <div className="table-responsive" style={{ maxHeight: '500px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col.key} onClick={() => toggleSort(col.key)} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                      {col.label} <SortIcon columnKey={col.key} sortConfig={sortConfig} />
                      <div onClick={e => e.stopPropagation()}>
                        {col.type === 'date' ? (
                          <ExcelDateFilter 
                            availableDates={availableOptions[col.key] || []}
                            selectedDates={tableFilters[col.key] || []}
                            onChange={dates => setTableFilter(col.key, dates)}
                          />
                        ) : col.type === 'list' ? (
                          <ExcelListFilter 
                            availableOptions={availableOptions[col.key] || []}
                            selectedOptions={tableFilters[col.key] || []}
                            onChange={vals => setTableFilter(col.key, vals)}
                            title="Filtrar..."
                          />
                        ) : col.type === 'number' ? (
                          <ExcelNumberRangeFilter
                            selectedRange={tableFilters[col.key] || {}}
                            onChange={range => setTableFilter(col.key, range)}
                          />
                        ) : (
                          <ExcelTextFilter
                            value={tableFilters[col.key] || ''}
                            onChange={val => setTableFilter(col.key, val)}
                            placeholder="Filtrar..."
                            title={`Filtrar ${col.label}...`}
                            hasEmpty={Boolean(hasEmptyOptions[col.key])}
                          />
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedData.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="text-center empty-state">No se encontraron saldos que coincidan con los filtros.</td>
                  </tr>
                ) : (
                  sortedData.map((row, i) => {
                    let colorTotal = "var(--accent-secondary)";
                    if (row['Fecha Vencimiento']) {
                      const vto = new Date(row['Fecha Vencimiento'] + 'T00:00:00');
                      const cutoff = new Date(reportDate);
                      cutoff.setHours(0, 0, 0, 0);
                      if (vto < cutoff) colorTotal = "var(--error)";
                    }

                    if (isGrouping) {
                      return (
                        <tr key={i}>
                          {activeGroups.map((g, gi) => (
                            <td key={gi}>
                              {row[g.id] === true
                                ? 'Sí'
                                : row[g.id] === false
                                ? 'No'
                                : (row[g.id] !== undefined && row[g.id] !== null)
                                ? row[g.id]
                                : '-'}
                            </td>
                          ))}
                          <td>{formatCurrency(row.Capital || 0)}</td>
                          <td>{formatCurrency(row['Interés'] || 0)}</td>
                          <td>{formatCurrency(row.IVA || 0)}</td>
                          <td style={{ fontWeight: 600, color: colorTotal }}>{formatCurrency(row.Total ?? row.total ?? 0)}</td>
                        </tr>
                      );
                    } else {
                      return (
                        <tr key={i}>
                          <td>{row['ID Credito'] || '-'}</td>
                          <td>{row.Proveedor || '-'}</td>
                          <td>{row.Originador || '-'}</td>
                          <td>{row['CUIL Cliente'] || '-'}</td>
                          <td>{row['ID Cartera'] || '-'}</td>
                          <td>{row['Nro. Cuota'] || '-'}</td>
                          <td>{row['Fecha Vencimiento'] || '-'}</td>
                          <td>{row['Estado Credito'] || '-'}</td>
                          <td>{row['Días de Mora'] !== undefined && row['Días de Mora'] !== null ? row['Días de Mora'] : '-'}</td>
                          <td>{row['Tramo de Mora'] || '-'}</td>
                          <td>{formatCurrency(row.Capital || 0)}</td>
                          <td>{formatCurrency(row['Interés'] || 0)}</td>
                          <td>{formatCurrency(row.IVA || 0)}</td>
                          <td style={{ fontWeight: 600, color: colorTotal }}>{formatCurrency(row.Total ?? row.total ?? 0)}</td>
                        </tr>
                      );
                    }
                  })
                )}
              </tbody>
              {sortedData.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={columns.length - 4} style={{ textAlign: 'right' }}>TOTALES VISIBLES:</td>
                    <td>{formatCurrency(totals.capital)}</td>
                    <td>{formatCurrency(totals.interes)}</td>
                    <td>{formatCurrency(totals.iva)}</td>
                    <td style={{ color: 'var(--accent-secondary)' }}>{formatCurrency(totals.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </section>
  );
};

export default BalancesPage;
