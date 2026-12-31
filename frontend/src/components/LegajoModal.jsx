import { useState, useEffect } from 'react';
import { GripVertical } from 'lucide-react';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import { getUserRole, isExternalUser, isInternalApprover } from '../utils/roles';

const formatCurrency = (num) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(num);
};

const PAPELERIA_STATES = [
  'CARGANDO',
  'OBSERVADO',
  'PENDIENTE_ANALISIS',
  'ANALIZADO',
  'FIRMADO',
  'APROBADO',
];

const SIGNED_FLAG_STATES = [
  'CARGANDO',
  'OBSERVADO',
  'PENDIENTE_ANALISIS',
  'ANALIZADO',
  'APROBADO',
];

const TRANSFER_ENABLED_STATES = ['APROBADO', 'ACTIVO'];

const LegajoModal = ({
  creditoId,
  creditoEstado,
  onClose,
  readOnly = false,
  allowUploadOnly = false,
  onDocumentsChanged,
}) => {
  const { user } = useAuthStore();
  const isExternal = isExternalUser(user);

  const [documentos, setDocumentos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState(null);
  const [transferencias, setTransferencias] = useState([]);
  const [selectedTransferencia, setSelectedTransferencia] = useState('');
  const [isLegajoFirmado, setIsLegajoFirmado] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [downloadingMerged, setDownloadingMerged] = useState(false);
  const [downloadingDocIds, setDownloadingDocIds] = useState({});
  const [draggedDocId, setDraggedDocId] = useState(null);
  const [dragOverDocId, setDragOverDocId] = useState(null);

  const role = getUserRole(user);
  const canSelectTransfer = !isExternal && TRANSFER_ENABLED_STATES.includes(creditoEstado);
  const showSignedCheckbox = SIGNED_FLAG_STATES.includes(creditoEstado);
  const hasCreditWriteRole = isExternal || !role || isInternalApprover(user);
  const showPapeleriaGenerator = hasCreditWriteRole && PAPELERIA_STATES.includes(creditoEstado);
  const canReorder = !readOnly && hasCreditWriteRole && documentos.length > 1;

  const fetchDocumentos = async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get(`/api/v1/creditos/${creditoId}/documentos`);
      setDocumentos(res.data);
    } catch (error) {
      alert('Error cargando documentos: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (creditoId) {
      setDownloadingMerged(false);
      setDownloadingDocIds({});
      fetchDocumentos();
      fetchTransferencias();
    }
  }, [creditoId]);

  const fetchTransferencias = async () => {
    try {
      const res = await axiosClient.get(`/api/v1/creditos/${creditoId}/transferencias`);
      setTransferencias(res.data);
    } catch (error) {
      console.error('Error cargando transferencias', error);
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!file || readOnly) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    if (selectedTransferencia && canSelectTransfer) {
      formData.append('transferencia_id', selectedTransferencia);
    }
    formData.append('es_legajo_firmado', showSignedCheckbox ? isLegajoFirmado : false);

    try {
      await axiosClient.post(`/api/v1/creditos/${creditoId}/documentos`, formData);
      setFile(null);
      setSelectedTransferencia('');
      setIsLegajoFirmado(false);
      const inputEl = document.getElementById('legajoFileInput');
      if (inputEl) inputEl.value = '';
      await fetchDocumentos();
      onDocumentsChanged?.();
    } catch (error) {
      alert('Error subiendo el archivo:\n' + (error.response?.data?.detail || error.message));
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (docId) => {
    if (readOnly || allowUploadOnly) return;
    if (!window.confirm('¿Estás seguro de eliminar este documento?')) return;
    try {
      await axiosClient.delete(`/api/v1/creditos/${creditoId}/documentos/${docId}`);
      await fetchDocumentos();
      onDocumentsChanged?.();
    } catch (error) {
      alert('Error eliminando documento: ' + (error.response?.data?.detail || error.message));
    }
  };

  const extractBlobErrorMessage = async (error) => {
    let detail = error.response?.data?.detail;
    if (!detail && error.response?.data instanceof Blob) {
      try {
        const text = await error.response.data.text();
        const parsed = JSON.parse(text);
        detail = parsed?.detail;
      } catch {
        // ignore non-JSON blob error bodies
      }
    }
    return detail || error.message;
  };

  const handleDownload = async (docId, nombreArchivo) => {
    if (downloadingDocIds[docId]) return;
    setDownloadingDocIds((prev) => ({ ...prev, [docId]: true }));
    try {
      const response = await axiosClient.get(
        `/api/v1/creditos/${creditoId}/documentos/${docId}/download`,
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', nombreArchivo);
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (typeof window.URL.revokeObjectURL === 'function') {
        window.URL.revokeObjectURL(url);
      }
    } catch (error) {
      const msg = await extractBlobErrorMessage(error);
      alert('Error descargando el archivo: ' + msg);
    } finally {
      setDownloadingDocIds((prev) => ({ ...prev, [docId]: false }));
    }
  };

  const handleDownloadMerged = async () => {
    if (savingOrder || downloadingMerged) return;
    setDownloadingMerged(true);
    try {
      const response = await axiosClient.get(
        `/api/v1/creditos/${creditoId}/documentos/merged/download`,
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(
        new Blob([response.data], { type: 'application/pdf' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `legajo_credito_${creditoId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (typeof window.URL.revokeObjectURL === 'function') {
        window.URL.revokeObjectURL(url);
      }
    } catch (error) {
      const msg = await extractBlobErrorMessage(error);
      alert('Error al generar el PDF combinado: ' + msg);
    } finally {
      setDownloadingMerged(false);
    }
  };

  const persistOrder = async (newDocs, previousDocs) => {
    setDocumentos(newDocs);
    setSavingOrder(true);
    try {
      const payload = {
        documentos: newDocs.map((d, index) => ({ id: d.id, orden: index })),
      };
      const res = await axiosClient.post(
        `/api/v1/creditos/${creditoId}/documentos/reorder`,
        payload
      );
      if (Array.isArray(res?.data) && res.data.length > 0) {
        setDocumentos(res.data);
      }
    } catch (error) {
      setDocumentos(previousDocs);
      alert('Error al guardar el orden: ' + (error.response?.data?.detail || error.message));
    } finally {
      setSavingOrder(false);
    }
  };

  const moveDocument = (fromIndex, toIndex) => {
    if (!canReorder || savingOrder) return;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= documentos.length ||
      toIndex >= documentos.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const previousDocs = documentos;
    const newDocs = [...documentos];
    const [moved] = newDocs.splice(fromIndex, 1);
    newDocs.splice(toIndex, 0, moved);
    persistOrder(newDocs, previousDocs);
  };

  const handleDragStart = (e, docId) => {
    if (!canReorder || savingOrder) {
      e.preventDefault();
      return;
    }
    setDraggedDocId(docId);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(docId));
    }
  };

  const handleDragOver = (e, docId) => {
    if (!canReorder || savingOrder) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    if (dragOverDocId !== docId) {
      setDragOverDocId(docId);
    }
  };

  const handleDragLeave = (docId) => {
    if (dragOverDocId === docId) {
      setDragOverDocId(null);
    }
  };

  const handleDrop = (e, targetDocId) => {
    e.preventDefault();
    const rawId = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
    const parsedId = rawId !== '' ? Number(rawId) : null;
    const sourceId = draggedDocId ?? (Number.isNaN(parsedId) ? null : parsedId);
    setDraggedDocId(null);
    setDragOverDocId(null);
    if (!canReorder || savingOrder || sourceId == null || sourceId === targetDocId) return;

    const fromIndex = documentos.findIndex((d) => d.id === sourceId);
    const toIndex = documentos.findIndex((d) => d.id === targetDocId);
    if (fromIndex !== -1 && toIndex !== -1) {
      moveDocument(fromIndex, toIndex);
    }
  };

  const handleDragEnd = () => {
    setDraggedDocId(null);
    setDragOverDocId(null);
  };

  const handleGeneratePapeleria = async () => {
    setLoading(true);
    try {
      const response = await axiosClient.post(
        `/api/v1/papeleria/generar_por_credito/${creditoId}`,
        {},
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Papeleria_Credito_${creditoId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      console.error(error);
      const backendError = error.response?.data?.detail || error.message;
      alert('Error al generar la papelería:\n' + backendError);
    } finally {
      setLoading(false);
    }
  };

  const transferSelectTitle =
    creditoEstado === 'RECHAZADO'
      ? 'Carga de comprobantes de transferencia bloqueada para créditos RECHAZADO'
      : canSelectTransfer
        ? 'Vincular a Transferencia'
        : 'Disponible únicamente luego de aprobar definitivamente el crédito (APROBADO)';

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.7)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 9999,
        animation: 'fadeIn 0.3s',
      }}
    >
      <div
        className="modal-content glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '720px',
          maxWidth: '92%',
          maxHeight: '85vh',
          overflowY: 'auto',
          padding: '24px',
          borderRadius: '12px',
          background: 'var(--surface-color)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0 }}>
            Legajo - Crédito #{creditoId}{' '}
            <span className={`status-badge status-${String(creditoEstado || '').toLowerCase()}`} style={{ fontSize: '0.75em', marginLeft: '8px' }}>
              {creditoEstado}
            </span>
          </h3>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-color)', fontSize: '24px', cursor: 'pointer' }}
          >
            &times;
          </button>
        </div>

        {creditoEstado === 'RECHAZADO' && (
          <div
            role="alert"
            style={{
              marginBottom: '16px',
              padding: '12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.45)',
              color: '#fbbf24',
              fontSize: '13px',
              lineHeight: 1.45,
            }}
          >
            <strong>⚠️ Crédito en estado RECHAZADO:</strong> Las transferencias y documentos existentes del legajo se conservan como historial. No está permitido subir nuevos comprobantes de transferencia mientras el crédito permanezca rechazado.
          </div>
        )}

        {readOnly && (
          <div
            style={{
              marginBottom: '14px',
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(148, 163, 184, 0.12)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              fontSize: '13px',
            }}
          >
            Modo solo lectura: no es posible subir ni eliminar archivos en el estado actual.
          </div>
        )}

        {!readOnly && (
          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="file"
              id="legajoFileInput"
              accept=".pdf,image/png,image/jpeg,image/jpg"
              onChange={handleFileChange}
              style={{ flex: 1, minWidth: '200px', padding: '8px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px' }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {!isExternal && (
                <select
                  aria-label="Vincular a Transferencia"
                  value={canSelectTransfer ? selectedTransferencia : ''}
                  onChange={(e) => setSelectedTransferencia(e.target.value)}
                  disabled={!canSelectTransfer}
                  title={transferSelectTitle}
                  style={{
                    padding: '8px',
                    background: 'rgba(255,255,255,0.05)',
                    borderRadius: '4px',
                    border: '1px solid rgba(255,255,255,0.1)',
                    color: 'white',
                    opacity: !canSelectTransfer ? 0.5 : 1,
                    cursor: !canSelectTransfer ? 'not-allowed' : 'pointer',
                  }}
                >
                  <option value="">Vincular a Transf. (Opcional)</option>
                  {transferencias.map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.id} - {formatCurrency(t.monto)} - {t.banco || t.razon_social}
                    </option>
                  ))}
                </select>
              )}
              {showSignedCheckbox && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={isLegajoFirmado}
                    onChange={(e) => setIsLegajoFirmado(e.target.checked)}
                  />
                  Marcar como Legajo Firmado
                </label>
              )}
            </div>
            <button className="btn-primary" onClick={handleUpload} disabled={!file || uploading} style={{ width: 'auto' }}>
              {uploading ? 'Subiendo...' : 'Subir Archivo'}
            </button>
          </div>
        )}

        {showPapeleriaGenerator && (
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.05)', padding: '12px', borderRadius: '8px', gap: '12px' }}>
            <div>
              <h4 style={{ margin: '0 0 4px 0', fontSize: '14px' }}>Generador de Papelería</h4>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-color-muted)' }}>
                Autocompleta los documentos Word configurados para este crédito.
              </p>
            </div>
            <button className="btn-primary" onClick={handleGeneratePapeleria} disabled={loading} style={{ background: 'var(--success-color)', width: 'auto' }}>
              🖨️ Generar y Descargar Papelería
            </button>
          </div>
        )}

        {documentos.length > 0 && (
          <div style={{ marginBottom: '16px', textAlign: 'right' }}>
            <button
              className="btn-secondary"
              onClick={handleDownloadMerged}
              disabled={savingOrder || loading || downloadingMerged}
              aria-busy={downloadingMerged}
              style={{
                background: 'var(--primary-color)',
                opacity: savingOrder || loading || downloadingMerged ? 0.65 : 1,
                cursor:
                  savingOrder || loading || downloadingMerged ? 'not-allowed' : 'pointer',
              }}
            >
              {savingOrder
                ? '⏳ Guardando orden...'
                : downloadingMerged
                  ? '⏳ Descargando legajo...'
                  : '📄 Descargar Legajo Completo (PDF)'}
            </button>
          </div>
        )}

        {loading ? (
          <p className="text-center">Cargando documentos...</p>
        ) : documentos.length === 0 ? (
          <p className="text-center" style={{ padding: '20px', opacity: 0.7 }}>
            No hay documentos en el legajo de este crédito.
          </p>
        ) : (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  {canReorder && (
                    <th style={{ width: '90px', textAlign: 'center' }}>Orden</th>
                  )}
                  <th>Archivo</th>
                  <th>Fecha Subida</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {documentos.map((doc, index) => {
                  const isDragged = draggedDocId === doc.id;
                  const isDragOver = dragOverDocId === doc.id && draggedDocId !== doc.id;
                  return (
                  <tr
                    key={doc.id}
                    draggable={canReorder && !savingOrder}
                    onDragStart={canReorder ? (e) => handleDragStart(e, doc.id) : undefined}
                    onDragOver={canReorder ? (e) => handleDragOver(e, doc.id) : undefined}
                    onDragLeave={canReorder ? () => handleDragLeave(doc.id) : undefined}
                    onDrop={canReorder ? (e) => handleDrop(e, doc.id) : undefined}
                    onDragEnd={canReorder ? handleDragEnd : undefined}
                    style={{
                      opacity: isDragged ? 0.5 : 1,
                      background: isDragOver ? 'rgba(59, 130, 246, 0.1)' : undefined,
                      boxShadow: isDragOver ? 'inset 0 2px 0 var(--primary-color)' : undefined,
                      transition: 'background 0.15s ease, opacity 0.15s ease',
                    }}
                  >
                    {canReorder && (
                      <td style={{ textAlign: 'center', verticalAlign: 'middle' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            title="Arrastrar para reordenar"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              cursor: savingOrder ? 'not-allowed' : 'grab',
                              opacity: 0.7,
                            }}
                          >
                            <GripVertical size={14} aria-hidden="true" />
                          </span>
                          <span style={{ minWidth: '16px', fontWeight: 600 }}>{index + 1}</span>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '1px 5px', fontSize: '10px', lineHeight: 1.2 }}
                              onClick={() => moveDocument(index, index - 1)}
                              disabled={savingOrder || index === 0}
                              aria-label={`Subir ${doc.nombre_archivo}`}
                              title="Subir"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '1px 5px', fontSize: '10px', lineHeight: 1.2 }}
                              onClick={() => moveDocument(index, index + 1)}
                              disabled={savingOrder || index === documentos.length - 1}
                              aria-label={`Bajar ${doc.nombre_archivo}`}
                              title="Bajar"
                            >
                              ▼
                            </button>
                          </div>
                        </div>
                      </td>
                    )}
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span>{doc.nombre_archivo}</span>
                        {doc.es_legajo_firmado && (
                          <span className="badge status-firmado" style={{ fontSize: '11px', padding: '2px 6px', borderRadius: '4px' }}>
                            ✍️ Legajo Firmado
                          </span>
                        )}
                      </div>
                      {doc.transferencia_id && (
                        <div style={{ fontSize: '12px', color: 'var(--primary-color)', marginTop: '4px' }}>
                          🔗 Vinculado a Transf. #{doc.transferencia_id}
                        </div>
                      )}
                    </td>
                    <td>{new Date(doc.fecha_subida).toLocaleString('es-AR')}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          className="btn-secondary"
                          onClick={() => handleDownload(doc.id, doc.nombre_archivo)}
                          disabled={Boolean(downloadingDocIds[doc.id])}
                          style={{ padding: '4px 8px', fontSize: '14px' }}
                          title="Descargar"
                        >
                          {downloadingDocIds[doc.id] ? '⏳' : '⬇️'}
                        </button>
                        {!readOnly && !allowUploadOnly && (
                          <button
                            className="btn-secondary"
                            onClick={() => handleDelete(doc.id)}
                            style={{ padding: '4px 8px', fontSize: '14px', color: 'var(--danger-color)' }}
                            title="Eliminar"
                          >
                            🗑️
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default LegajoModal;
