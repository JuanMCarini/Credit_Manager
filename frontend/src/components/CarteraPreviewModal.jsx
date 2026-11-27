import { useState, useEffect, useMemo } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import axiosClient from '../api/axiosClient';
import ExportExcelButton from './ExportExcelButton';
import ExcelNumberRangeFilter from './ExcelNumberRangeFilter';
import ExcelListFilter from './ExcelListFilter';
import ExcelDateFilter from './ExcelDateFilter';
import ExcelTextFilter from './ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from './TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { 
  COLUMNS_PREVIEW_CREDITOS_VENTA, 
  COLUMNS_PREVIEW_CREDITOS_COMPRA, 
  COLUMNS_PREVIEW_CUOTAS_VENTA, 
  COLUMNS_PREVIEW_CUOTAS_COMPRA, 
  COLUMNS_PREVIEW_RESUMEN_VENTA, 
  COLUMNS_PREVIEW_RESUMEN_COMPRA 
} from '../utils/carteraExcelColumns';

const CarteraPreviewModal = ({ cartera, onClose, onSuccess, isReadOnly = false }) => {
  const [loading, setLoading] = useState(false);
  const [isModalMaximized, setIsModalMaximized] = useState(false);
  const [usarCuotasGuardadas, setUsarCuotasGuardadas] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  
  const [editData, setEditData] = useState({
    tna: (cartera.tna_descuento * 100).toString(),
    fecha: cartera.fecha_compra,
    nombre: cartera.nombre,
    socio: cartera.socio || '',
    recurso: cartera.recurso,
    iva: cartera.iva,
    mora: false, cuotas_completas: false, emision_desde: '', emision_hasta: '', vto_desde: '', vto_hasta: ''
  });
  
  const [previewData, setPreviewData] = useState(null);
  const [previewTab, setPreviewTab] = useState('resumen');
  const [creditosExcluidos, setCreditosExcluidos] = useState([]);

  const tipoOperacion = cartera.tipo_operacion;

  const creditosColumns = useMemo(() => (
    tipoOperacion === 'VENTA'
      ? [
          { key: 'id', type: 'list' },
          { key: 'cliente', type: 'text' },
          { key: 'socio_originador', type: 'list' },
          { key: 'fecha_emision', type: 'date' },
          { key: 'estado', type: 'list' },
          { key: 'monto_otorgado', type: 'number' },
          { key: 'total_cuotas', type: 'number' },
          { key: 'cuotas_a_ceder', type: 'number' },
          { key: 'valor_actual', type: 'number' },
        ]
      : [
          { key: 'id_externo', type: 'list' },
          { key: 'cliente_nombre', type: 'text' },
          { key: 'fecha_emision', type: 'date' },
          { key: 'capital_vendido', type: 'number' },
          { key: 'plazo', type: 'number' },
          { key: 'cuotas_compradas', type: 'number' },
          { key: 'valor_actual', type: 'number' },
        ]
  ), [tipoOperacion]);

  const cuotasColumns = useMemo(() => (
    tipoOperacion === 'VENTA'
      ? [
          { key: 'credito_id', type: 'list' },
          { key: 'nro_cuota', type: 'number' },
          { key: 'fecha_vencimiento', type: 'date' },
          { key: 'capital', type: 'number' },
          { key: 'interes', type: 'number' },
          { key: 'iva', type: 'number' },
          { key: 'total_cuota', type: 'number' },
          { key: 'valor_actual', type: 'number' },
          { key: 'incluida', type: 'list', accessor: (c) => (c.incluida ? 'Sí' : 'No') },
        ]
      : [
          { key: 'credito_id_externo', type: 'list' },
          { key: 'nro_cuota', type: 'number' },
          { key: 'fecha_vencimiento', type: 'date' },
          { key: 'capital', type: 'number' },
          { key: 'interes', type: 'number' },
          { key: 'iva', type: 'number' },
          { key: 'total', type: 'number' },
          { key: 'valor_actual', type: 'number' },
          { key: 'comprada', type: 'list', accessor: (c) => (c.comprada ? 'Sí' : 'No') },
        ]
  ), [tipoOperacion]);

  const resumenColumns = useMemo(() => (
    tipoOperacion === 'VENTA'
      ? [
          { key: 'fecha_vencimiento', type: 'date' },
          { key: 'cantidad', type: 'number' },
          { key: 'capital', type: 'number' },
          { key: 'interes', type: 'number' },
          { key: 'iva', type: 'number' },
          { key: 'total_cuota', type: 'number' },
          { key: 'valor_actual', type: 'number' },
        ]
      : [
          { key: 'mes', type: 'date' },
          { key: 'cantidad_cuotas', type: 'number' },
          { key: 'capital_total', type: 'number' },
          { key: 'interes_total', type: 'number' },
          { key: 'iva_total', type: 'number' },
          { key: 'monto_total', type: 'number' },
          { key: 'valor_actual', type: 'number' },
        ]
  ), [tipoOperacion]);

  const creditosTable = useTableFilters(previewData?.creditos || [], creditosColumns, {
    sortCycle: 'tri-state',
    treatDashAsEmpty: true,
  });

  const cuotasTable = useTableFilters(previewData?.cuotas || [], cuotasColumns, {
    sortCycle: 'tri-state',
    treatDashAsEmpty: true,
  });

  const resumenTable = useTableFilters(previewData?.resumen || [], resumenColumns, {
    sortCycle: 'tri-state',
    treatDashAsEmpty: true,
  });

  const formatMes = (mesStr) => {
    if (!mesStr || mesStr === 'Sin Fecha') return mesStr || '-';
    const parts = mesStr.split('-');
    if (parts.length === 2) return `${parts[1]}/${parts[0]}`;
    return mesStr;
  };

  const fetchPreview = async (usar_guardadas, overrides = {}) => {
    setLoading(true);
    try {

      if (cartera.tipo_operacion === 'COMPRA') {
        const res = await axiosClient.get(`/api/v1/carteras/compra/${cartera.id}/preview`);
        setPreviewData(res.data);
      } else {
        const payload = {
          cartera_id: cartera.id,
          usar_cuotas_guardadas: usar_guardadas,
          creditos_excluidos: overrides.excluidos !== undefined ? overrides.excluidos : creditosExcluidos,
          nombre_cartera: editData.nombre || 'Edicion',
          fecha_venta: overrides.fecha || editData.fecha,
          tna_descuento: parseFloat(overrides.tna || editData.tna) / 100,
          cuit_comprador: '',
          razon_social_comprador: editData.socio || '-',
          mora: editData.mora,
          recurso: editData.recurso,
          iva: editData.iva,
          cuotas_completas: editData.cuotas_completas,
          fecha_emision_desde: editData.emision_desde || null,
          fecha_emision_hasta: editData.emision_hasta || null,
          fecha_vencimiento_desde: editData.vto_desde || null,
          fecha_vencimiento_hasta: editData.vto_hasta || null,
        };
        const res = await axiosClient.post('/api/v1/carteras/venta/preview', payload);
        setPreviewData(res.data);
      }
    } catch (err) {
      alert("Error en previsualización: " + (err.response?.data?.detail || err.message));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPreview(true);
  }, []);

  const handleRecalcular = () => fetchPreview(usarCuotasGuardadas);
  
  const handleRegenerar = () => {
    setUsarCuotasGuardadas(false);
    fetchPreview(false);
  };
  
  const handleToggleExcluir = (id) => {
    const newExcluidos = creditosExcluidos.includes(id) ? creditosExcluidos.filter(x => x !== id) : [...creditosExcluidos, id];
    setCreditosExcluidos(newExcluidos);
    fetchPreview(usarCuotasGuardadas, { excluidos: newExcluidos });
  };
  
  const handleGuardarEdicion = async () => {
    setLoading(true);
    try {
      if (cartera.tipo_operacion === 'COMPRA') {
        const payload = {
          nombre: editData.nombre,
          recurso: editData.recurso,
          iva: editData.iva,
          fecha_compra: editData.fecha,
          tna_descuento: parseFloat(editData.tna) / 100
        };
        await axiosClient.patch(`/api/v1/carteras/${cartera.id}`, payload);
        onSuccess();
        return;
      }

      const payload = {
        cartera_id: cartera.id,
        usar_cuotas_guardadas: usarCuotasGuardadas,
        creditos_excluidos: creditosExcluidos,
        nombre_cartera: editData.nombre,
        fecha_venta: editData.fecha,
        tna_descuento: parseFloat(editData.tna) / 100,
        cuit_comprador: '', 
        razon_social_comprador: editData.socio || '-',
        mora: editData.mora,
        recurso: editData.recurso,
        iva: editData.iva,
        cuotas_completas: editData.cuotas_completas,
        fecha_emision_desde: editData.emision_desde || null,
        fecha_emision_hasta: editData.emision_hasta || null,
        fecha_vencimiento_desde: editData.vto_desde || null,
        fecha_vencimiento_hasta: editData.vto_hasta || null,
      };
      await axiosClient.put(`/api/v1/carteras/venta/${cartera.id}`, payload);
      onSuccess();
    } catch (err) {
      alert("Error al guardar edición: " + (err.response?.data?.detail || err.message));
    } finally {
      setLoading(false);
    }
  };

  if (!previewData) {
    return (
      <div style={{
        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.8)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center'
      }}>
        <div style={{ color: 'white', fontSize: '20px' }}>Cargando previsualización...</div>
      </div>
    );
  }

  const activeCreditosCount = previewData.creditos.length;
  const activeCuotasCount = tipoOperacion === 'VENTA' ? previewData.cuotas.filter(c => c.incluida).length : previewData.cuotas.filter(c => c.comprada).length;
  const totalPrecio = previewData.resumen.reduce((acc, r) => acc + (r.valor_actual || 0), 0);

  return (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: isModalMaximized ? 0 : '16px',
          backdropFilter: 'blur(8px)'
        }}>
          <div className="glass-panel" style={{
            width: isModalMaximized ? '100vw' : '96vw',
            maxWidth: isModalMaximized ? '100vw' : '1600px',
            height: isModalMaximized ? '100vh' : '94vh',
            borderRadius: isModalMaximized ? 0 : 'var(--radius-lg)',
            display: 'flex', flexDirection: 'column', position: 'relative',
            overflow: 'hidden',
            boxShadow: '0 20px 60px rgba(0,0,0,0.6)'
          }}>
            {/* Header: Title, Controls & Inputs */}
            <div style={{ padding: '14px 24px 10px', borderBottom: '1px solid rgba(255,255,255,0.08)', flexShrink: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.2rem' }}>
                    Simulación de {tipoOperacion === 'VENTA' ? 'Venta' : 'Compra'} de Cartera
                  </h3>
                  <span className="badge" style={{ backgroundColor: 'rgba(255,255,255,0.08)', padding: '4px 10px', borderRadius: '16px', fontSize: '12px' }}>
                    <strong>Régimen:</strong> {editData.recurso ? 'Con Recurso' : 'Sin Recurso'}
                  </span>
                  <span className="badge" style={{ backgroundColor: 'rgba(255,255,255,0.08)', padding: '4px 10px', borderRadius: '16px', fontSize: '12px' }}>
                    <strong>IVA:</strong> {editData.iva ? 'Incluye IVA' : 'Sin IVA'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setIsModalMaximized(!isModalMaximized)}
                    className="btn-secondary"
                    style={{ padding: '6px 10px', borderRadius: '6px', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}
                    title={isModalMaximized ? "Restaurar ventana" : "Pantalla completa"}
                  >
                    {isModalMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-secondary"
                    style={{ padding: '6px 10px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title="Cerrar"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '10px' }}>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '180px' }}>
                  <label style={{ fontSize: '12px' }}>Nombre de Cartera</label>
                  <input type="text" value={editData.nombre} onChange={e => setEditData({...editData, nombre: e.target.value})} style={{ width: '100%', padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)', fontSize: '12px' }} disabled={isReadOnly} />
                </div>
                <div style={{ flex: 1, minWidth: '80px' }}>
                  <label style={{ fontSize: '12px' }}>TNA (%)</label>
                  <input type="number" value={editData.tna} onChange={e => setEditData({...editData, tna: e.target.value})} style={{ width: '100%', padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)', fontSize: '12px' }} disabled={isReadOnly} />
                </div>
                <div style={{ flex: 1, minWidth: '150px' }}>
                  <label style={{ fontSize: '12px' }}>Fecha de Operación</label>
                  <input type="date" value={editData.fecha} onChange={e => setEditData({...editData, fecha: e.target.value})} style={{ width: '100%', padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--surface-color)', color: 'var(--text-primary)', fontSize: '12px' }} disabled={isReadOnly} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px', paddingTop: '16px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: isReadOnly ? 'default' : 'pointer', fontSize: '12px' }}>
                    <div className="toggle-switch">
                      <input type="checkbox" checked={editData.recurso} onChange={e => setEditData({...editData, recurso: e.target.checked})} disabled={isReadOnly} />
                      <span className="slider"></span>
                    </div>
                    Con Recurso
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: isReadOnly ? 'default' : 'pointer', fontSize: '12px' }}>
                    <div className="toggle-switch">
                      <input type="checkbox" checked={editData.iva} onChange={e => setEditData({...editData, iva: e.target.checked})} disabled={isReadOnly} />
                      <span className="slider"></span>
                    </div>
                    Incluir IVA
                  </label>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
                  {!isReadOnly && tipoOperacion === 'VENTA' && <button type="button" className="btn-secondary" onClick={handleRecalcular} style={{ padding: '6px 12px', fontSize: '12px' }}>Recalcular</button>}
                  {!isReadOnly && tipoOperacion === 'VENTA' && <button type="button" className="btn-secondary" onClick={() => setShowAdvanced(!showAdvanced)} style={{ padding: '6px 12px', fontSize: '12px' }}>Filtros Avanzados</button>}
                </div>
              </div>
              {showAdvanced && (
                <div style={{ padding: '10px', background: 'rgba(0,0,0,0.1)', borderRadius: '8px', border: '1px solid var(--border-color)', marginTop: '4px' }}>
                  <h4 style={{ marginBottom: '6px', fontSize: '13px' }}>Filtros Avanzados (Re-generar selección)</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px', marginBottom: '8px' }}>
                    <div className="form-group">
                      <label style={{ fontSize: '11px' }}>Emisión Crédito Desde</label>
                      <input type="date" value={editData.emision_desde} onChange={e => setEditData({...editData, emision_desde: e.target.value})} className="input-field" style={{ padding: '5px' }} />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px' }}>Emisión Crédito Hasta</label>
                      <input type="date" value={editData.emision_hasta} onChange={e => setEditData({...editData, emision_hasta: e.target.value})} className="input-field" style={{ padding: '5px' }} />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px' }}>Vencimiento Cuota Desde</label>
                      <input type="date" value={editData.vto_desde} onChange={e => setEditData({...editData, vto_desde: e.target.value})} className="input-field" style={{ padding: '5px' }} />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px' }}>Vencimiento Cuota Hasta</label>
                      <input type="date" value={editData.vto_hasta} onChange={e => setEditData({...editData, vto_hasta: e.target.value})} className="input-field" style={{ padding: '5px' }} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px' }}>
                      <div className="toggle-switch">
                        <input type="checkbox" checked={editData.mora} onChange={e => setEditData({...editData, mora: e.target.checked})} />
                        <span className="slider"></span>
                      </div>
                      Incluir Mora
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px' }}>
                      <div className="toggle-switch">
                        <input type="checkbox" checked={editData.cuotas_completas} onChange={e => setEditData({...editData, cuotas_completas: e.target.checked})} />
                        <span className="slider"></span>
                      </div>
                      Cuotas Completas
                    </label>
                    <div style={{ flexGrow: 1 }} />
                    <button type="button" className="btn-secondary" onClick={handleRegenerar} style={{ padding: '5px 12px', fontSize: '12px' }}>Aplicar y Re-generar</button>
                  </div>
                </div>
              )}
            </div>

              {/* Compact KPI Ribbon */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', marginBottom: '10px' }}>
                <div style={{ background: 'rgba(255,255,255,0.04)', padding: '8px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Créditos Involucrados</span>
                  <span style={{ fontSize: '17px', fontWeight: 'bold' }}>{activeCreditosCount}</span>
                </div>
                <div style={{ background: 'rgba(255,255,255,0.04)', padding: '8px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Cuotas a {tipoOperacion === 'VENTA' ? 'Ceder' : 'Adquirir'}</span>
                  <span style={{ fontSize: '17px', fontWeight: 'bold' }}>{activeCuotasCount}</span>
                </div>
                <div style={{ background: 'var(--accent-glow)', padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--accent-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: '500' }}>Valor Actual (Precio)</span>
                  <span style={{ fontSize: '18px', fontWeight: 'bold', color: 'var(--accent-primary)' }}>
                    {new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(totalPrecio)}
                  </span>
                </div>
              </div>

              {/* Segmented Tabs Bar */}
              <div style={{ display: 'flex', gap: '6px', background: 'rgba(0,0,0,0.3)', padding: '4px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)', width: 'fit-content' }}>
                <button
                  type="button"
                  onClick={() => setPreviewTab('creditos')}
                  style={{
                    padding: '5px 14px',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: previewTab === 'creditos' ? '600' : 'normal',
                    backgroundColor: previewTab === 'creditos' ? 'var(--accent-primary)' : 'transparent',
                    color: previewTab === 'creditos' ? '#fff' : 'var(--text-secondary)',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  Créditos
                  <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', background: previewTab === 'creditos' ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.1)' }}>
                    {activeCreditosCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('cuotas')}
                  style={{
                    padding: '5px 14px',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: previewTab === 'cuotas' ? '600' : 'normal',
                    backgroundColor: previewTab === 'cuotas' ? 'var(--accent-primary)' : 'transparent',
                    color: previewTab === 'cuotas' ? '#fff' : 'var(--text-secondary)',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  Cuotas
                  <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', background: previewTab === 'cuotas' ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.1)' }}>
                    {activeCuotasCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('resumen')}
                  style={{
                    padding: '5px 14px',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: previewTab === 'resumen' ? '600' : 'normal',
                    backgroundColor: previewTab === 'resumen' ? 'var(--accent-primary)' : 'transparent',
                    color: previewTab === 'resumen' ? '#fff' : 'var(--text-secondary)',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                >
                  Vencimientos
                </button>
              </div>
            </div>

            <div style={{ flex: 1, minHeight: 0, padding: '12px 24px 12px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              {previewTab === 'creditos' && (() => {
                const filtered = creditosTable.sortedData;
                const totalMonto = filtered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.monto_otorgado : c.capital_vendido) || 0, 0);
                const totalCuotas = filtered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.total_cuotas : c.plazo) || 0, 0);
                const totalCeder = filtered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.cuotas_a_ceder : c.cuotas_compradas) || 0, 0);
                const totalVa = filtered.reduce((acc, c) => acc + (c.valor_actual || 0), 0);

                return (
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                    <ClearFiltersButton
                      activeCount={creditosTable.activeFilterCount}
                      onClear={creditosTable.clearAllFilters}
                      style={{ height: '100%', padding: '0 12px' }}
                    />
                    <ExportExcelButton data={previewData.creditos} filteredData={filtered} filename="preview_creditos" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_CREDITOS_VENTA : COLUMNS_PREVIEW_CREDITOS_COMPRA} />
                  </div>
                  <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: '8px', overflow: 'auto', flex: 1, minHeight: 0 }}>
                    <table className="data-table compact" style={{ width: '100%' }}>
                      <thead style={{position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.2)'}}>
                        {tipoOperacion === 'VENTA' ? (
                          <tr>
                            <th onClick={() => creditosTable.toggleSort('id')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              ID <SortIcon columnKey="id" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={creditosTable.availableOptions.id || []}
                                  selectedOptions={creditosTable.filters.id || []}
                                  onChange={val => creditosTable.setFilter('id', val)}
                                  title="Filtrar IDs..."
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('cliente')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Cliente <SortIcon columnKey="cliente" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelTextFilter
                                  value={creditosTable.filters.cliente || ''}
                                  onChange={val => creditosTable.setFilter('cliente', val)}
                                  placeholder="Filtrar..."
                                  title="Filtrar Cliente..."
                                  hasEmpty={Boolean(creditosTable.hasEmptyOptions.cliente)}
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('socio_originador')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Originador <SortIcon columnKey="socio_originador" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={creditosTable.availableOptions.socio_originador || []}
                                  selectedOptions={creditosTable.filters.socio_originador || []}
                                  onChange={val => creditosTable.setFilter('socio_originador', val)}
                                  title="Filtrar Originador..."
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('fecha_emision')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              F. Emisión <SortIcon columnKey="fecha_emision" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelDateFilter 
                                  availableDates={creditosTable.availableOptions.fecha_emision || []}
                                  selectedDates={creditosTable.filters.fecha_emision || []}
                                  onChange={dates => creditosTable.setFilter('fecha_emision', dates)}
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('estado')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Estado <SortIcon columnKey="estado" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={creditosTable.availableOptions.estado || []}
                                  selectedOptions={creditosTable.filters.estado || []}
                                  onChange={val => creditosTable.setFilter('estado', val)}
                                  title="Filtrar Estado..."
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('monto_otorgado')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Monto Orig. <SortIcon columnKey="monto_otorgado" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.monto_otorgado || {}} onChange={r => creditosTable.setFilter('monto_otorgado', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('total_cuotas')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Cuotas <SortIcon columnKey="total_cuotas" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.total_cuotas || {}} onChange={r => creditosTable.setFilter('total_cuotas', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('cuotas_a_ceder')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              A Ceder <SortIcon columnKey="cuotas_a_ceder" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.cuotas_a_ceder || {}} onChange={r => creditosTable.setFilter('cuotas_a_ceder', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('valor_actual')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Valor Actual <SortIcon columnKey="valor_actual" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.valor_actual || {}} onChange={r => creditosTable.setFilter('valor_actual', r)} />
                              </div>
                            </th>
                            <th style={{textAlign: 'center', padding: '12px', verticalAlign: 'top'}}>
                              Acciones
                            </th>
                          </tr>
                        ) : (
                          <tr>
                            <th onClick={() => creditosTable.toggleSort('id_externo')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              ID Externo <SortIcon columnKey="id_externo" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={creditosTable.availableOptions.id_externo || []}
                                  selectedOptions={creditosTable.filters.id_externo || []}
                                  onChange={val => creditosTable.setFilter('id_externo', val)}
                                  title="Filtrar IDs..."
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('cliente_nombre')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Cliente <SortIcon columnKey="cliente_nombre" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelTextFilter
                                  value={creditosTable.filters.cliente_nombre || ''}
                                  onChange={val => creditosTable.setFilter('cliente_nombre', val)}
                                  placeholder="Filtrar..."
                                  title="Filtrar Cliente..."
                                  hasEmpty={Boolean(creditosTable.hasEmptyOptions.cliente_nombre)}
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('fecha_emision')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              F. Emisión <SortIcon columnKey="fecha_emision" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelDateFilter 
                                  availableDates={creditosTable.availableOptions.fecha_emision || []}
                                  selectedDates={creditosTable.filters.fecha_emision || []}
                                  onChange={dates => creditosTable.setFilter('fecha_emision', dates)}
                                />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('capital_vendido')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Cap. Vendido <SortIcon columnKey="capital_vendido" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.capital_vendido || {}} onChange={r => creditosTable.setFilter('capital_vendido', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('plazo')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Plazo <SortIcon columnKey="plazo" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.plazo || {}} onChange={r => creditosTable.setFilter('plazo', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('cuotas_compradas')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Adquiridas <SortIcon columnKey="cuotas_compradas" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.cuotas_compradas || {}} onChange={r => creditosTable.setFilter('cuotas_compradas', r)} />
                              </div>
                            </th>
                            <th onClick={() => creditosTable.toggleSort('valor_actual')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Valor Actual <SortIcon columnKey="valor_actual" sortConfig={creditosTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={creditosTable.filters.valor_actual || {}} onChange={r => creditosTable.setFilter('valor_actual', r)} />
                              </div>
                            </th>
                          </tr>
                        )}
                      </thead>
                      <tbody>
                        {filtered.length === 0 && (
                          <tr><td colSpan={tipoOperacion === 'VENTA' ? 10 : 7} style={{ textAlign: 'center', padding: '16px' }}>No hay créditos que coincidan.</td></tr>
                        )}
                        {filtered.map((c, i) => (
                          tipoOperacion === 'VENTA' ? (
                            <tr key={i} style={{ opacity: creditosExcluidos.includes(c.id) ? 0.5 : 1 }}>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.id}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.cliente}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.socio_originador || '-'}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.fecha_emision || '-'}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.estado}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.monto_otorgado||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.total_cuotas}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.cuotas_a_ceder}</td>
                              <td style={{ textAlign: 'right', padding: '12px', color: 'var(--accent-secondary)' }}>${(c.valor_actual||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>
                                {(!isReadOnly || cartera.estado === 'PENDIENTE') ? (
                                  <button 
                                    type="button"
                                    onClick={() => handleToggleExcluir(c.id)}
                                    style={{
                                      padding: '4px 8px',
                                      fontSize: '12px',
                                      borderRadius: '4px',
                                      border: '1px solid',
                                      cursor: 'pointer',
                                      transition: 'all 0.2s ease',
                                      backgroundColor: creditosExcluidos.includes(c.id) ? 'var(--bg-panel)' : 'rgba(239, 68, 68, 0.1)',
                                      borderColor: creditosExcluidos.includes(c.id) ? 'var(--border-color)' : 'var(--error)',
                                      color: creditosExcluidos.includes(c.id) ? 'var(--text-secondary)' : 'var(--error)'
                                    }}
                                  >
                                    {creditosExcluidos.includes(c.id) ? 'Incluir' : 'Excluir'}
                                  </button>
                                ) : (
                                  <span style={{ color: creditosExcluidos.includes(c.id) ? 'var(--text-secondary)' : 'var(--error)', fontSize: '12px', fontWeight: 'bold' }}>
                                    {creditosExcluidos.includes(c.id) ? 'Excluido' : 'Incluido'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ) : (
                            <tr key={i}>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.id_externo}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.cliente_nombre}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.fecha_emision || '-'}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.capital_vendido||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.plazo}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.cuotas_compradas}</td>
                              <td style={{ textAlign: 'right', padding: '12px', color: 'var(--accent-secondary)' }}>${(c.valor_actual||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                            </tr>
                          )
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={tipoOperacion === 'VENTA' ? 5 : 3} style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>Totales:</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalMonto.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'center', padding: '12px', fontWeight: 'bold' }}>{totalCuotas}</td>
                          <td style={{ textAlign: 'center', padding: '12px', fontWeight: 'bold' }}>{totalCeder}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          {tipoOperacion === 'VENTA' && <td></td>}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                );
              })()}

              {previewTab === 'cuotas' && (() => {
                const filtered = cuotasTable.sortedData;
                const totalCap = filtered.reduce((acc, c) => acc + (c.capital || 0), 0);
                const totalInt = filtered.reduce((acc, c) => acc + (c.interes || 0), 0);
                const totalIva = filtered.reduce((acc, c) => acc + (c.iva || 0), 0);
                const totalTotal = filtered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.total_cuota : c.total) || 0, 0);
                const totalVa = filtered.reduce((acc, c) => acc + (c.valor_actual || 0), 0);

                return (
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                    <ClearFiltersButton
                      activeCount={cuotasTable.activeFilterCount}
                      onClear={cuotasTable.clearAllFilters}
                      style={{ height: '100%', padding: '0 12px' }}
                    />
                    <ExportExcelButton data={previewData.cuotas} filteredData={filtered} filename="preview_cuotas" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_CUOTAS_VENTA : COLUMNS_PREVIEW_CUOTAS_COMPRA} />
                  </div>
                  <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: '8px', overflow: 'auto', flex: 1, minHeight: 0 }}>
                    <table className="data-table compact" style={{ width: '100%' }}>
                      <thead style={{position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.2)'}}>
                        {tipoOperacion === 'VENTA' ? (
                          <tr>
                            <th onClick={() => cuotasTable.toggleSort('credito_id')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Crédito ID <SortIcon columnKey="credito_id" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={cuotasTable.availableOptions.credito_id || []}
                                  selectedOptions={cuotasTable.filters.credito_id || []}
                                  onChange={val => cuotasTable.setFilter('credito_id', val)}
                                  title="Filtrar IDs..."
                                />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('nro_cuota')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Nro Cuota <SortIcon columnKey="nro_cuota" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.nro_cuota || {}} onChange={r => cuotasTable.setFilter('nro_cuota', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('fecha_vencimiento')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelDateFilter 
                                  availableDates={cuotasTable.availableOptions.fecha_vencimiento || []}
                                  selectedDates={cuotasTable.filters.fecha_vencimiento || []}
                                  onChange={dates => cuotasTable.setFilter('fecha_vencimiento', dates)}
                                />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('capital')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Capital <SortIcon columnKey="capital" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.capital || {}} onChange={r => cuotasTable.setFilter('capital', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('interes')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Interés <SortIcon columnKey="interes" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.interes || {}} onChange={r => cuotasTable.setFilter('interes', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('iva')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              IVA <SortIcon columnKey="iva" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.iva || {}} onChange={r => cuotasTable.setFilter('iva', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('total_cuota')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Total Cuota <SortIcon columnKey="total_cuota" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.total_cuota || {}} onChange={r => cuotasTable.setFilter('total_cuota', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('valor_actual')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Valor Actual <SortIcon columnKey="valor_actual" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.valor_actual || {}} onChange={r => cuotasTable.setFilter('valor_actual', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('incluida')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Incluida <SortIcon columnKey="incluida" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter
                                  availableOptions={cuotasTable.availableOptions.incluida || []}
                                  selectedOptions={cuotasTable.filters.incluida || []}
                                  onChange={val => cuotasTable.setFilter('incluida', val)}
                                  title="Filtrar Incluida..."
                                />
                              </div>
                            </th>
                          </tr>
                        ) : (
                          <tr>
                            <th onClick={() => cuotasTable.toggleSort('credito_id_externo')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              ID Ext. <SortIcon columnKey="credito_id_externo" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter 
                                  availableOptions={cuotasTable.availableOptions.credito_id_externo || []}
                                  selectedOptions={cuotasTable.filters.credito_id_externo || []}
                                  onChange={val => cuotasTable.setFilter('credito_id_externo', val)}
                                  title="Filtrar IDs..."
                                />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('nro_cuota')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Cuota <SortIcon columnKey="nro_cuota" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.nro_cuota || {}} onChange={r => cuotasTable.setFilter('nro_cuota', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('fecha_vencimiento')} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelDateFilter 
                                  availableDates={cuotasTable.availableOptions.fecha_vencimiento || []}
                                  selectedDates={cuotasTable.filters.fecha_vencimiento || []}
                                  onChange={dates => cuotasTable.setFilter('fecha_vencimiento', dates)}
                                />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('capital')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Capital <SortIcon columnKey="capital" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.capital || {}} onChange={r => cuotasTable.setFilter('capital', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('interes')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Interés <SortIcon columnKey="interes" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.interes || {}} onChange={r => cuotasTable.setFilter('interes', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('iva')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              IVA <SortIcon columnKey="iva" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.iva || {}} onChange={r => cuotasTable.setFilter('iva', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('total')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Total <SortIcon columnKey="total" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.total || {}} onChange={r => cuotasTable.setFilter('total', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('valor_actual')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              V. Actual <SortIcon columnKey="valor_actual" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.valor_actual || {}} onChange={r => cuotasTable.setFilter('valor_actual', r)} />
                              </div>
                            </th>
                            <th onClick={() => cuotasTable.toggleSort('comprada')} style={{textAlign: 'center', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                              Comprada <SortIcon columnKey="comprada" sortConfig={cuotasTable.sortConfig} />
                              <div onClick={e => e.stopPropagation()}>
                                <ExcelListFilter
                                  availableOptions={cuotasTable.availableOptions.comprada || []}
                                  selectedOptions={cuotasTable.filters.comprada || []}
                                  onChange={val => cuotasTable.setFilter('comprada', val)}
                                  title="Filtrar Comprada..."
                                />
                              </div>
                            </th>
                          </tr>
                        )}
                      </thead>
                      <tbody>
                        {filtered.length === 0 && (
                          <tr><td colSpan="9" style={{ textAlign: 'center', padding: '16px' }}>No hay cuotas que coincidan.</td></tr>
                        )}
                        {filtered.map((c, i) => (
                          tipoOperacion === 'VENTA' ? (
                            <tr key={i} style={{ opacity: c.incluida ? 1 : 0.5 }}>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.credito_id}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.nro_cuota}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.fecha_vencimiento}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.capital||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.interes||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.iva||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.total_cuota||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px', color: 'var(--accent-secondary)' }}>${(c.valor_actual||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.incluida ? 'Sí' : 'No'}</td>
                            </tr>
                          ) : (
                            <tr key={i} style={{ opacity: c.comprada ? 1 : 0.5 }}>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.credito_id_externo}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.nro_cuota}</td>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{c.fecha_vencimiento}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.capital||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.interes||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.iva||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(c.total||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px', color: 'var(--accent-secondary)' }}>${(c.valor_actual||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'center', padding: '12px' }}>{c.comprada ? 'Sí' : 'No'}</td>
                            </tr>
                          )
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={3} style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>Totales:</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalCap.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalInt.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalIva.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalTotal.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                );
              })()}

              {previewTab === 'resumen' && (() => {
                const filtered = resumenTable.sortedData;
                const totalCuotas = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.cantidad : r.cantidad_cuotas) || 0, 0);
                const totalCap = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.capital : r.capital_total) || 0, 0);
                const totalInt = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.interes : r.interes_total) || 0, 0);
                const totalIva = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.iva : r.iva_total) || 0, 0);
                const totalTot = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.total_cuota : r.monto_total) || 0, 0);
                const totalVa = filtered.reduce((acc, r) => acc + (r.valor_actual || 0), 0);

                const dateKey = tipoOperacion === 'VENTA' ? 'fecha_vencimiento' : 'mes';
                const cantKey = tipoOperacion === 'VENTA' ? 'cantidad' : 'cantidad_cuotas';
                const capKey = tipoOperacion === 'VENTA' ? 'capital' : 'capital_total';
                const intKey = tipoOperacion === 'VENTA' ? 'interes' : 'interes_total';
                const ivaKey = tipoOperacion === 'VENTA' ? 'iva' : 'iva_total';
                const totKey = tipoOperacion === 'VENTA' ? 'total_cuota' : 'monto_total';

                return (
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                    <ClearFiltersButton
                      activeCount={resumenTable.activeFilterCount}
                      onClear={resumenTable.clearAllFilters}
                      style={{ height: '100%', padding: '0 12px' }}
                    />
                    <ExportExcelButton data={previewData.resumen} filteredData={filtered} filename="preview_vencimientos" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_RESUMEN_VENTA : COLUMNS_PREVIEW_RESUMEN_COMPRA} />
                  </div>
                  <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: '8px', overflow: 'auto', flex: 1, minHeight: 0 }}>
                    <table className="data-table compact" style={{ width: '100%' }}>
                      <thead style={{position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.2)'}}>
                        <tr>
                          <th onClick={() => resumenTable.toggleSort(dateKey)} style={{textAlign: 'left', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            {tipoOperacion === 'VENTA' ? 'Mes Vto.' : 'Mes'} <SortIcon columnKey={dateKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelDateFilter 
                                availableDates={resumenTable.availableOptions[dateKey] || []}
                                selectedDates={resumenTable.filters[dateKey] || []}
                                onChange={dates => resumenTable.setFilter(dateKey, dates)}
                              />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort(cantKey)} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            Cuotas <SortIcon columnKey={cantKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters[cantKey] || {}} onChange={r => resumenTable.setFilter(cantKey, r)} />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort(capKey)} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            Capital Total <SortIcon columnKey={capKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters[capKey] || {}} onChange={r => resumenTable.setFilter(capKey, r)} />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort(intKey)} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            Interés Total <SortIcon columnKey={intKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters[intKey] || {}} onChange={r => resumenTable.setFilter(intKey, r)} />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort(ivaKey)} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            IVA Total <SortIcon columnKey={ivaKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters[ivaKey] || {}} onChange={r => resumenTable.setFilter(ivaKey, r)} />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort(totKey)} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            Monto Total <SortIcon columnKey={totKey} sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters[totKey] || {}} onChange={r => resumenTable.setFilter(totKey, r)} />
                            </div>
                          </th>
                          <th onClick={() => resumenTable.toggleSort('valor_actual')} style={{textAlign: 'right', padding: '12px', verticalAlign: 'top', cursor: 'pointer'}}>
                            Valor Actual <SortIcon columnKey="valor_actual" sortConfig={resumenTable.sortConfig} />
                            <div onClick={e => e.stopPropagation()}>
                              <ExcelNumberRangeFilter selectedRange={resumenTable.filters.valor_actual || {}} onChange={r => resumenTable.setFilter('valor_actual', r)} />
                            </div>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.length === 0 && (
                          <tr><td colSpan="7" style={{ textAlign: 'center', padding: '16px' }}>No hay vencimientos que coincidan.</td></tr>
                        )}
                        {filtered.map((r, i) => {
                          const cant = tipoOperacion === 'VENTA' ? r.cantidad : r.cantidad_cuotas;
                          const cap = tipoOperacion === 'VENTA' ? r.capital : r.capital_total;
                          const int = tipoOperacion === 'VENTA' ? r.interes : r.interes_total;
                          const iva = tipoOperacion === 'VENTA' ? r.iva : r.iva_total;
                          const tot = tipoOperacion === 'VENTA' ? r.total_cuota : r.monto_total;
                          return (
                            <tr key={i}>
                              <td style={{ textAlign: 'left', padding: '12px' }}>{formatMes(tipoOperacion === 'VENTA' ? r.fecha_vencimiento : r.mes)}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>{cant}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(cap||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(int||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(iva||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px' }}>${(tot||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                              <td style={{ textAlign: 'right', padding: '12px', color: 'var(--accent-secondary)' }}>${(r.valor_actual||0).toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>Totales:</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>{totalCuotas}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalCap.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalInt.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalIva.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold' }}>${totalTot.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                          <td style={{ textAlign: 'right', padding: '12px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', {minimumFractionDigits: 2})}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                );
              })()}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', padding: '16px 32px', borderTop: '1px solid rgba(255,255,255,0.1)', background: 'var(--bg-panel)' }}>
                <button type="button" onClick={onClose} className="btn-secondary">{(!isReadOnly || cartera.estado === 'PENDIENTE') ? 'Cancelar' : 'Cerrar'}</button>
                {(!isReadOnly || cartera.estado === 'PENDIENTE') && (
                  <button type="button" onClick={handleGuardarEdicion} className="btn-primary" disabled={loading || previewData.resumen.length === 0}>
                    {loading ? 'Guardando...' : 'Guardar Cambios'}
                  </button>
                )}
            </div>
          </div>
        </div>
  );
};

export default CarteraPreviewModal;
