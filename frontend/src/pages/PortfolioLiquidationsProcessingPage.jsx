import { useState, useEffect, useCallback } from 'react';
import axiosClient from '../api/axiosClient';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import ExportExcelButton from '../components/ExportExcelButton';
import ProcesosCobranzaSelector from '../components/ProcesosCobranzaSelector';

const PREVIEW_LIQUIDACIONES_COLUMNS = [
  { key: 'cuota_id', label: 'Cuota ID' },
  { key: 'cartera_id', label: 'Cartera ID' },
  { key: 'cobranza_id', label: 'Cobranza ID' },
  { key: 'fecha_emision_cobranza', label: 'Fecha Emisión Cob.' },
  { key: 'tipo_liquidacion', label: 'Tipo Liquidación' },
  { key: 'credito_id', label: 'Crédito ID' },
  { key: 'id_externo', label: 'ID Externo' },
  { key: 'nro_cuota', label: 'Nro Cuota' },
  { key: 'fecha_vencimiento', label: 'Vencimiento' },
  { key: 'capital', label: 'Capital' },
  { key: 'interes', label: 'Interés' },
  { key: 'iva', label: 'IVA' },
  { key: 'total', label: 'Total', format: (_, row) => Number(row.capital || 0) + Number(row.interes || 0) + Number(row.iva || 0) }
];

const PREVIEW_FILTER_COLUMNS = [
  { key: 'cuota_id', type: 'number' },
  { key: 'cartera_id', type: 'number' },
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
  {
    key: 'total',
    type: 'number',
    accessor: (row) => Number(row.capital || 0) + Number(row.interes || 0) + Number(row.iva || 0),
  },
];

const PortfolioLiquidationsProcessingPage = () => {
  const [formData, setFormData] = useState({
    identificador: 'CLIENTE ID',
    id_val: '',
    fecha_corte: '',
    fecha_vencimiento_desde: '',
    fecha_vencimiento_hasta: '',
    con_recurso: false,
    procesos_cobranza_id: []
  });
  
  const [previewData, setPreviewData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [compradores, setCompradores] = useState([]);
  const [procesos, setProcesos] = useState([]);

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    filteredData,
    sortedData,
    sortConfig,
    setSortConfig,
    toggleSort,
  } = useTableFilters(previewData || [], PREVIEW_FILTER_COLUMNS, {
    treatDashAsEmpty: true,
  });

  const fetchCompradores = useCallback(async () => {
    try {
      const res = await axiosClient.get('/api/v1/liquidaciones/compradores');
      setCompradores(res.data);
      if (res.data.length > 0) {
        setFormData(prev => ({ 
          ...prev, 
          id_val: prev.id_val || res.data[0].id.toString() 
        }));
      }
    } catch (error) {
      console.error("Error fetching compradores:", error);
    }
  }, []);

  const fetchProcesos = useCallback(async () => {
    try {
      const res = await axiosClient.get(`/api/v1/procesos?t=${Date.now()}`);
      // Filter only actual collection processes (MASIVO_CSV, INDIVIDUAL, RECURSO), excluding liquidation processes and reverted/failed ones
      const validProcesos = (res.data || []).filter(p => 
        ['MASIVO_CSV', 'INDIVIDUAL', 'RECURSO'].includes(p.Tipo) &&
        p.Estado !== 'REVERTIDO' &&
        p.Estado !== 'FALLIDO'
      );
      setProcesos(validProcesos);
    } catch (error) {
      console.error("Error fetching procesos:", error);
    }
  }, []);

  useEffect(() => {
    fetchCompradores();
    fetchProcesos();
  }, [fetchCompradores, fetchProcesos]);

  // Keep id_val in sync whenever compradores load
  useEffect(() => {
    if (compradores.length > 0 && !formData.id_val) {
      setFormData(prev => ({ ...prev, id_val: compradores[0].id.toString() }));
    }
  }, [compradores, formData.id_val]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handlePreview = async (e) => {
    e.preventDefault();
    setLoading(true);
    setPreviewData(null);
    clearAllFilters();
    setSortConfig({ key: null, direction: null });

    const targetIdVal = formData.id_val || (compradores.length > 0 ? compradores[0].id.toString() : '');
    if (!targetIdVal) {
      alert("Por favor seleccione un socio comprador.");
      setLoading(false);
      return;
    }

    if (formData.id_val !== targetIdVal) {
      setFormData(prev => ({ ...prev, id_val: targetIdVal }));
    }

    try {
      const payload = {
        ...formData,
        id_val: targetIdVal.includes(',') 
          ? targetIdVal.split(',').map(s => s.trim()) 
          : targetIdVal,
        fecha_corte: formData.fecha_corte || null,
        fecha_vencimiento_desde: formData.fecha_vencimiento_desde || null,
        fecha_vencimiento_hasta: formData.fecha_vencimiento_hasta || null,
        con_recurso: formData.con_recurso,
        procesos_cobranza_id: formData.procesos_cobranza_id && formData.procesos_cobranza_id.length > 0 
          ? formData.procesos_cobranza_id 
          : null
      };
      const res = await axiosClient.post('/api/v1/liquidaciones/preview', payload);
      setPreviewData(res.data);
    } catch (error) {
      alert("Error en la previsualización: " + (error.response?.data?.detail || error.message));
    } finally {
      setLoading(false);
    }
  };

  const handleProcess = async () => {
    if (!window.confirm("¿Estás seguro de procesar estas liquidaciones? Esta acción impactará en la base de datos.")) {
      return;
    }
    
    setProcessing(true);
    const targetIdVal = formData.id_val || (compradores.length > 0 ? compradores[0].id.toString() : '');
    try {
      const payload = {
        ...formData,
        id_val: targetIdVal.includes(',') 
          ? targetIdVal.split(',').map(s => s.trim()) 
          : targetIdVal,
        fecha_corte: formData.fecha_corte || null,
        fecha_vencimiento_desde: formData.fecha_vencimiento_desde || null,
        fecha_vencimiento_hasta: formData.fecha_vencimiento_hasta || null,
        con_recurso: formData.con_recurso,
        procesos_cobranza_id: formData.procesos_cobranza_id && formData.procesos_cobranza_id.length > 0 
          ? formData.procesos_cobranza_id 
          : null
      };
      await axiosClient.post('/api/v1/liquidaciones/procesar', payload);
      alert("Liquidaciones procesadas exitosamente.");
      setPreviewData(null);
      clearAllFilters();
      setSortConfig({ key: null, direction: null });
      // Reset form maintaining first comprador selected
      setFormData({
        identificador: 'CLIENTE ID',
        id_val: compradores.length > 0 ? compradores[0].id.toString() : '',
        fecha_corte: '',
        fecha_vencimiento_desde: '',
        fecha_vencimiento_hasta: '',
        con_recurso: false,
        procesos_cobranza_id: []
      });
      // Refresh processes
      fetchProcesos();
    } catch (error) {
      alert("Error al procesar: " + (error.response?.data?.detail || error.message));
    } finally {
      setProcessing(false);
    }
  };

  const totalCapital = filteredData.reduce((acc, curr) => acc + Number(curr.capital || 0), 0);
  const totalInteres = filteredData.reduce((acc, curr) => acc + Number(curr.interes || 0), 0);
  const totalIva = filteredData.reduce((acc, curr) => acc + Number(curr.iva || 0), 0);
  const totalGeneral = totalCapital + totalInteres + totalIva;

  const formatMoney = (amount) => {
    return '$ ' + new Intl.NumberFormat('es-AR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number(amount));
  };

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <div>
          <h2>Procesar Nuevas Liquidaciones</h2>
          <p>Consulta y genera liquidaciones para socios comerciales en base a la cobranza registrada y los vencimientos.</p>
        </div>
      </header>

      <div className="glass-panel" style={{ padding: '24px', marginBottom: '24px' }}>
        <form onSubmit={handlePreview} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', alignItems: 'end' }}>
          
          <div className="form-group">
            <label>Tipo de Identificador</label>
            <select name="identificador" value={formData.identificador} onChange={handleInputChange} required className="form-control" disabled>
              <option value="CLIENTE ID">Socio ID</option>
            </select>
          </div>

          <div className="form-group">
            <label>Socio Comprador</label>
            <select 
              name="id_val" 
              value={formData.id_val || (compradores.length > 0 ? compradores[0].id.toString() : '')} 
              onChange={handleInputChange} 
              required 
              className="form-control"
            >
              {compradores.map(c => (
                <option key={c.id} value={c.id.toString()}>
                  {c.razon_social} (CUIT: {c.cuit})
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>Fecha de Corte (opcional)</label>
            <input type="date" name="fecha_corte" value={formData.fecha_corte} onChange={handleInputChange} className="form-control" />
          </div>

          <div className="form-group">
            <label>Tipo de Operación</label>
            <div style={{ display: 'flex', alignItems: 'center', height: '42px' }}>
              <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer', gap: '8px', fontSize: '14px', color: 'var(--text-primary)' }}>
                <div className="toggle-switch">
                  <input 
                    type="checkbox" 
                    checked={formData.con_recurso} 
                    onChange={(e) => setFormData(prev => ({ ...prev, con_recurso: e.target.checked }))}
                  />
                  <span className="slider"></span>
                </div>
                {formData.con_recurso ? 'Operaciones Con Recurso' : 'Operaciones Sin Recurso'}
              </label>
            </div>
          </div>

          <div className="form-group">
            <label>Vencimiento Desde (opcional)</label>
            <input type="date" name="fecha_vencimiento_desde" value={formData.fecha_vencimiento_desde} onChange={handleInputChange} className="form-control" />
          </div>

          <div className="form-group">
            <label>Vencimiento Hasta (opcional)</label>
            <input type="date" name="fecha_vencimiento_hasta" value={formData.fecha_vencimiento_hasta} onChange={handleInputChange} className="form-control" />
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Procesos de Cobranza (Opcional)</span>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                {procesos.length} proceso{procesos.length !== 1 ? 's' : ''} disponible{procesos.length !== 1 ? 's' : ''}
              </span>
            </label>
            <ProcesosCobranzaSelector 
              procesos={procesos}
              selectedIds={formData.procesos_cobranza_id}
              onChange={(newIds) => setFormData(prev => ({ ...prev, procesos_cobranza_id: newIds }))}
              placeholder="Todos los procesos (Sin filtro - se procesarán todas las cobranzas pendientes)"
            />
          </div>

          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
            <button type="submit" className="btn-primary" disabled={loading || processing}>
              {loading ? '⏳ Consultando...' : 'Previsualizar Liquidaciones'}
            </button>
          </div>
        </form>
      </div>

      {previewData && (
        <div className="glass-panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '16px', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, color: 'var(--text-primary)', flexShrink: 0 }}>Resultado de la Previsualización</h3>
            
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
              <ClearFiltersButton
                activeCount={activeFilterCount}
                onClear={clearAllFilters}
                style={{ height: '100%', padding: '0 12px' }}
              />
              <ExportExcelButton 
                data={previewData} 
                filteredData={sortedData} 
                filename="preview_liquidaciones_export" 
                columns={PREVIEW_LIQUIDACIONES_COLUMNS}
              />
              <button 
                className="btn-primary" 
              style={{ 
                background: 'linear-gradient(135deg, #10b981, #059669)', 
                color: 'white', 
                fontWeight: 'bold', 
                padding: '12px 28px', 
                fontSize: '1.05rem',
                boxShadow: '0 4px 15px rgba(16, 185, 129, 0.4)',
                border: 'none',
                borderRadius: '8px',
                transition: 'all 0.3s ease',
                cursor: processing || previewData.length === 0 ? 'not-allowed' : 'pointer',
                opacity: processing || previewData.length === 0 ? 0.6 : 1
              }} 
              onClick={handleProcess} 
              disabled={processing || previewData.length === 0}
              onMouseOver={(e) => {
                if (!processing && previewData.length > 0) {
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 6px 20px rgba(16, 185, 129, 0.6)';
                }
              }}
              onMouseOut={(e) => {
                if (!processing && previewData.length > 0) {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = '0 4px 15px rgba(16, 185, 129, 0.4)';
                }
              }}
            >
              {processing ? '⏳ Procesando...' : '🚀 Confirmar y Ejecutar Transacciones'}
            </button>
            </div>
          </div>

          <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
            <table className="data-table" style={{ position: 'relative' }}>
              <thead style={{position: 'sticky', top: 0, zIndex: 10, backgroundColor: 'var(--bg-panel)'}}>
                <tr>
                  <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('cuota_id')}>
                    Cuota ID <SortIcon columnKey="cuota_id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.cuota_id || {}}
                        onChange={(val) => setFilter('cuota_id', val)}
                        title="Filtrar Cuota ID..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('cartera_id')}>
                    Cartera ID <SortIcon columnKey="cartera_id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.cartera_id || {}}
                        onChange={(val) => setFilter('cartera_id', val)}
                        title="Filtrar Cartera ID..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('cobranza_id')}>
                    Cobranza ID <SortIcon columnKey="cobranza_id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.cobranza_id || {}}
                        onChange={(val) => setFilter('cobranza_id', val)}
                        title="Filtrar Cobranza ID..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('fecha_emision_cobranza')}>
                    Fecha Emisión Cob. <SortIcon columnKey="fecha_emision_cobranza" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelDateFilter 
                        availableDates={availableOptions.fecha_emision_cobranza || []}
                        selectedDates={filters.fecha_emision_cobranza || []}
                        onChange={(newDates) => setFilter('fecha_emision_cobranza', newDates)}
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '130px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('tipo_liquidacion')}>
                    Tipo Liquidación <SortIcon columnKey="tipo_liquidacion" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter 
                        availableOptions={availableOptions.tipo_liquidacion || []}
                        selectedOptions={filters.tipo_liquidacion || []}
                        onChange={(newTypes) => setFilter('tipo_liquidacion', newTypes)}
                        title="Filtrar Tipos..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('credito_id')}>
                    Crédito ID <SortIcon columnKey="credito_id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter 
                        availableOptions={availableOptions.credito_id || []}
                        selectedOptions={filters.credito_id || []}
                        onChange={(newIds) => setFilter('credito_id', newIds)}
                        title="Filtrar IDs..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '120px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('id_externo')}>
                    ID Externo <SortIcon columnKey="id_externo" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter 
                        availableOptions={availableOptions.id_externo || []}
                        selectedOptions={filters.id_externo || []}
                        onChange={(newIds) => setFilter('id_externo', newIds)}
                        title="Filtrar Ext..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('nro_cuota')}>
                    Nro Cuota <SortIcon columnKey="nro_cuota" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.nro_cuota || {}}
                        onChange={(val) => setFilter('nro_cuota', val)}
                        title="Filtrar Nro Cuota..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '150px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('fecha_vencimiento')}>
                    Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelDateFilter 
                        availableDates={availableOptions.fecha_vencimiento || []}
                        selectedDates={filters.fecha_vencimiento || []}
                        onChange={(newDates) => setFilter('fecha_vencimiento', newDates)}
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('capital')}>
                    Capital <SortIcon columnKey="capital" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.capital || {}}
                        onChange={(val) => setFilter('capital', val)}
                        title="Filtrar Capital..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('interes')}>
                    Interés <SortIcon columnKey="interes" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.interes || {}}
                        onChange={(val) => setFilter('interes', val)}
                        title="Filtrar Interés..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '100px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('iva')}>
                    IVA <SortIcon columnKey="iva" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.iva || {}}
                        onChange={(val) => setFilter('iva', val)}
                        title="Filtrar IVA..."
                      />
                    </div>
                  </th>
                  <th style={{ minWidth: '110px', cursor: 'pointer', verticalAlign: 'top' }} onClick={() => toggleSort('total')}>
                    Total <SortIcon columnKey="total" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.total || {}}
                        onChange={(val) => setFilter('total', val)}
                        title="Filtrar Total..."
                      />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedData.length === 0 ? (
                  <tr>
                    <td colSpan="13" className="text-center" style={{ padding: '32px 16px' }}>
                      {previewData.length > 0 ? (
                        <div className="empty-state" style={{ color: '#f59e0b', maxWidth: '640px', margin: '0 auto', textAlign: 'center' }}>
                          <p style={{ margin: '0 0 12px 0', fontSize: '1rem', fontWeight: '500' }}>
                            ⚠️ Se obtuvieron <strong>{previewData.length}</strong> liquidaciones, pero están ocultas por los filtros aplicados en las columnas.
                          </p>
                          <ClearFiltersButton
                            activeCount={activeFilterCount}
                            onClear={clearAllFilters}
                            label="Limpiar Filtros de Columnas"
                            style={{ margin: '0 auto' }}
                          />
                        </div>
                      ) : (
                        <div className="empty-state">
                          No se encontraron liquidaciones para los criterios seleccionados. Verifique que existan cobranzas pendientes para este socio y fecha de corte.
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  sortedData.map((l, index) => (
                    <tr key={`${l.cuota_id}-${l.cobranza_id ?? ''}-${index}`}>
                      <td>{l.cuota_id}</td>
                      <td>{l.cartera_id}</td>
                      <td>{l.cobranza_id || '-'}</td>
                      <td>{l.fecha_emision_cobranza || '-'}</td>
                      <td>{l.tipo_liquidacion}</td>
                      <td>{l.credito_id}</td>
                      <td>{l.id_externo || '-'}</td>
                      <td>{l.nro_cuota}</td>
                      <td>{l.fecha_vencimiento}</td>
                      <td>{formatMoney(l.capital)}</td>
                      <td>{formatMoney(l.interes)}</td>
                      <td>{formatMoney(l.iva)}</td>
                      <td>{formatMoney(Number(l.capital) + Number(l.interes) + Number(l.iva))}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan="9" style={{ textAlign: 'right' }}>Totales:</td>
                  <td>{formatMoney(totalCapital)}</td>
                  <td>{formatMoney(totalInteres)}</td>
                  <td>{formatMoney(totalIva)}</td>
                  <td>{formatMoney(totalGeneral)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};

export default PortfolioLiquidationsProcessingPage;
