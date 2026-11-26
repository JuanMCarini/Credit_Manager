import React, { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import axiosClient from '../api/axiosClient';
import ExcelDateFilter from './ExcelDateFilter';
import ExportExcelButton from './ExportExcelButton';
import CobranzaPreviewModal from './CobranzaPreviewModal';
import { getLocalDateISO } from '../utils/dates';

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const ClientCCModal = ({ cuil, clientName, onClose, initialFilterCredito = '', isModal = true }) => {
  const queryClient = useQueryClient();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [processingCobranza, setProcessingCobranza] = useState(false);
  const [previewState, setPreviewState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const [filter, setFilter] = useState({ Credito: String(initialFilterCredito), Cuota: '', Vto: [], Estado: [], Dueno: '' });
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });
  const [showEstadoFilter, setShowEstadoFilter] = useState(false);
  const [anticipadaMode, setAnticipadaMode] = useState(false);
  const [fechaCorte, setFechaCorte] = useState(getLocalDateISO());
  const [fechaPago, setFechaPago] = useState(getLocalDateISO());
  const [tipoCobranza, setTipoCobranza] = useState('COMUN');

  const ESTADOS_DISPONIBLES = ['PENDIENTE', 'CANCELADA', 'MOROSA', 'INCOBRABLE', 'NO COMPRADA'];
  const AVAILABLE_FECHAS_VTO = React.useMemo(() => [...new Set(data.map(c => c.vencimiento).filter(Boolean))], [data]);

  const fetchCC = React.useCallback(async () => {
    try {
      const url = fechaCorte ? `/api/v1/clientes/${cuil}/cuenta_corriente?fecha_corte=${fechaCorte}` : `/api/v1/clientes/${cuil}/cuenta_corriente`;
      const res = await axiosClient.get(url);
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.detail || err.message);
    } finally {
      setLoading(false);
    }
  }, [cuil, fechaCorte]);

  useEffect(() => {
    fetchCC();
  }, [fetchCC]);

  const handleCobrar = async (cuota) => {
    if (!cuota || Number(cuota.saldo_pendiente) <= 0) {
      return;
    }

    setProcessingCobranza(true);
    setConfirmError('');
    try {
      const payload = {
        identificador: "CREDITO_ID",
        id_val: String(cuota.credito_id),
        monto: cuota.saldo_pendiente,
        fecha_pago: anticipadaMode ? fechaCorte : fechaPago,
        fecha_corte: anticipadaMode ? fechaCorte : null,
        anticipada: anticipadaMode,
        tipo_cobranza: !anticipadaMode ? tipoCobranza : undefined
      };

      const res = await axiosClient.post('/api/v1/cobranzas/individual/preview', payload);
      setPreviewState({ payload, preview: res.data });
    } catch (err) {
      alert(`Error al previsualizar cobranza: ${err.response?.data?.detail || err.message}`);
    } finally {
      setProcessingCobranza(false);
    }
  };

  const handleConfirmCobranza = async () => {
    if (!previewState) return;
    setConfirmLoading(true);
    setConfirmError('');
    try {
      await axiosClient.post('/api/v1/cobranzas/individual', previewState.payload);
      setPreviewState(null);
      alert('Cobranza aplicada exitosamente');
      fetchCC();
      queryClient.invalidateQueries({ queryKey: ['cobranzas'] });
      queryClient.invalidateQueries({ queryKey: ['procesos_list'] });
    } catch (err) {
      setConfirmError(err.response?.data?.detail || err.message);
    } finally {
      setConfirmLoading(false);
    }
  };

  const handleClosePreview = () => {
    setPreviewState(null);
    setConfirmError('');
  };

  const handleDeleteCobranza = async (cobranzaId) => {
    if (!window.confirm('¿Está seguro de que desea eliminar esta cobranza? Esta acción revertirá el pago y actualizará los saldos correspondientes.')) {
      return;
    }

    setProcessingCobranza(true);
    try {
      await axiosClient.delete(`/api/v1/cobranzas/${cobranzaId}`);
      alert('Cobranza eliminada exitosamente');
      fetchCC();
    } catch (err) {
      alert(`Error al eliminar cobranza: ${err.response?.data?.detail || err.message}`);
    } finally {
      setProcessingCobranza(false);
    }
  };

  const handleCrearPenalty = async (cuota) => {
    if (!window.confirm(`¿Desea asentar definitivamente la penalidad de ${formatCurrency(cuota.saldo_pendiente)} al crédito #${cuota.credito_id}? Esto creará una cuota real a cobrar.`)) {
      return;
    }

    setProcessingCobranza(true);
    try {
      await axiosClient.post(`/api/v1/creditos/${cuota.credito_id}/penalty`);
      alert('Penalty generado exitosamente');
      fetchCC();
    } catch (err) {
      alert(`Error al generar penalty: ${err.response?.data?.detail || err.message}`);
    } finally {
      setProcessingCobranza(false);
    }
  };

  const handleSort = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') direction = 'desc';
    setSortConfig({ key, direction });
  };

  const handleEstadoToggle = (estado) => {
    setFilter(prev => {
      const current = prev.Estado;
      if (current.includes(estado)) return { ...prev, Estado: current.filter(e => e !== estado) };
      return { ...prev, Estado: [...current, estado] };
    });
  };

  const processedData = React.useMemo(() => {
    let result = [...data].map(c => {
      if (c.estado === 'NO COMPRADA') {
        return { ...c, saldo_pendiente: 0 };
      }
      return c;
    });

    if (anticipadaMode) {
      result = result.map(c => {
        if (c.estado === 'PENDIENTE') {
          let isAfterCorte = true;
          if (c.vencimiento && fechaCorte) {
            const parts = c.vencimiento.split('/');
            if (parts.length === 3) {
              const rowDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
              isAfterCorte = rowDate > fechaCorte;
            }
          }
          if (isAfterCorte) {
            return {
              ...c,
              interes: 0,
              iva: 0,
              total_esperado: c.capital,
              saldo_pendiente: c.capital - (c.total_cobrado || 0)
            };
          }
        }
        return c;
      });
    } else {
      result = result.filter(c => c.estado !== 'PENALTY');
    }
    return result;
  }, [data, anticipadaMode, fechaCorte]);

  const filteredAndSortedData = React.useMemo(() => {
    let result = [...processedData];

    if (filter.Credito) result = result.filter(c => c.credito_id === parseInt(filter.Credito, 10));
    if (filter.Cuota) result = result.filter(c => c.nro_cuota === parseInt(filter.Cuota, 10));
    if (filter.Vto && filter.Vto.length > 0) {
      result = result.filter(c => filter.Vto.includes(c.vencimiento));
    }
    if (filter.Estado.length > 0) result = result.filter(c => filter.Estado.includes(c.estado));
    if (filter.Dueno) result = result.filter(c => c.dueno && c.dueno.toLowerCase().includes(filter.Dueno.toLowerCase()));

    if (sortConfig.key) {
      result.sort((a, b) => {
        let valA = a[sortConfig.key] ?? '';
        let valB = b[sortConfig.key] ?? '';
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
        if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }

    return result;
  }, [processedData, filter, sortConfig]);

  const totals = React.useMemo(() => {
    return filteredAndSortedData.reduce((acc, curr) => {
      let netCapital = curr.capital || 0;
      let netInteres = curr.interes || 0;
      let netPunitorio = curr.int_punitorio || 0;
      let netIva = curr.iva || 0;
      let netTotal = curr.total_esperado || 0;

      if (curr.detalle_cobranzas && curr.detalle_cobranzas.length > 0) {
        curr.detalle_cobranzas.forEach(cob => {
          netCapital -= (cob.capital || 0);
          netInteres -= (cob.interes || 0);
          netIva -= (cob.iva || 0);
          netTotal -= (cob.total || 0);
        });
      }

      return {
        capital: acc.capital + netCapital,
        interes: acc.interes + netInteres,
        int_punitorio: acc.int_punitorio + netPunitorio,
        iva: acc.iva + netIva,
        total_esperado: acc.total_esperado + netTotal,
        total_cobrado: acc.total_cobrado + (curr.total_cobrado || 0),
        saldo_pendiente: acc.saldo_pendiente + (curr.saldo_pendiente || 0)
      };
    }, { capital: 0, interes: 0, int_punitorio: 0, iva: 0, total_esperado: 0, total_cobrado: 0, saldo_pendiente: 0 });
  }, [filteredAndSortedData]);

  const prepareExportData = React.useCallback((list) => {
    const flat = [];
    list.forEach(c => {
      flat.push({
        'ID Crédito': c.credito_id,
        'ID Externo': c.id_externo || '-',
        'Nro Cuota': c.nro_cuota,
        'Tipo Registro': 'CUOTA',
        'Dueño': c.dueno || '-',
        'Estado': c.estado,
        'Vencimiento': c.vencimiento,
        'Fecha Cobranza': '-',
        'Capital': c.capital,
        'Interés': c.interes,
        'Int. Punitorio': c.int_punitorio || 0,
        'IVA': c.iva,
        'Total': c.total_esperado,
        'Total Cobrado': c.total_cobrado ? -c.total_cobrado : 0,
        'Saldo Pendiente': c.estado === 'CANCELADA' || c.estado === 'NO COMPRADA' ? 0 : c.saldo_pendiente
      });
      if (c.detalle_cobranzas && c.detalle_cobranzas.length > 0) {
        c.detalle_cobranzas.forEach(cob => {
          flat.push({
            'ID Crédito': c.credito_id,
            'ID Externo': c.id_externo || '-',
            'Nro Cuota': c.nro_cuota,
            'Tipo Registro': 'COBRANZA',
            'Dueño': c.dueno || '-',
            'Estado': cob.tipo,
            'Vencimiento': c.vencimiento,
            'Fecha Cobranza': cob.fecha,
            'Capital': cob.capital ? -cob.capital : 0,
            'Interés': cob.interes ? -cob.interes : 0,
            'Int. Punitorio': 0,
            'IVA': cob.iva ? -cob.iva : 0,
            'Total': cob.total ? -cob.total : 0,
            'Total Cobrado': 0,
            'Saldo Pendiente': 0
          });
        });
      }
    });
    return flat;
  }, []);

  const exportAllData = React.useMemo(() => prepareExportData(processedData), [processedData, prepareExportData]);
  const exportFilteredData = React.useMemo(() => prepareExportData(filteredAndSortedData), [filteredAndSortedData, prepareExportData]);

  const SortIcon = ({ columnKey }) => {
    if (sortConfig.key !== columnKey) return <span style={{ opacity: 0.3, marginLeft: '5px' }}>↕</span>;
    return <span style={{ marginLeft: '5px' }}>{sortConfig.direction === 'asc' ? '↑' : '↓'}</span>;
  };

  const content = (
      <div className="glass-panel" style={{
        width: '100%', maxWidth: isModal ? '1200px' : '100%', 
        height: isModal ? '90vh' : 'auto', 
        minHeight: isModal ? 'auto' : '800px',
        display: 'flex', flexDirection: 'column',
        position: 'relative', padding: '24px', animation: isModal ? 'none' : 'fadeIn 0.3s'
      }}>
        {isModal && (
          <button onClick={onClose} style={{
            position: 'absolute', top: '15px', right: '15px', background: 'none', border: 'none',
            color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '20px', zIndex: 100
          }}>✕</button>
        )}
        
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px', flexWrap: 'wrap', gap: '16px', flexShrink: 0 }}>
          <h2 style={{ margin: 0, fontFamily: 'var(--font-heading)' }}>
            Cuenta Corriente Unificada: {clientName ? `${clientName} (CUIL: ${cuil})` : cuil}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', background: 'rgba(255,255,255,0.05)', padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderRight: '1px solid rgba(255,255,255,0.1)', paddingRight: '16px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} title="Fecha base para evaluar dueños y saldos esperados">Fecha Eval:</span>
              <input 
                type="date" 
                value={fechaCorte} 
                onChange={(e) => setFechaCorte(e.target.value)}
                style={{ padding: '4px 8px', fontSize: '12px', width: 'auto' }}
              />
            </div>
            <ExportExcelButton data={exportAllData} filteredData={exportFilteredData} filename={`CC_${cuil}`} />
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
              <div className="toggle-switch">
                <input type="checkbox" checked={anticipadaMode} onChange={(e) => setAnticipadaMode(e.target.checked)} />
                <span className="slider"></span>
              </div>
              <span style={{ fontSize: '13px', fontWeight: 'bold' }}>Cancelación Anticipada</span>
            </label>
            
            {!anticipadaMode && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderLeft: '1px solid rgba(255,255,255,0.1)', paddingLeft: '16px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Fecha Pago:</span>
                <input 
                  type="date" 
                  value={fechaPago} 
                  onChange={(e) => setFechaPago(e.target.value)}
                  style={{ padding: '4px 8px', fontSize: '12px', width: 'auto' }}
                />
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '8px' }}>Tipo:</span>
                <select 
                  value={tipoCobranza} 
                  onChange={(e) => setTipoCobranza(e.target.value)}
                  style={{ padding: '4px 8px', fontSize: '12px', width: 'auto' }}
                >
                  <option value="COMUN">COMUN</option>
                  <option value="AJUSTE">AJUSTE</option>
                </select>
              </div>
            )}
          </div>
        </div>
        
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px' }}>Cargando cuenta corriente...</div>
        ) : error ? (
          <div style={{ color: 'var(--error)', textAlign: 'center', padding: '40px' }}>{error}</div>
        ) : (
          <div className="table-responsive" style={{ flex: 1, overflowY: 'auto', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', minHeight: isModal ? 'auto' : '650px' }}>
            <table className="data-table" style={{ width: '100%', margin: 0 }}>
              <thead style={{position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.2)'}}>
                <tr>
                  <th onClick={() => handleSort('credito_id')} style={{ cursor: 'pointer' }}>
                    Crédito <SortIcon columnKey="credito_id" />
                    <input type="number" placeholder="Filtrar..." value={filter.Credito} onChange={e => setFilter({ ...filter, Credito: e.target.value })} onClick={e => e.stopPropagation()} style={{ width: '100%', marginTop: '5px', padding: '4px', fontSize: '12px' }} />
                  </th>
                  <th onClick={() => handleSort('nro_cuota')} style={{ cursor: 'pointer' }}>
                    Cuota <SortIcon columnKey="nro_cuota" />
                    <input type="number" placeholder="Filtrar..." value={filter.Cuota} onChange={e => setFilter({ ...filter, Cuota: e.target.value })} onClick={e => e.stopPropagation()} style={{ width: '100%', marginTop: '5px', padding: '4px', fontSize: '12px' }} />
                  </th>
                  <th onClick={() => handleSort('vencimiento')} style={{ cursor: 'pointer' }}>
                    Vto <SortIcon columnKey="vencimiento" />
                    <div style={{ marginTop: '5px' }} onClick={e => e.stopPropagation()}>
                      <ExcelDateFilter 
                        availableDates={AVAILABLE_FECHAS_VTO}
                        selectedDates={filter.Vto}
                        onChange={dates => setFilter({ ...filter, Vto: dates })}
                      />
                    </div>
                  </th>
                  <th onClick={() => handleSort('dueno')} style={{ cursor: 'pointer' }}>
                    Dueño <SortIcon columnKey="dueno" />
                    <input type="text" placeholder="Filtrar..." value={filter.Dueno} onChange={e => setFilter({ ...filter, Dueno: e.target.value })} onClick={e => e.stopPropagation()} style={{ width: '100%', marginTop: '5px', padding: '4px', fontSize: '12px' }} />
                  </th>
                  <th onClick={() => handleSort('capital')} style={{ cursor: 'pointer' }}>Capital <SortIcon columnKey="capital" /></th>
                  <th onClick={() => handleSort('interes')} style={{ cursor: 'pointer' }}>Interés <SortIcon columnKey="interes" /></th>
                  <th onClick={() => handleSort('int_punitorio')} style={{ cursor: 'pointer' }}>Punitorios <SortIcon columnKey="int_punitorio" /></th>
                  <th onClick={() => handleSort('iva')} style={{ cursor: 'pointer' }}>IVA <SortIcon columnKey="iva" /></th>
                  <th onClick={() => handleSort('total_esperado')} style={{ cursor: 'pointer' }}>Total <SortIcon columnKey="total_esperado" /></th>
                  <th onClick={() => handleSort('total_cobrado')} style={{ cursor: 'pointer' }}>Total Cob. <SortIcon columnKey="total_cobrado" /></th>
                  <th onClick={() => handleSort('saldo_pendiente')} style={{ cursor: 'pointer' }}>Saldo Pend. <SortIcon columnKey="saldo_pendiente" /></th>
                  <th onClick={() => handleSort('estado')} style={{ cursor: 'pointer' }}>
                    Estado <SortIcon columnKey="estado" />
                    <div onClick={e => { e.stopPropagation(); setShowEstadoFilter(!showEstadoFilter); }} style={{ width: '100%', marginTop: '5px', padding: '4px', fontSize: '12px', background: 'rgba(255,255,255,0.1)', border: '1px solid var(--border-color)', borderRadius: '4px', textAlign: 'center', cursor: 'pointer' }}>
                      {filter.Estado.length === 0 ? "Todos" : `${filter.Estado.length} selec.`}
                    </div>
                    {showEstadoFilter && (
                      <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100, background: 'var(--surface-color)', border: '1px solid var(--border-color)', borderRadius: '4px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)', marginTop: '4px' }}>
                        {ESTADOS_DISPONIBLES.map(est => (
                          <label key={est} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 'normal', cursor: 'pointer' }}>
                            <input type="checkbox" checked={filter.Estado.includes(est)} onChange={() => handleEstadoToggle(est)} />
                            {est}
                          </label>
                        ))}
                      </div>
                    )}
                  </th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredAndSortedData.length === 0 ? (
                  <tr>
                    <td colSpan="12" style={{ textAlign: 'center', padding: '40px' }}>
                      No hay cuotas registradas para este cliente con los filtros actuales.
                    </td>
                  </tr>
                ) : (
                  filteredAndSortedData.map((c, i) => {
                    const extStr = c.id_externo && c.id_externo !== '-' ? ` (${c.id_externo})` : '';
                    const creditoLabel = `#${c.credito_id}${extStr}`;
                    
                    return (
                      <React.Fragment key={`${c.credito_id}-${c.nro_cuota}-${i}`}>
                        <tr 
                          style={c.estado === 'PENALTY' ? { 
                            background: 'linear-gradient(90deg, rgba(255,165,0,0.15) 0%, rgba(255,140,0,0.25) 50%, rgba(255,165,0,0.15) 100%)',
                            boxShadow: 'inset 0 0 15px rgba(255, 140, 0, 0.2)',
                            borderTop: '2px dashed rgba(255,165,0,0.8)',
                            borderBottom: '2px dashed rgba(255,165,0,0.8)',
                          } : {}}
                        >
                          <td>{creditoLabel}</td>
                          <td>{c.nro_cuota}</td>
                          <td>{c.vencimiento}</td>
                          <td>{c.dueno || '-'}</td>
                          <td>{formatCurrency(c.capital)}</td>
                          <td>{formatCurrency(c.interes)}</td>
                          <td>{formatCurrency(c.int_punitorio || 0)}</td>
                          <td>{formatCurrency(c.iva)}</td>
                          <td style={{ fontWeight: 600 }}>{formatCurrency(c.total_esperado)}</td>
                          <td style={{ color: 'var(--accent-secondary)', fontWeight: 600 }}>{formatCurrency(c.total_cobrado ? -c.total_cobrado : 0)}</td>
                          <td style={{
                            color: (c.estado === 'MOROSA' || c.estado === 'INCOBRABLE') ? 'var(--error)' : c.estado === 'PENDIENTE' ? 'var(--accent-secondary)' : 'inherit',
                            fontWeight: 500
                          }}>
                            {c.estado === 'CANCELADA' || c.estado === 'NO COMPRADA' ? '-' : formatCurrency(c.saldo_pendiente)}
                          </td>
                          <td>
                            <span style={{
                              padding: '2px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 600,
                              background: c.estado === 'CANCELADA' ? 'var(--accent-secondary)' : (c.estado === 'MOROSA' || c.estado === 'INCOBRABLE') ? 'var(--error)' : c.estado === 'NO COMPRADA' ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.1)',
                              color: '#fff'
                            }}>
                              {c.estado}
                            </span>
                          </td>
                          <td>
                            {(c.estado !== 'CANCELADA' && c.estado !== 'NO COMPRADA' && c.estado !== 'PENALTY') && (
                              <button 
                                onClick={() => handleCobrar(c)} 
                                disabled={processingCobranza}
                                className="btn-secondary"
                                style={{
                                  padding: '4px 8px',
                                  fontSize: '14px',
                                  cursor: processingCobranza ? 'not-allowed' : 'pointer',
                                  opacity: processingCobranza ? 0.7 : 1,
                                  color: 'var(--success-color)'
                                }}
                                title="Cobrar Cuota"
                              >
                                💲
                              </button>
                            )}
                            {c.estado === 'PENALTY' && (
                              <button
                                onClick={() => handleCrearPenalty(c)}
                                disabled={processingCobranza}
                                className="btn-primary"
                                style={{
                                  padding: '4px 8px',
                                  fontSize: '11px',
                                  cursor: processingCobranza ? 'not-allowed' : 'pointer',
                                  background: 'var(--accent-secondary)'
                                }}
                                title="Asentar esta penalidad como cuota real"
                              >
                                Crear
                              </button>
                            )}
                          </td>
                        </tr>
                        {c.detalle_cobranzas && c.detalle_cobranzas.map((cob, j) => (
                          <tr key={`cob-${j}`} style={{ background: 'rgba(255, 255, 255, 0.02)', fontSize: '12px', color: 'var(--text-secondary)' }}>
                            <td colSpan="4" style={{ textAlign: 'right', borderLeft: '2px solid var(--accent-secondary)' }}>
                              ↳ Cobranza ({cob.tipo}) el {cob.fecha}
                            </td>
                            <td>{formatCurrency(cob.capital ? -cob.capital : 0)}</td>
                            <td>{formatCurrency(cob.interes ? -cob.interes : 0)}</td>
                            <td>{formatCurrency(0)}</td>
                            <td>{formatCurrency(cob.iva ? -cob.iva : 0)}</td>
                            <td style={{ color: 'var(--accent-secondary)', fontWeight: 600 }}>{formatCurrency(cob.total ? -cob.total : 0)}</td>
                            <td>{formatCurrency(0)}</td>
                            <td>{formatCurrency(0)}</td>
                            <td colSpan="1"></td>
                            <td style={{ textAlign: 'center' }}>
                              <button
                                onClick={() => handleDeleteCobranza(cob.id)}
                                disabled={processingCobranza}
                                className="btn-secondary"
                                style={{
                                  padding: '4px 8px',
                                  fontSize: '14px',
                                  cursor: processingCobranza ? 'not-allowed' : 'pointer',
                                  opacity: processingCobranza ? 0.5 : 1,
                                  color: 'var(--danger-color)'
                                }}
                                title="Eliminar Cobranza"
                              >
                                🗑️
                              </button>
                            </td>
                          </tr>
                        ))}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan="4" style={{ textAlign: 'right' }}>TOTALES:</td>
                  <td>{formatCurrency(totals.capital)}</td>
                  <td>{formatCurrency(totals.interes)}</td>
                  <td>{formatCurrency(totals.int_punitorio)}</td>
                  <td>{formatCurrency(totals.iva)}</td>
                  <td>{formatCurrency(totals.total_esperado)}</td>
                  <td style={{ color: 'var(--accent-secondary)' }}>{formatCurrency(totals.total_cobrado ? -totals.total_cobrado : 0)}</td>
                  <td style={{ color: totals.saldo_pendiente > 0 ? 'var(--error)' : 'inherit' }}>{formatCurrency(totals.saldo_pendiente)}</td>
                  <td colSpan="2"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
  );

  const previewModalNode = previewState && (
    <CobranzaPreviewModal
      previewData={previewState.preview}
      onConfirm={handleConfirmCobranza}
      onBack={handleClosePreview}
      onClose={handleClosePreview}
      isLoadingConfirm={confirmLoading}
      confirmError={confirmError}
    />
  );

  if (!isModal) {
    return (
      <>
        {content}
        {previewModalNode}
      </>
    );
  }

  return (
    <>
      <div style={{
        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
        backdropFilter: 'blur(5px)'
      }}>
        {content}
      </div>
      {previewModalNode}
    </>
  );
};

export default ClientCCModal;
