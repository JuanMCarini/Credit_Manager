import React, { useState, useEffect } from 'react';
import axiosClient from '../api/axiosClient';

const CreditEditEstadoModal = ({ creditoId, currentEstado, onClose, onSuccess }) => {
  const [estado, setEstado] = useState(currentEstado || 'APROBADO');
  const [motivo, setMotivo] = useState('');
  const [transferencias, setTransferencias] = useState([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const ESTADOS = ['APROBADO', 'FIRMADO', 'ACTIVO', 'CANCELADO', 'MOROSO', 'RECHAZADO', 'JUDICIAL', 'INCOBRABLE'];

  useEffect(() => {
    if (!creditoId) return;
    let active = true;
    axiosClient
      .get(`/api/v1/creditos/${creditoId}/transferencias`)
      .then((res) => {
        if (active) {
          setTransferencias(Array.isArray(res.data) ? res.data : []);
        }
      })
      .catch(() => {
        if (active) setTransferencias([]);
      });
    return () => {
      active = false;
    };
  }, [creditoId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);

    if (estado === 'RECHAZADO' && !motivo.trim()) {
      setFeedback({
        type: 'error',
        message: 'Debe ingresar un motivo obligatorio para rechazar el crédito.'
      });
      return;
    }

    setSaving(true);

    try {
      await axiosClient.patch(`/api/v1/creditos/${creditoId}/estado`, {
        estado,
        motivo: motivo.trim() || null
      });
      onSuccess();
      onClose();
    } catch (err) {
      const detail = err.response?.data?.detail;
      const errorMsg = Array.isArray(detail)
        ? detail.map((d) => d.msg || JSON.stringify(d)).join(', ')
        : detail || err.message || 'Error al cambiar estado';
      setFeedback({ type: 'error', message: errorMsg });
      setSaving(false);
    }
  };

  const isRechazado = estado === 'RECHAZADO';
  const isLegalOrCritical = ['JUDICIAL', 'INCOBRABLE'].includes(estado);

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
      backdropFilter: 'blur(5px)'
    }}>
      <div className="glass-panel" style={{
        width: '100%', maxWidth: '460px', position: 'relative', padding: '24px'
      }}>
        <button onClick={onClose} style={{
          position: 'absolute', top: '15px', right: '15px', background: 'none', border: 'none',
          color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '20px'
        }}>✕</button>
        
        <h2 style={{ marginBottom: '20px', fontFamily: 'var(--font-heading)' }}>Editar Estado (Crédito #{creditoId})</h2>
        
        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: '16px' }}>
            <label htmlFor="edit-estado-select" style={{ display: 'block', marginBottom: '6px', fontWeight: 500 }}>Nuevo Estado</label>
            <select
              id="edit-estado-select"
              value={estado}
              onChange={e => {
                setEstado(e.target.value);
                if (feedback?.type === 'error') setFeedback(null);
              }}
              required
              style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            >
              {ESTADOS.map(est => (
                <option key={est} value={est}>{est}</option>
              ))}
            </select>
          </div>

          {isRechazado && transferencias.length > 0 && (
            <div
              role="alert"
              style={{
                marginBottom: '16px',
                padding: '12px',
                borderRadius: '6px',
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                color: '#fbbf24',
                fontSize: '13px',
                lineHeight: 1.45
              }}
            >
              <strong>⚠️ Atención — Transferencias registradas ({transferencias.length}):</strong>{' '}
              Las transferencias existentes y los documentos del legajo se conservarán como historial, pero quedará bloqueada la carga de nuevos comprobantes de transferencia mientras el crédito esté en estado <strong>RECHAZADO</strong>.
            </div>
          )}

          <div className="form-group" style={{ marginBottom: '20px' }}>
            <label htmlFor="edit-estado-motivo" style={{ display: 'block', marginBottom: '6px', fontWeight: 500 }}>
              Motivo / Observación{' '}
              {isRechazado ? (
                <span style={{ color: 'var(--warning)', fontSize: '12px' }}>* (Obligatorio para RECHAZADO)</span>
              ) : isLegalOrCritical ? (
                <span style={{ color: 'var(--warning)', fontSize: '12px' }}>(Recomendado para estados legales/críticos)</span>
              ) : null}
            </label>
            <textarea
              id="edit-estado-motivo"
              value={motivo}
              onChange={e => {
                setMotivo(e.target.value);
                if (feedback?.type === 'error') setFeedback(null);
              }}
              placeholder={isRechazado ? 'Ingrese el motivo del rechazo...' : 'Ej: Derivado a estudio jurídico / Sin bienes ejecutables...'}
              rows={3}
              style={{
                width: '100%', padding: '8px 12px', borderRadius: '6px',
                border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)',
                color: 'var(--text-primary)', resize: 'vertical'
              }}
            />
          </div>

          {feedback?.message && (
            <div
              role="alert"
              style={{
                marginBottom: '16px',
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: 'var(--error)',
                fontSize: '13px',
                fontWeight: 500
              }}
            >
              {feedback.message}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginTop: '20px' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" onClick={onClose} className="btn-secondary" disabled={saving}>
                Cancelar
              </button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? "Guardando..." : "Actualizar"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreditEditEstadoModal;
