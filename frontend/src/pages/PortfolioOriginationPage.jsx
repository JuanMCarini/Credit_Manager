import { useState, useEffect, useMemo, useCallback } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import axiosClient from '../api/axiosClient';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import { hasWriteRole } from '../utils/roles';
import ExportExcelButton from '../components/ExportExcelButton';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelDateFilter from '../components/ExcelDateFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { 
  COLUMNS_PREVIEW_CREDITOS_VENTA, 
  COLUMNS_PREVIEW_CREDITOS_COMPRA, 
  COLUMNS_PREVIEW_CUOTAS_VENTA, 
  COLUMNS_PREVIEW_CUOTAS_COMPRA, 
  COLUMNS_PREVIEW_RESUMEN_VENTA, 
  COLUMNS_PREVIEW_RESUMEN_COMPRA 
} from '../utils/carteraExcelColumns';

const PortfolioOriginationPage = () => {
  const { editingCompra, setEditingCompra } = useAppStore();
  const { user } = useAuthStore();
  const canCreateSocio = hasWriteRole(user, ['Administrador', 'Gerente']);
  const [tipoOperacion, setTipoOperacion] = useState('VENTA');
  const [socios, setSocios] = useState([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Preview Modal State
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [isModalMaximized, setIsModalMaximized] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [previewTab, setPreviewTab] = useState('resumen'); // 'creditos', 'cuotas', 'resumen'
  const [creditosExcluidos, setCreditosExcluidos] = useState([]);

  // New Socio Modal State
  const [showNewSocioModal, setShowNewSocioModal] = useState(false);
  const [creatingSocio, setCreatingSocio] = useState(false);
  const [newSocio, setNewSocio] = useState({
    razon_social: '', cuit: '', domicilio_legal: '', contacto_nombre: '', mail: '', telefono: '', dia_corte: '', codigo_descuento: false
  });

  // Form Venta
  const [ventaData, setVentaData] = useState({
    nombre: '', fecha: '', tna: '', socio: '',
    emision_desde: '', emision_hasta: '', vto_desde: '', vto_hasta: '',
    mora: false, recurso: true, iva: false, cuotas_completas: true,
  });

  // Form Compra
  const [compraData, setCompraData] = useState({
    nombre: '', fecha: '', tna: '', socio: '',
    recurso: true, iva: false,
    personasCsv: null, prestamosCsv: null, cuotasCsv: null
  });

  const creditosData = useMemo(() => previewData?.creditos || [], [previewData]);
  const cuotasData = useMemo(() => previewData?.cuotas || [], [previewData]);
  const resumenData = useMemo(() => {
    if (!previewData) return [];
    if (tipoOperacion === 'VENTA') {
      const activeCuotas = (previewData.cuotas || []).filter(
        (c) => c.incluida && !creditosExcluidos.includes(c.credito_id)
      );
      const grouped = {};
      activeCuotas.forEach((c) => {
        const mes = c.fecha_vencimiento ? c.fecha_vencimiento.substring(0, 7) : 'Sin Fecha';
        if (!grouped[mes]) {
          grouped[mes] = {
            fecha_vencimiento: mes,
            cantidad: 0,
            capital: 0,
            interes: 0,
            iva: 0,
            total_cuota: 0,
            valor_actual: 0,
          };
        }
        grouped[mes].cantidad++;
        grouped[mes].capital += c.capital || 0;
        grouped[mes].interes += c.interes || 0;
        grouped[mes].iva += c.iva || 0;
        grouped[mes].total_cuota += c.total_cuota || 0;
        grouped[mes].valor_actual += c.valor_actual || 0;
      });
      return Object.values(grouped).sort((a, b) =>
        a.fecha_vencimiento.localeCompare(b.fecha_vencimiento)
      );
    }
    return previewData.resumen || [];
  }, [previewData, tipoOperacion, creditosExcluidos]);

  const creditosColumns = useMemo(() => {
    if (tipoOperacion === 'VENTA') {
      return [
        { key: 'id', type: 'list' },
        { key: 'cliente', type: 'text' },
        { key: 'socio_originador', type: 'list', treatDashAsEmpty: true },
        { key: 'fecha_emision', type: 'date' },
        { key: 'estado', type: 'list' },
        { key: 'monto_otorgado', type: 'number' },
        { key: 'total_cuotas', type: 'number' },
        { key: 'cuotas_a_ceder', type: 'number' },
        { key: 'valor_actual', type: 'number' },
      ];
    }
    return [
      { key: 'id_externo', type: 'list' },
      { key: 'cliente_nombre', type: 'text' },
      { key: 'fecha_emision', type: 'date' },
      { key: 'capital_vendido', type: 'number' },
      { key: 'plazo', type: 'number' },
      { key: 'cuotas_compradas', type: 'number' },
      { key: 'valor_actual', type: 'number' },
    ];
  }, [tipoOperacion]);

  const cuotasColumns = useMemo(() => {
    if (tipoOperacion === 'VENTA') {
      return [
        { key: 'credito_id', type: 'list' },
        { key: 'nro_cuota', type: 'number' },
        { key: 'fecha_vencimiento', type: 'date' },
        { key: 'capital', type: 'number' },
        { key: 'interes', type: 'number' },
        { key: 'iva', type: 'number' },
        { key: 'total_cuota', type: 'number' },
        { key: 'valor_actual', type: 'number' },
        {
          key: 'incluida',
          type: 'list',
          accessor: (row) =>
            row.incluida && !creditosExcluidos.includes(row.credito_id) ? 'Sí' : 'No',
        },
      ];
    }
    return [
      { key: 'credito_id_externo', type: 'list' },
      { key: 'nro_cuota', type: 'number' },
      { key: 'fecha_vencimiento', type: 'date' },
      { key: 'capital', type: 'number' },
      { key: 'interes', type: 'number' },
      { key: 'iva', type: 'number' },
      { key: 'total', type: 'number' },
      { key: 'valor_actual', type: 'number' },
      { key: 'comprada', type: 'list', accessor: (row) => (row.comprada ? 'Sí' : 'No') },
    ];
  }, [tipoOperacion, creditosExcluidos]);

  const resumenColumns = useMemo(() => {
    if (tipoOperacion === 'VENTA') {
      return [
        { key: 'fecha_vencimiento', type: 'date' },
        { key: 'cantidad', type: 'number' },
        { key: 'capital', type: 'number' },
        { key: 'interes', type: 'number' },
        { key: 'iva', type: 'number' },
        { key: 'total_cuota', type: 'number' },
        { key: 'valor_actual', type: 'number' },
      ];
    }
    return [
      { key: 'mes', type: 'date' },
      { key: 'cantidad_cuotas', type: 'number' },
      { key: 'capital_total', type: 'number' },
      { key: 'interes_total', type: 'number' },
      { key: 'iva_total', type: 'number' },
      { key: 'monto_total', type: 'number' },
      { key: 'valor_actual', type: 'number' },
    ];
  }, [tipoOperacion]);

  const creditosTable = useTableFilters(creditosData, creditosColumns, {
    treatDashAsEmpty: true,
  });
  const cuotasTable = useTableFilters(cuotasData, cuotasColumns, {
    treatDashAsEmpty: true,
  });
  const resumenTable = useTableFilters(resumenData, resumenColumns, {
    treatDashAsEmpty: true,
  });

  const {
    clearAllFilters: clearCreditosFilters,
    setSortConfig: setCreditosSortConfig,
  } = creditosTable;
  const {
    clearAllFilters: clearCuotasFilters,
    setSortConfig: setCuotasSortConfig,
  } = cuotasTable;
  const {
    clearAllFilters: clearResumenFilters,
    setSortConfig: setResumenSortConfig,
  } = resumenTable;

  const resetPreviewTables = useCallback(() => {
    clearCreditosFilters();
    setCreditosSortConfig({ key: null, direction: null });
    clearCuotasFilters();
    setCuotasSortConfig({ key: null, direction: null });
    clearResumenFilters();
    setResumenSortConfig({ key: null, direction: null });
  }, [
    clearCreditosFilters,
    setCreditosSortConfig,
    clearCuotasFilters,
    setCuotasSortConfig,
    clearResumenFilters,
    setResumenSortConfig,
  ]);

  useEffect(() => {
    resetPreviewTables();
  }, [tipoOperacion, resetPreviewTables]);

  useEffect(() => {
    const loadSocios = async () => {
      try {
        const res = await axiosClient.get('/api/v1/auxiliares/socios');
        setSocios(res.data);
      } catch (err) {
        console.error("Error loading socios:", err);
      }
    };
    loadSocios();
  }, []);

  useEffect(() => {
    if (editingCompra && socios.length > 0) {
      setTipoOperacion('COMPRA');

      const socioMatch = socios.find(s => s.razon_social === editingCompra.socio || s.cuit === editingCompra.cuit_vendedor);

      setCompraData({
        ...compraData,
        nombre: editingCompra.nombre || '',
        fecha: editingCompra.fecha_compra || '',
        tna: editingCompra.tna_descuento ? (editingCompra.tna_descuento * 100).toFixed(2) : '',
        socio: socioMatch ? socioMatch.id : '',
        recurso: editingCompra.recurso !== undefined ? editingCompra.recurso : true,
        iva: editingCompra.iva !== undefined ? editingCompra.iva : false,
      });
    }
  }, [editingCompra, socios]);

  const handleConfirmVenta = async (e) => {
    e.preventDefault();
    setLoading(true);
    setFeedback({ type: '', message: '' });

    try {
      const selectedSocio = socios.find(s => s.id === parseInt(ventaData.socio));
      const payload = {
        creditos_excluidos: creditosExcluidos,
        nombre_cartera: ventaData.nombre,
        fecha_venta: ventaData.fecha,
        tna_descuento: parseFloat(ventaData.tna) / 100, // as decimal
        cuit_comprador: selectedSocio ? selectedSocio.cuit : '',
        razon_social_comprador: selectedSocio ? selectedSocio.razon_social : '',
        mora: ventaData.mora,
        recurso: ventaData.recurso,
        iva: ventaData.iva,
        cuotas_completas: ventaData.cuotas_completas,
        fecha_emision_desde: ventaData.emision_desde || null,
        fecha_emision_hasta: ventaData.emision_hasta || null,
        fecha_vencimiento_desde: ventaData.vto_desde || null,
        fecha_vencimiento_hasta: ventaData.vto_hasta || null,
      };

      const res = await axiosClient.post('/api/v1/carteras/venta', payload);
      setFeedback({ type: 'success', message: `Venta registrada con éxito. ID: ${res.data.message || res.data.id}` });
      setShowPreviewModal(false);
    } catch (error) {
      const msg = error.response?.data?.detail || error.message;
      setFeedback({ type: 'error', message: `Error: ${msg}` });
    } finally {
      setLoading(false);
    }
  };

  const handleSimularVenta = async (e) => {
    if (e) e.preventDefault();
    if (!ventaData.socio) {
      setFeedback({ type: 'error', message: 'Debe seleccionar un socio comercial' });
      return;
    }
    setLoading(true);
    setFeedback({ type: '', message: '' });

    try {
      const selectedSocio = socios.find(s => s.id === parseInt(ventaData.socio));
      const payload = {
        creditos_excluidos: creditosExcluidos,
        nombre_cartera: ventaData.nombre,
        fecha_venta: ventaData.fecha,
        tna_descuento: parseFloat(ventaData.tna) / 100,
        cuit_comprador: selectedSocio ? selectedSocio.cuit : '',
        razon_social_comprador: selectedSocio ? selectedSocio.razon_social : '',
        mora: ventaData.mora,
        recurso: ventaData.recurso,
        iva: ventaData.iva,
        cuotas_completas: ventaData.cuotas_completas,
        fecha_emision_desde: ventaData.emision_desde || null,
        fecha_emision_hasta: ventaData.emision_hasta || null,
        fecha_vencimiento_desde: ventaData.vto_desde || null,
        fecha_vencimiento_hasta: ventaData.vto_hasta || null,
      };

      const res = await axiosClient.post('/api/v1/carteras/venta/preview', payload);
      resetPreviewTables();
      setPreviewData(res.data);
      setShowPreviewModal(true);
    } catch (error) {
      const msg = error.response?.data?.detail || error.message;
      setFeedback({ type: 'error', message: `Error en simulación: ${msg}` });
    } finally {
      setLoading(false);
    }
  };

  const handleToggleExcluir = (id) => {
    setCreditosExcluidos(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  // Removed useEffect for creditosExcluidos to do client-side recalculation instead

  const handleConfirmCompra = async (e) => {
    if (e) e.preventDefault();
    const hasFiles = Boolean(compraData.personasCsv && compraData.prestamosCsv && compraData.cuotasCsv);

    if (editingCompra && !hasFiles) {
      // Modificar solo metadatos (recurso, iva, nombre, fecha, tna) sin tocar créditos/cuotas
      setLoading(true);
      setFeedback({ type: '', message: '' });
      try {
        await axiosClient.patch(`/api/v1/carteras/${editingCompra.id}`, {
          nombre: compraData.nombre,
          fecha_compra: compraData.fecha,
          tna_descuento: parseFloat(compraData.tna) / 100,
          recurso: compraData.recurso,
          iva: compraData.iva
        });
        setFeedback({ type: 'success', message: 'Cartera actualizada con éxito.' });
        setShowPreviewModal(false);
        setEditingCompra(null);
        setCompraData({ nombre: '', fecha: '', tna: '', socio: '', recurso: true, iva: false, personasCsv: null, prestamosCsv: null, cuotasCsv: null });
        return;
      } catch (err) {
        setFeedback({ type: 'error', message: 'Error al actualizar cartera: ' + (err.response?.data?.detail || err.message) });
        return;
      } finally {
        setLoading(false);
      }
    }

    if (!compraData.personasCsv || !compraData.prestamosCsv || !compraData.cuotasCsv) {
      setFeedback({ type: 'error', message: 'Debe cargar los 3 archivos CSV para la compra.' });
      return;
    }
    setLoading(true);
    setFeedback({ type: '', message: '' });

    const selectedSocio = socios.find(s => s.id === parseInt(compraData.socio));
    const formData = new FormData();
    formData.append('nombre_cartera', compraData.nombre);
    formData.append('fecha_compra', compraData.fecha);
    formData.append('tna_descuento', parseFloat(compraData.tna) / 100);
    formData.append('cuit_vendedor', selectedSocio ? selectedSocio.cuit : '');
    formData.append('razon_social_vendedor', selectedSocio ? selectedSocio.razon_social : '');
    formData.append('recurso', compraData.recurso);
    formData.append('iva', compraData.iva);
    formData.append('personas_csv', compraData.personasCsv);
    formData.append('prestamos_csv', compraData.prestamosCsv);
    formData.append('cuotas_csv', compraData.cuotasCsv);

    try {
      if (editingCompra) {
        await axiosClient.delete(`/api/v1/carteras/${editingCompra.id}`);
      }
      const res = await axiosClient.post('/api/v1/carteras/compra', formData);
      setFeedback({ type: 'success', message: res.data.message || `Compra ${editingCompra ? 'actualizada' : 'registrada'} con éxito.` });
      setShowPreviewModal(false);
      setEditingCompra(null);
      setCompraData({ nombre: '', fecha: '', tna: '', socio: '', recurso: true, iva: false, personasCsv: null, prestamosCsv: null, cuotasCsv: null });
    } catch (error) {
      const data = error.response?.data;
      const msg = data?.detail || error.message;
      const fileName = data?.report_file;

      if (fileName) {
        setFeedback({
          type: 'error',
          message: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span>Error: {msg}</span>
              <button
                type="button"
                onClick={() => downloadReport(fileName)}
                className="btn-primary"
                style={{ width: 'fit-content', backgroundColor: 'var(--error)', border: 'none' }}
              >
                Descargar Reporte de Errores
              </button>
            </div>
          )
        });
      } else {
        setFeedback({ type: 'error', message: `Error: ${msg}` });
      }
    } finally {
      setLoading(false);
    }
  };

  const downloadReport = async (fileName) => {
    try {
      const response = await axiosClient.get(`/api/v1/carteras/compra/reportes/${fileName}`, {
        responseType: 'blob'
      });

      const blob = new Blob([response.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: fileName,
            types: [{
              description: 'Archivo Excel',
              accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] },
            }],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          return;
        } catch (err) {
          if (err.name === 'AbortError') return;
          console.error("SaveFilePicker fallback:", err);
        }
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      alert("Error al descargar el reporte.");
    }
  };

  const handleSimularCompra = async (e) => {
    if (e) e.preventDefault();
    const hasAnyFile = Boolean(compraData.personasCsv || compraData.prestamosCsv || compraData.cuotasCsv);
    const hasAllFiles = Boolean(compraData.personasCsv && compraData.prestamosCsv && compraData.cuotasCsv);

    if (editingCompra && !hasAnyFile) {
      // Previsualizar la cartera existente sin requerir subir nuevamente los archivos
      setLoading(true);
      setFeedback({ type: '', message: '' });
      try {
        const res = await axiosClient.get(`/api/v1/carteras/compra/${editingCompra.id}/preview`);
        resetPreviewTables();
        setPreviewData(res.data);
        setPreviewTab('resumen');
        setShowPreviewModal(true);
        return;
      } catch (error) {
        setFeedback({ type: 'error', message: 'Error al previsualizar cartera existente: ' + (error.response?.data?.detail || error.message) });
        return;
      } finally {
        setLoading(false);
      }
    }

    if (hasAnyFile && !hasAllFiles) {
      setFeedback({ type: 'error', message: 'Si desea reemplazar los archivos, debe seleccionar los 3 archivos CSV (Personas, Préstamos y Cuotas).' });
      return;
    }

    if (!compraData.personasCsv || !compraData.prestamosCsv || !compraData.cuotasCsv) {
      setFeedback({ type: 'error', message: 'Debe cargar los 3 archivos CSV para la compra.' });
      return;
    }
    if (!compraData.socio) {
      setFeedback({ type: 'error', message: 'Debe seleccionar un socio comercial' });
      return;
    }
    setLoading(true);
    setFeedback({ type: '', message: '' });

    const selectedSocio = socios.find(s => s.id === parseInt(compraData.socio));
    const formData = new FormData();
    formData.append('nombre_cartera', compraData.nombre);
    formData.append('fecha_compra', compraData.fecha);
    formData.append('tna_descuento', parseFloat(compraData.tna) / 100);
    formData.append('cuit_vendedor', selectedSocio ? selectedSocio.cuit : '');
    formData.append('razon_social_vendedor', selectedSocio ? selectedSocio.razon_social : '');
    formData.append('recurso', compraData.recurso);
    formData.append('iva', compraData.iva);
    formData.append('personas_csv', compraData.personasCsv);
    formData.append('prestamos_csv', compraData.prestamosCsv);
    formData.append('cuotas_csv', compraData.cuotasCsv);

    try {
      const res = await axiosClient.post('/api/v1/carteras/compra/preview', formData);
      resetPreviewTables();
      setPreviewData(res.data);
      setPreviewTab('resumen');
      setShowPreviewModal(true);
    } catch (error) {
      const data = error.response?.data;
      const msg = data?.detail || error.message;
      const fileName = data?.report_file;

      if (fileName) {
        setFeedback({
          type: 'error',
          message: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span>Error en simulación: {msg}</span>
              <button
                type="button"
                onClick={() => downloadReport(fileName)}
                className="btn-primary"
                style={{ width: 'fit-content', backgroundColor: 'var(--error)', border: 'none' }}
              >
                Descargar Reporte de Errores
              </button>
            </div>
          )
        });
      } else {
        setFeedback({ type: 'error', message: `Error en simulación: ${msg}` });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCreateSocio = async (e) => {
    e.preventDefault();
    setCreatingSocio(true);
    try {
      const payload = {
        ...newSocio,
        dia_corte: newSocio.dia_corte ? parseInt(newSocio.dia_corte, 10) : null
      };
      const res = await axiosClient.post('/api/v1/auxiliares/socios', payload);

      // Reload socios
      const sociosRes = await axiosClient.get('/api/v1/auxiliares/socios');
      setSocios(sociosRes.data);

      // Auto-select the newly created socio
      if (tipoOperacion === 'VENTA') setVentaData({ ...ventaData, socio: res.data.id });
      else setCompraData({ ...compraData, socio: res.data.id });

      setShowNewSocioModal(false);
      setNewSocio({ razon_social: '', cuit: '', domicilio_legal: '', contacto_nombre: '', mail: '', telefono: '', dia_corte: '', codigo_descuento: false });
      setFeedback({ type: 'success', message: 'Socio Comercial agregado exitosamente.' });
    } catch (error) {
      const msg = error.response?.data?.detail || error.message;
      alert("Error al crear socio: " + msg);
    } finally {
      setCreatingSocio(false);
    }
  };

  const formatMes = (mesStr) => {
    if (!mesStr || mesStr === 'Sin Fecha') return mesStr || '-';
    const parts = mesStr.split('-');
    if (parts.length === 2) return `${parts[1]}/${parts[0]}`;
    return mesStr;
  };

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <h2>Nueva Operación de Cartera</h2>
        <p>Ingrese los datos para registrar una nueva venta o compra de cartera.</p>
      </header>

      <div className="glass-panel" style={{ margin: '0 auto', padding: '32px' }}>
        <div className="form-group" style={{ marginBottom: '32px' }}>
          <label style={{ fontSize: '1.1em', marginBottom: '8px' }}>Seleccione el Tipo de Operación</label>
          <select value={tipoOperacion} onChange={(e) => { setTipoOperacion(e.target.value); setFeedback({ type: '', message: '' }); }} className="input-field" style={{ fontSize: '1.1em', padding: '12px' }}>
            <option value="VENTA">Venta de Cartera</option>
            <option value="COMPRA">Compra de Cartera {editingCompra ? '(Edición)' : ''}</option>
          </select>
        </div>

        {tipoOperacion === 'VENTA' && (
          <form onSubmit={handleSimularVenta}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginBottom: '24px' }}>
              <div className="form-group">
                <label>Nombre de Cartera</label>
                <input type="text" className="input-field" required value={ventaData.nombre} onChange={(e) => setVentaData({ ...ventaData, nombre: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Fecha de Venta</label>
                <input type="date" className="input-field" required value={ventaData.fecha} onChange={(e) => setVentaData({ ...ventaData, fecha: e.target.value })} />
              </div>
              <div className="form-group">
                <label>TNA Descuento (%)</label>
                <input type="number" step="0.01" className="input-field" required value={ventaData.tna} onChange={(e) => setVentaData({ ...ventaData, tna: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Socio Comercial (Comprador)</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select className="input-field" required value={ventaData.socio} onChange={(e) => setVentaData({ ...ventaData, socio: e.target.value })} style={{ flex: 1 }}>
                    <option value="" disabled>Seleccione socio...</option>
                    {socios.map(s => <option key={s.id} value={s.id}>{s.razon_social}</option>)}
                  </select>
                  {canCreateSocio && (
                    <button type="button" className="btn-secondary" onClick={() => setShowNewSocioModal(true)} style={{ padding: '0 12px' }}>
                      + Nuevo
                    </button>
                  )}
                </div>
              </div>

              {/* Filtros de Fechas */}
              <div className="form-group">
                <label>Emisión Crédito Desde</label>
                <input type="date" className="input-field" required value={ventaData.emision_desde} onChange={(e) => setVentaData({ ...ventaData, emision_desde: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Emisión Crédito Hasta</label>
                <input type="date" className="input-field" required value={ventaData.emision_hasta} onChange={(e) => setVentaData({ ...ventaData, emision_hasta: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Vencimiento Cuota Desde</label>
                <input type="date" className="input-field" required value={ventaData.vto_desde} onChange={(e) => setVentaData({ ...ventaData, vto_desde: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Vencimiento Cuota Hasta</label>
                <input type="date" className="input-field" required value={ventaData.vto_hasta} onChange={(e) => setVentaData({ ...ventaData, vto_hasta: e.target.value })} />
              </div>

              {/* Switches */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '24px', gridColumn: 'span 2', background: 'rgba(255,255,255,0.05)', padding: '24px', borderRadius: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={ventaData.mora} onChange={(e) => setVentaData({ ...ventaData, mora: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Incluir Mora
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={ventaData.recurso} onChange={(e) => setVentaData({ ...ventaData, recurso: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Con Recurso
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={ventaData.iva} onChange={(e) => setVentaData({ ...ventaData, iva: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Incluir IVA
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={ventaData.cuotas_completas} onChange={(e) => setVentaData({ ...ventaData, cuotas_completas: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Cuotas Completas
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '16px', marginTop: '32px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
              <button type="submit" className="btn-primary" style={{ padding: '12px 32px', fontSize: '1.1em' }} disabled={loading}>
                {loading ? 'Procesando...' : 'Simular Venta'}
              </button>
            </div>
          </form>
        )}

        {tipoOperacion === 'COMPRA' && (
          <form onSubmit={handleSimularCompra}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginBottom: '24px' }}>
              <div className="form-group">
                <label>Nombre de Cartera</label>
                <input type="text" className="input-field" required value={compraData.nombre} onChange={(e) => setCompraData({ ...compraData, nombre: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Fecha de Compra</label>
                <input type="date" className="input-field" required value={compraData.fecha} onChange={(e) => setCompraData({ ...compraData, fecha: e.target.value })} />
              </div>
              <div className="form-group">
                <label>TNA Descuento (%)</label>
                <input type="number" step="0.01" className="input-field" required value={compraData.tna} onChange={(e) => setCompraData({ ...compraData, tna: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Socio Comercial (Vendedor)</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select className="input-field" required value={compraData.socio} onChange={(e) => setCompraData({ ...compraData, socio: e.target.value })} style={{ flex: 1 }}>
                    <option value="" disabled>Seleccione socio...</option>
                    {socios.map(s => <option key={s.id} value={s.id}>{s.razon_social}</option>)}
                  </select>
                  {canCreateSocio && (
                    <button type="button" className="btn-secondary" onClick={() => setShowNewSocioModal(true)} style={{ padding: '0 12px' }}>
                      + Nuevo
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div style={{ marginBottom: '24px' }}>
              <label style={{ display: 'block', marginBottom: '12px', fontSize: '0.9em', color: 'var(--text-secondary)' }}>Condiciones Comerciales</label>
              <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={compraData.recurso} onChange={(e) => setCompraData({ ...compraData, recurso: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Con Recurso
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 500, cursor: 'pointer' }}>
                  <div className="toggle-switch">
                    <input type="checkbox" checked={compraData.iva} onChange={(e) => setCompraData({ ...compraData, iva: e.target.checked })} />
                    <span className="slider"></span>
                  </div>
                  Incluir IVA
                </label>
              </div>
            </div>

            <div style={{ marginBottom: '24px', background: 'rgba(0,0,0,0.2)', padding: '24px', borderRadius: '8px' }}>
              <h4 style={{ marginBottom: '16px', fontSize: '1.1em' }}>
                Archivos a Importar (CSV)
                {editingCompra && (
                  <span style={{ marginLeft: '10px', fontSize: '0.85em', color: 'var(--text-secondary)', fontWeight: 'normal' }}>
                    (Opcional: deje vacío para mantener los créditos y cuotas actuales)
                  </span>
                )}
              </h4>
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label>Personas (personas.csv)</label>
                <input type="file" accept=".csv" className="input-field" required={!editingCompra} onChange={(e) => setCompraData({ ...compraData, personasCsv: e.target.files[0] })} />
              </div>
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label>Préstamos (prestamos.csv)</label>
                <input type="file" accept=".csv" className="input-field" required={!editingCompra} onChange={(e) => setCompraData({ ...compraData, prestamosCsv: e.target.files[0] })} />
              </div>
              <div className="form-group">
                <label>Cuotas (cuotas.csv)</label>
                <input type="file" accept=".csv" className="input-field" required={!editingCompra} onChange={(e) => setCompraData({ ...compraData, cuotasCsv: e.target.files[0] })} />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '16px', marginTop: '32px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
              {editingCompra && (
                <button type="button" onClick={() => { setEditingCompra(null); setTipoOperacion('VENTA'); }} className="btn-secondary" style={{ padding: '12px 32px', fontSize: '1.1em' }} disabled={loading}>
                  Cancelar Edición
                </button>
              )}
              <button type="submit" className="btn-primary" style={{ padding: '12px 32px', fontSize: '1.1em' }} disabled={loading}>
                {loading ? 'Procesando...' : (editingCompra ? 'Re-Simular Compra' : 'Simular Compra')}
              </button>
            </div>
          </form>
        )}

        {feedback.message && (
          <div style={{ marginTop: '24px', padding: '16px', borderRadius: '8px', fontSize: '15px', fontWeight: 500, backgroundColor: feedback.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)', color: feedback.type === 'error' ? 'var(--error)' : 'var(--accent-secondary)' }}>
            {feedback.message}
          </div>
        )}

      </div>

      {showNewSocioModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
          backdropFilter: 'blur(4px)'
        }}>
          <div className="glass-panel" style={{
            width: '100%', padding: '32px', position: 'relative',
            maxHeight: '90vh', overflowY: 'auto'
          }}>
            <button onClick={() => setShowNewSocioModal(false)} className="btn-secondary" style={{
              position: 'absolute', top: '16px', right: '16px', padding: '4px 12px'
            }}>X</button>
            <h3 style={{ marginBottom: '24px', fontFamily: 'var(--font-heading)' }}>Nuevo Socio Comercial</h3>

            <form onSubmit={handleCreateSocio} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group">
                <label>Razón Social *</label>
                <input type="text" className="input-field" required value={newSocio.razon_social} onChange={(e) => setNewSocio({ ...newSocio, razon_social: e.target.value })} />
              </div>
              <div className="form-group">
                <label>CUIT (Solo números) *</label>
                <input type="text" className="input-field" required value={newSocio.cuit} onChange={(e) => setNewSocio({ ...newSocio, cuit: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Día de Corte *</label>
                <input type="number" className="input-field" required min="1" max="31" value={newSocio.dia_corte} onChange={(e) => setNewSocio({ ...newSocio, dia_corte: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Domicilio Legal</label>
                <input type="text" className="input-field" value={newSocio.domicilio_legal} onChange={(e) => setNewSocio({ ...newSocio, domicilio_legal: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="form-group">
                  <label>Contacto (Nombre)</label>
                  <input type="text" className="input-field" value={newSocio.contacto_nombre} onChange={(e) => setNewSocio({ ...newSocio, contacto_nombre: e.target.value })} />
                </div>
                <div className="form-group">
                  <label htmlFor="codigo_descuento" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, width: 'fit-content' }}>
                    <div className="toggle-switch">
                      <input type="checkbox" name="codigo_descuento" checked={!!newSocio.codigo_descuento} onChange={(e) => setNewSocio({ ...newSocio, codigo_descuento: e.target.checked })} id="codigo_descuento" />
                      <span className="slider"></span>
                    </div>
                    ¿Código de Descuento?
                    <strong style={{ color: newSocio.codigo_descuento ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                      {newSocio.codigo_descuento ? 'SÍ' : 'NO'}
                    </strong>
                  </label>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div className="form-group">
                  <label>Email</label>
                  <input type="email" className="input-field" value={newSocio.mail} onChange={(e) => setNewSocio({ ...newSocio, mail: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>Teléfono</label>
                  <input type="text" className="input-field" value={newSocio.telefono} onChange={(e) => setNewSocio({ ...newSocio, telefono: e.target.value })} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '16px' }}>
                <button type="button" onClick={() => setShowNewSocioModal(false)} className="btn-secondary">Cancelar</button>
                <button type="submit" className="btn-primary" disabled={creatingSocio}>
                  {creatingSocio ? 'Creando...' : 'Crear Socio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showPreviewModal && previewData && (() => {
        const activeCreditosCount = tipoOperacion === 'VENTA'
          ? previewData.creditos.filter(c => !creditosExcluidos.includes(c.id)).length
          : previewData.creditos.length;
        const activeCuotasCount = tipoOperacion === 'VENTA'
          ? previewData.cuotas.filter(c => c.incluida && !creditosExcluidos.includes(c.credito_id)).length
          : previewData.cuotas.filter(c => c.comprada).length;
        const totalPrecio = tipoOperacion === 'VENTA'
          ? previewData.creditos.filter(c => !creditosExcluidos.includes(c.id)).reduce((acc, c) => acc + (c.valor_actual || 0), 0)
          : previewData.resumen.reduce((acc, r) => acc + (r.valor_actual || 0), 0);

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
              {/* Header: Title, Badges & Controls */}
              <div style={{ padding: '14px 24px 10px', borderBottom: '1px solid rgba(255,255,255,0.08)', flexShrink: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.2rem' }}>
                      Simulación de {tipoOperacion === 'VENTA' ? 'Venta' : 'Compra'} de Cartera
                    </h3>
                    <span className="badge" style={{ backgroundColor: 'rgba(255,255,255,0.08)', padding: '4px 10px', borderRadius: '16px', fontSize: '12px' }}>
                      <strong>Régimen:</strong> {(tipoOperacion === 'VENTA' ? ventaData.recurso : compraData.recurso) ? 'Con Recurso' : 'Sin Recurso'}
                    </span>
                    <span className="badge" style={{ backgroundColor: 'rgba(255,255,255,0.08)', padding: '4px 10px', borderRadius: '16px', fontSize: '12px' }}>
                      <strong>IVA:</strong> {(tipoOperacion === 'VENTA' ? ventaData.iva : compraData.iva) ? 'Incluye IVA' : 'Sin IVA'}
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
                      onClick={() => setShowPreviewModal(false)}
                      className="btn-secondary"
                      style={{ padding: '6px 10px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      title="Cerrar"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                {/* Compact KPI ribbon */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: '10px',
                  marginBottom: '10px'
                }}>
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

              {/* Modal Body: Active Tab Content */}
              <div style={{ flex: 1, minHeight: 0, padding: '12px 24px 12px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {previewTab === 'creditos' && (() => {
                  const activeFiltered = creditosTable.filteredData.filter(c => tipoOperacion === 'COMPRA' || !creditosExcluidos.includes(c.id));
                  const sortedCreditos = creditosTable.sortedData;
                  const totalMonto = activeFiltered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.monto_otorgado : c.capital_vendido) || 0, 0);
                  const totalCuotas = activeFiltered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.total_cuotas : c.plazo) || 0, 0);
                  const totalCeder = activeFiltered.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.cuotas_a_ceder : c.cuotas_compradas) || 0, 0);
                  const totalVa = activeFiltered.reduce((acc, c) => acc + (c.valor_actual || 0), 0);

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexShrink: 0 }}>
                        <ClearFiltersButton
                          activeCount={creditosTable.activeFilterCount}
                          onClear={creditosTable.clearAllFilters}
                          style={{ height: '32px', padding: '0 12px', fontSize: '12px' }}
                        />
                        <ExportExcelButton data={creditosData} filteredData={sortedCreditos} filename="preview_creditos" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_CREDITOS_VENTA : COLUMNS_PREVIEW_CREDITOS_COMPRA} />
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                          Mostrando {sortedCreditos.length} de {creditosData.length} créditos
                        </span>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)', overflow: 'auto', flex: 1, minHeight: 0 }}>
                        <table className="data-table compact" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                          <thead style={{ position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
                            {tipoOperacion === 'VENTA' ? (
                              <tr>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('id')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>ID <SortIcon columnKey="id" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={creditosTable.availableOptions.id || []}
                                      selectedOptions={creditosTable.filters.id || []}
                                      onChange={val => creditosTable.setFilter('id', val)}
                                      title="Filtrar IDs..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('cliente')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Cliente <SortIcon columnKey="cliente" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelTextFilter
                                      value={creditosTable.filters.cliente || ''}
                                      onChange={val => creditosTable.setFilter('cliente', val)}
                                      hasEmpty={creditosTable.hasEmptyOptions.cliente}
                                      title="Filtrar Cliente..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('socio_originador')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Originador <SortIcon columnKey="socio_originador" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={creditosTable.availableOptions.socio_originador || []}
                                      selectedOptions={creditosTable.filters.socio_originador || []}
                                      onChange={val => creditosTable.setFilter('socio_originador', val)}
                                      title="Filtrar Originador..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('fecha_emision')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>F. Emisión <SortIcon columnKey="fecha_emision" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelDateFilter
                                      availableDates={creditosTable.availableOptions.fecha_emision || []}
                                      selectedDates={creditosTable.filters.fecha_emision || []}
                                      onChange={dates => creditosTable.setFilter('fecha_emision', dates)}
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('estado')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Estado <SortIcon columnKey="estado" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={creditosTable.availableOptions.estado || []}
                                      selectedOptions={creditosTable.filters.estado || []}
                                      onChange={val => creditosTable.setFilter('estado', val)}
                                      title="Filtrar Estado..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('monto_otorgado')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Monto Orig. <SortIcon columnKey="monto_otorgado" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.monto_otorgado || {}} onChange={r => creditosTable.setFilter('monto_otorgado', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('total_cuotas')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Cuotas <SortIcon columnKey="total_cuotas" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.total_cuotas || {}} onChange={r => creditosTable.setFilter('total_cuotas', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('cuotas_a_ceder')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>A Ceder <SortIcon columnKey="cuotas_a_ceder" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.cuotas_a_ceder || {}} onChange={r => creditosTable.setFilter('cuotas_a_ceder', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('valor_actual')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Valor Actual <SortIcon columnKey="valor_actual" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.valor_actual || {}} onChange={r => creditosTable.setFilter('valor_actual', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                                  Acciones
                                </th>
                              </tr>
                            ) : (
                              <tr>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('id_externo')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>ID Externo <SortIcon columnKey="id_externo" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={creditosTable.availableOptions.id_externo || []}
                                      selectedOptions={creditosTable.filters.id_externo || []}
                                      onChange={val => creditosTable.setFilter('id_externo', val)}
                                      title="Filtrar IDs..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('cliente_nombre')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Cliente <SortIcon columnKey="cliente_nombre" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelTextFilter
                                      value={creditosTable.filters.cliente_nombre || ''}
                                      onChange={val => creditosTable.setFilter('cliente_nombre', val)}
                                      hasEmpty={creditosTable.hasEmptyOptions.cliente_nombre}
                                      title="Filtrar Cliente..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('fecha_emision')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>F. Emisión <SortIcon columnKey="fecha_emision" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelDateFilter
                                      availableDates={creditosTable.availableOptions.fecha_emision || []}
                                      selectedDates={creditosTable.filters.fecha_emision || []}
                                      onChange={dates => creditosTable.setFilter('fecha_emision', dates)}
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('capital_vendido')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Cap. Vendido <SortIcon columnKey="capital_vendido" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.capital_vendido || {}} onChange={r => creditosTable.setFilter('capital_vendido', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('plazo')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Plazo <SortIcon columnKey="plazo" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.plazo || {}} onChange={r => creditosTable.setFilter('plazo', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('cuotas_compradas')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Adquiridas <SortIcon columnKey="cuotas_compradas" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.cuotas_compradas || {}} onChange={r => creditosTable.setFilter('cuotas_compradas', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => creditosTable.toggleSort('valor_actual')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Valor Actual <SortIcon columnKey="valor_actual" sortConfig={creditosTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={creditosTable.filters.valor_actual || {}} onChange={r => creditosTable.setFilter('valor_actual', r)} />
                                  </div>
                                </th>
                              </tr>
                            )}
                          </thead>
                          <tbody>
                            {sortedCreditos.length === 0 && (
                              <tr><td colSpan={tipoOperacion === 'VENTA' ? 10 : 7} style={{ textAlign: 'center', padding: '16px' }}>No hay créditos que coincidan.</td></tr>
                            )}
                            {sortedCreditos.map((c, i) => (
                              tipoOperacion === 'VENTA' ? (
                                <tr key={i} style={{ opacity: creditosExcluidos.includes(c.id) ? 0.45 : 1 }}>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.id}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.cliente}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.socio_originador || '-'}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.fecha_emision || '-'}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.estado}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.monto_otorgado || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.total_cuotas}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{creditosExcluidos.includes(c.id) ? 0 : c.cuotas_a_ceder}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px', color: 'var(--accent-secondary)' }}>${(creditosExcluidos.includes(c.id) ? 0 : (c.valor_actual || 0)).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleExcluir(c.id)}
                                      style={{
                                        padding: '3px 8px',
                                        fontSize: '11px',
                                        borderRadius: '4px',
                                        border: '1px solid',
                                        cursor: 'pointer',
                                        transition: 'all 0.2s ease',
                                        backgroundColor: creditosExcluidos.includes(c.id) ? 'var(--bg-panel)' : 'rgba(239, 68, 68, 0.12)',
                                        borderColor: creditosExcluidos.includes(c.id) ? 'var(--border-color)' : 'var(--error)',
                                        color: creditosExcluidos.includes(c.id) ? 'var(--text-secondary)' : 'var(--error)'
                                      }}
                                    >
                                      {creditosExcluidos.includes(c.id) ? 'Incluir' : 'Excluir'}
                                    </button>
                                  </td>
                                </tr>
                              ) : (
                                <tr key={i}>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.id_externo}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.cliente_nombre}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.fecha_emision || '-'}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.capital_vendido || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.plazo}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.cuotas_compradas}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px', color: 'var(--accent-secondary)' }}>${(c.valor_actual || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                </tr>
                              )
                            ))}
                          </tbody>
                          <tfoot style={{ position: 'sticky', bottom: 0, zIndex: 10, background: '#0e1217', boxShadow: '0 -2px 6px rgba(0,0,0,0.4)', borderTop: '2px solid rgba(255,255,255,0.15)' }}>
                            <tr style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <td colSpan={tipoOperacion === 'VENTA' ? 5 : 3} style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>Totales:</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalMonto.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'center', padding: '9px 10px', fontWeight: 'bold' }}>{totalCuotas}</td>
                              <td style={{ textAlign: 'center', padding: '9px 10px', fontWeight: 'bold' }}>{totalCeder}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              {tipoOperacion === 'VENTA' && <td></td>}
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {previewTab === 'cuotas' && (() => {
                  const activeFilteredCuotas = cuotasTable.filteredData.filter(c => tipoOperacion === 'COMPRA' || !creditosExcluidos.includes(c.credito_id));
                  const sortedCuotas = cuotasTable.sortedData;
                  const totalCap = activeFilteredCuotas.reduce((acc, c) => acc + (c.capital || 0), 0);
                  const totalInt = activeFilteredCuotas.reduce((acc, c) => acc + (c.interes || 0), 0);
                  const totalIva = activeFilteredCuotas.reduce((acc, c) => acc + (c.iva || 0), 0);
                  const totalTotal = activeFilteredCuotas.reduce((acc, c) => acc + (tipoOperacion === 'VENTA' ? c.total_cuota : c.total) || 0, 0);
                  const totalVa = activeFilteredCuotas.reduce((acc, c) => acc + (c.valor_actual || 0), 0);

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexShrink: 0 }}>
                        <ClearFiltersButton
                          activeCount={cuotasTable.activeFilterCount}
                          onClear={cuotasTable.clearAllFilters}
                          style={{ height: '32px', padding: '0 12px', fontSize: '12px' }}
                        />
                        <ExportExcelButton data={cuotasData} filteredData={sortedCuotas} filename="preview_cuotas" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_CUOTAS_VENTA : COLUMNS_PREVIEW_CUOTAS_COMPRA} />
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                          Mostrando {sortedCuotas.length} de {cuotasData.length} cuotas
                        </span>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)', overflow: 'auto', flex: 1, minHeight: 0 }}>
                        <table className="data-table compact" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                          <thead style={{ position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
                            {tipoOperacion === 'VENTA' ? (
                              <tr>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('credito_id')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Crédito ID <SortIcon columnKey="credito_id" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={cuotasTable.availableOptions.credito_id || []}
                                      selectedOptions={cuotasTable.filters.credito_id || []}
                                      onChange={val => cuotasTable.setFilter('credito_id', val)}
                                      title="Filtrar IDs..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('nro_cuota')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Nro Cuota <SortIcon columnKey="nro_cuota" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.nro_cuota || {}} onChange={r => cuotasTable.setFilter('nro_cuota', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('fecha_vencimiento')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelDateFilter
                                      availableDates={cuotasTable.availableOptions.fecha_vencimiento || []}
                                      selectedDates={cuotasTable.filters.fecha_vencimiento || []}
                                      onChange={dates => cuotasTable.setFilter('fecha_vencimiento', dates)}
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('capital')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Capital <SortIcon columnKey="capital" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.capital || {}} onChange={r => cuotasTable.setFilter('capital', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('interes')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Interés <SortIcon columnKey="interes" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.interes || {}} onChange={r => cuotasTable.setFilter('interes', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('iva')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>IVA <SortIcon columnKey="iva" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.iva || {}} onChange={r => cuotasTable.setFilter('iva', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('total_cuota')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Total Cuota <SortIcon columnKey="total_cuota" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.total_cuota || {}} onChange={r => cuotasTable.setFilter('total_cuota', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('valor_actual')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Valor Actual <SortIcon columnKey="valor_actual" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.valor_actual || {}} onChange={r => cuotasTable.setFilter('valor_actual', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('incluida')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Incluida <SortIcon columnKey="incluida" sortConfig={cuotasTable.sortConfig} /></div>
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
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('credito_id_externo')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>ID Ext. <SortIcon columnKey="credito_id_externo" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelListFilter
                                      availableOptions={cuotasTable.availableOptions.credito_id_externo || []}
                                      selectedOptions={cuotasTable.filters.credito_id_externo || []}
                                      onChange={val => cuotasTable.setFilter('credito_id_externo', val)}
                                      title="Filtrar IDs..."
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('nro_cuota')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Cuota <SortIcon columnKey="nro_cuota" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.nro_cuota || {}} onChange={r => cuotasTable.setFilter('nro_cuota', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('fecha_vencimiento')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>Vencimiento <SortIcon columnKey="fecha_vencimiento" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelDateFilter
                                      availableDates={cuotasTable.availableOptions.fecha_vencimiento || []}
                                      selectedDates={cuotasTable.filters.fecha_vencimiento || []}
                                      onChange={dates => cuotasTable.setFilter('fecha_vencimiento', dates)}
                                    />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('capital')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Capital <SortIcon columnKey="capital" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.capital || {}} onChange={r => cuotasTable.setFilter('capital', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('interes')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Interés <SortIcon columnKey="interes" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.interes || {}} onChange={r => cuotasTable.setFilter('interes', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('iva')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>IVA <SortIcon columnKey="iva" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.iva || {}} onChange={r => cuotasTable.setFilter('iva', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('total')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Total <SortIcon columnKey="total" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.total || {}} onChange={r => cuotasTable.setFilter('total', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('valor_actual')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Valor Actual <SortIcon columnKey="valor_actual" sortConfig={cuotasTable.sortConfig} /></div>
                                  <div onClick={e => e.stopPropagation()}>
                                    <ExcelNumberRangeFilter selectedRange={cuotasTable.filters.valor_actual || {}} onChange={r => cuotasTable.setFilter('valor_actual', r)} />
                                  </div>
                                </th>
                                <th style={{ textAlign: 'center', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => cuotasTable.toggleSort('comprada')}>
                                  <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', margin: '0 auto' }}>Comprada <SortIcon columnKey="comprada" sortConfig={cuotasTable.sortConfig} /></div>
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
                            {sortedCuotas.length === 0 && (
                              <tr><td colSpan={tipoOperacion === 'VENTA' ? 9 : 9} style={{ textAlign: 'center', padding: '16px' }}>No hay cuotas que coincidan.</td></tr>
                            )}
                            {sortedCuotas.map((c, i) => (
                              tipoOperacion === 'VENTA' ? (
                                <tr key={i} style={{ opacity: c.incluida && !creditosExcluidos.includes(c.credito_id) ? 1 : 0.45 }}>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.credito_id}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.nro_cuota}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.fecha_vencimiento}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.capital || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.interes || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.iva || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.total_cuota || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px', color: 'var(--accent-secondary)' }}>${(creditosExcluidos.includes(c.credito_id) ? 0 : (c.valor_actual || 0)).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>
                                    <span className={`badge ${c.incluida && !creditosExcluidos.includes(c.credito_id) ? 'success' : 'danger'}`}>
                                      {c.incluida && !creditosExcluidos.includes(c.credito_id) ? 'Sí' : 'No'}
                                    </span>
                                  </td>
                                </tr>
                              ) : (
                                <tr key={i} style={{ opacity: c.comprada ? 1 : 0.45 }}>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.credito_id_externo}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.nro_cuota}</td>
                                  <td style={{ textAlign: 'left', padding: '7px 10px' }}>{c.fecha_vencimiento}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.capital || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.interes || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.iva || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(c.total || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px', color: 'var(--accent-secondary)' }}>${(c.valor_actual || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'center', padding: '7px 10px' }}>{c.comprada ? 'Sí' : 'No'}</td>
                                </tr>
                              )
                            ))}
                          </tbody>
                          <tfoot style={{ position: 'sticky', bottom: 0, zIndex: 10, background: '#0e1217', boxShadow: '0 -2px 6px rgba(0,0,0,0.4)', borderTop: '2px solid rgba(255,255,255,0.15)' }}>
                            <tr style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <td colSpan={3} style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>Totales:</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalCap.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalInt.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalIva.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalTotal.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td></td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {previewTab === 'resumen' && (() => {
                  const sortedResumen = resumenTable.sortedData;
                  const filtered = resumenTable.filteredData;
                  const totalCuotas = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.cantidad : r.cantidad_cuotas) || 0, 0);
                  const totalCap = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.capital : r.capital_total) || 0, 0);
                  const totalInt = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.interes : r.interes_total) || 0, 0);
                  const totalIva = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.iva : r.iva_total) || 0, 0);
                  const totalTot = filtered.reduce((acc, r) => acc + (tipoOperacion === 'VENTA' ? r.total_cuota : r.monto_total) || 0, 0);
                  const totalVa = filtered.reduce((acc, r) => acc + (r.valor_actual || 0), 0);

                  const mesKey = tipoOperacion === 'VENTA' ? 'fecha_vencimiento' : 'mes';
                  const cantKey = tipoOperacion === 'VENTA' ? 'cantidad' : 'cantidad_cuotas';
                  const capKey = tipoOperacion === 'VENTA' ? 'capital' : 'capital_total';
                  const intKey = tipoOperacion === 'VENTA' ? 'interes' : 'interes_total';
                  const ivaKey = tipoOperacion === 'VENTA' ? 'iva' : 'iva_total';
                  const totKey = tipoOperacion === 'VENTA' ? 'total_cuota' : 'monto_total';

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexShrink: 0 }}>
                        <ClearFiltersButton
                          activeCount={resumenTable.activeFilterCount}
                          onClear={resumenTable.clearAllFilters}
                          style={{ height: '32px', padding: '0 12px', fontSize: '12px' }}
                        />
                        <ExportExcelButton data={resumenData} filteredData={sortedResumen} filename="preview_vencimientos" columns={tipoOperacion === 'VENTA' ? COLUMNS_PREVIEW_RESUMEN_VENTA : COLUMNS_PREVIEW_RESUMEN_COMPRA} />
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                          Mostrando {sortedResumen.length} de {resumenData.length} períodos de vencimiento
                        </span>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)', overflow: 'auto', flex: 1, minHeight: 0 }}>
                        <table className="data-table compact" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                          <thead style={{ position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-panel)', boxShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
                            <tr>
                              <th style={{ textAlign: 'left', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(mesKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content' }}>{tipoOperacion === 'VENTA' ? 'Mes Vto.' : 'Mes'} <SortIcon columnKey={mesKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelDateFilter
                                    availableDates={resumenTable.availableOptions[mesKey] || []}
                                    selectedDates={resumenTable.filters[mesKey] || []}
                                    onChange={dates => resumenTable.setFilter(mesKey, dates)}
                                  />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(cantKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Cuotas <SortIcon columnKey={cantKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters[cantKey] || {}} onChange={r => resumenTable.setFilter(cantKey, r)} />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(capKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Capital Total <SortIcon columnKey={capKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters[capKey] || {}} onChange={r => resumenTable.setFilter(capKey, r)} />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(intKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Interés Total <SortIcon columnKey={intKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters[intKey] || {}} onChange={r => resumenTable.setFilter(intKey, r)} />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(ivaKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>IVA Total <SortIcon columnKey={ivaKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters[ivaKey] || {}} onChange={r => resumenTable.setFilter(ivaKey, r)} />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort(totKey)}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Monto Total <SortIcon columnKey={totKey} sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters[totKey] || {}} onChange={r => resumenTable.setFilter(totKey, r)} />
                                </div>
                              </th>
                              <th style={{ textAlign: 'right', padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }} onClick={() => resumenTable.toggleSort('valor_actual')}>
                                <div style={{ display: 'flex', alignItems: 'center', width: 'fit-content', marginLeft: 'auto' }}>Valor Actual <SortIcon columnKey="valor_actual" sortConfig={resumenTable.sortConfig} /></div>
                                <div onClick={e => e.stopPropagation()}>
                                  <ExcelNumberRangeFilter selectedRange={resumenTable.filters.valor_actual || {}} onChange={r => resumenTable.setFilter('valor_actual', r)} />
                                </div>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {sortedResumen.length === 0 && (
                              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '16px' }}>No hay vencimientos que coincidan.</td></tr>
                            )}
                            {sortedResumen.map((r, i) => {
                              const cant = tipoOperacion === 'VENTA' ? r.cantidad : r.cantidad_cuotas;
                              const cap = tipoOperacion === 'VENTA' ? r.capital : r.capital_total;
                              const int = tipoOperacion === 'VENTA' ? r.interes : r.interes_total;
                              const iva = tipoOperacion === 'VENTA' ? r.iva : r.iva_total;
                              const tot = tipoOperacion === 'VENTA' ? r.total_cuota : r.monto_total;
                              const mesVal = tipoOperacion === 'VENTA' ? r.fecha_vencimiento : r.mes;
                              return (
                                <tr key={i}>
                                  <td style={{ textAlign: 'left', padding: '7px 10px', fontWeight: '500' }}>{formatMes(mesVal)}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>{cant}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(cap || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(int || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(iva || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px' }}>${(tot || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                  <td style={{ textAlign: 'right', padding: '7px 10px', color: 'var(--accent-secondary)', fontWeight: '500' }}>${(r.valor_actual || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot style={{ position: 'sticky', bottom: 0, zIndex: 10, background: '#0e1217', boxShadow: '0 -2px 6px rgba(0,0,0,0.4)', borderTop: '2px solid rgba(255,255,255,0.15)' }}>
                            <tr style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>Totales:</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>{totalCuotas}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalCap.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalInt.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalIva.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold' }}>${totalTot.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                              <td style={{ textAlign: 'right', padding: '9px 10px', fontWeight: 'bold', color: 'var(--accent-secondary)' }}>${totalVa.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Footer Actions */}
              <div style={{
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: '12px',
                padding: '12px 24px',
                borderTop: '1px solid rgba(255,255,255,0.08)',
                background: 'var(--bg-panel)',
                flexShrink: 0
              }}>
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(false)}
                  className="btn-secondary"
                  style={{ padding: '8px 16px', fontSize: '13px' }}
                >
                  Volver al Formulario
                </button>
                <button
                  type="button"
                  onClick={tipoOperacion === 'VENTA' ? handleConfirmVenta : handleConfirmCompra}
                  className="btn-primary"
                  disabled={loading || previewData.resumen.length === 0}
                  style={{ padding: '8px 20px', fontSize: '13px' }}
                >
                  {loading ? 'Confirmando...' : (tipoOperacion === 'VENTA' ? 'Confirmar Venta' : (editingCompra ? 'Actualizar Compra' : 'Confirmar Compra'))}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
};

export default PortfolioOriginationPage;
