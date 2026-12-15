import React, { useState, useEffect, useMemo } from 'react';
import axiosClient from '../api/axiosClient';

const ROLE_BADGE_STYLES = {
  'Gerente Externo': {
    background: 'rgba(139, 92, 246, 0.18)',
    border: '1px solid rgba(139, 92, 246, 0.45)',
    color: '#c4b5fd',
  },
  'Analista Externo': {
    background: 'rgba(59, 130, 246, 0.18)',
    border: '1px solid rgba(59, 130, 246, 0.45)',
    color: '#93c5fd',
  },
  Comercializador: {
    background: 'rgba(16, 185, 129, 0.18)',
    border: '1px solid rgba(16, 185, 129, 0.45)',
    color: '#6ee7b7',
  },
};

const OrganigramaNode = ({ node, depth = 0, onEditUser, currentUserId, isGerenteExterno }) => {
  const isInactive = !node.is_active;
  const hideEdit = isGerenteExterno && Number(node.id) === Number(currentUserId);
  const hasChildren = Array.isArray(node.hijos) && node.hijos.length > 0;
  const roleBadgeStyle = ROLE_BADGE_STYLES[node.rol] || {};

  return (
    <div
      data-testid={`org-node-${node.id}`}
      style={{
        marginLeft: depth > 0 ? '26px' : '0px',
        paddingLeft: depth > 0 ? '14px' : '0px',
        borderLeft: depth > 0 ? '2px dashed rgba(255, 255, 255, 0.16)' : 'none',
        marginTop: depth > 0 ? '10px' : '0px',
      }}
    >
      <div
        className="glass-panel"
        style={{
          padding: '14px 16px',
          borderRadius: '10px',
          border: isInactive
            ? '1px dashed rgba(239, 68, 68, 0.7)'
            : '1px solid rgba(255, 255, 255, 0.12)',
          background: isInactive ? 'rgba(239, 68, 68, 0.08)' : undefined,
          opacity: isInactive ? 0.92 : 1,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 320px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <strong style={{ fontSize: '1rem' }}>{node.nombre_completo}</strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.85em' }}>
              ({node.email})
            </span>
            <span className="badge" style={roleBadgeStyle}>
              {node.rol}
            </span>
            {node.modo_alcance && (
              <span className="badge badge-secondary" title="Modo de alcance externo">
                {node.modo_alcance}
              </span>
            )}
            <span className={`badge ${node.is_active ? 'badge-success' : 'badge-danger'}`}>
              {node.is_active ? 'Activo' : hasChildren ? 'Inactivo (Revisar rama)' : 'Inactivo'}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', fontSize: '0.85em' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Socios:</span>
            {node.socios && node.socios.length > 0 ? (
              node.socios.map((s) => (
                <span key={s.id} className="badge badge-info">
                  {s.razon_social}
                </span>
              ))
            ) : (
              <span style={{ color: 'var(--text-secondary)' }}>Sin socios</span>
            )}

            {node.comercializador_nombre && (
              <>
                <span style={{ color: 'var(--text-secondary)', marginLeft: '6px' }}>
                  Comercializador:
                </span>
                <span className="badge badge-secondary">{node.comercializador_nombre}</span>
              </>
            )}
          </div>

          {node.comercializadores_asignados && node.comercializadores_asignados.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', fontSize: '0.83em' }}>
              <span style={{ color: 'var(--text-secondary)' }}>
                Comercializadores compartidos:
              </span>
              {node.comercializadores_asignados.map((c) => (
                <span key={c.id} className="badge badge-secondary">
                  {c.nombre_completo}
                </span>
              ))}
            </div>
          )}
        </div>

        {!hideEdit && (
          <div>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => onEditUser?.(node)}
            >
              Editar
            </button>
          </div>
        )}
      </div>

      {hasChildren && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {node.hijos.map((child) => (
            <OrganigramaNode
              key={child.id}
              node={child}
              depth={depth + 1}
              onEditUser={onEditUser}
              currentUserId={currentUserId}
              isGerenteExterno={isGerenteExterno}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const OrganigramaExternoView = ({
  onEditUser,
  refreshTrigger = 0,
  currentUserId = null,
  isGerenteExterno = false,
  sociosCatalog = [],
}) => {
  const [selectedSocioId, setSelectedSocioId] = useState('');
  const [treeData, setTreeData] = useState({ roots: [], nodes: [], socios: [] });
  const [cachedSocios, setCachedSocios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const fetchOrganigrama = async () => {
      setLoading(true);
      try {
        const params = selectedSocioId ? { socio_id: Number(selectedSocioId) } : undefined;
        const res = await axiosClient.get('/api/usuarios/organigrama', { params });
        if (cancelled) return;
        const payload = res.data || { roots: [], nodes: [], socios: [] };
        setTreeData(payload);
        if (!selectedSocioId && Array.isArray(payload.socios) && payload.socios.length > 0) {
          setCachedSocios(payload.socios);
        }
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err?.response?.data?.detail || err.message || 'Error al cargar organigrama');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchOrganigrama();
    return () => {
      cancelled = true;
    };
  }, [selectedSocioId, refreshTrigger]);

  const socioOptions = useMemo(() => {
    const map = new Map();
    for (const s of [...(sociosCatalog || []), ...(cachedSocios || []), ...(treeData.socios || [])]) {
      if (s && s.id != null) {
        map.set(Number(s.id), s);
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      String(a.razon_social || '').localeCompare(String(b.razon_social || ''))
    );
  }, [sociosCatalog, cachedSocios, treeData.socios]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <div className="form-group" style={{ minWidth: '260px', marginBottom: 0 }}>
          <label htmlFor="organigrama-socio-filter">Filtrar por Socio Originador</label>
          <select
            id="organigrama-socio-filter"
            className="form-control"
            value={selectedSocioId}
            onChange={(e) => setSelectedSocioId(e.target.value)}
          >
            <option value="">Todos los Socios</option>
            {socioOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.razon_social}
              </option>
            ))}
          </select>
        </div>

        <div style={{ color: 'var(--text-secondary)', fontSize: '0.88em' }}>
          Total nodos visibles: <strong>{treeData.nodes?.length || 0}</strong>
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px' }}>Cargando organigrama...</div>
      ) : error ? (
        <div className="feedback-message error">{error}</div>
      ) : !treeData.roots || treeData.roots.length === 0 ? (
        <div
          className="glass-panel"
          style={{ textAlign: 'center', padding: '32px', color: 'var(--text-secondary)' }}
        >
          No hay usuarios externos configurados para el criterio seleccionado.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {treeData.roots.map((rootNode) => (
            <OrganigramaNode
              key={rootNode.id}
              node={rootNode}
              depth={0}
              onEditUser={onEditUser}
              currentUserId={currentUserId}
              isGerenteExterno={isGerenteExterno}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default OrganigramaExternoView;
