import React, { useState, useEffect, useMemo } from 'react';
import axiosClient from '../api/axiosClient';
import { buildOrganigramaHierarchy } from '../utils/organigramaTree';
import './OrganigramaExternoView.css';

const ROLE_CARD_CLASSES = {
  'Gerente Externo': 'org-node-card--gerente',
  'Analista Externo': 'org-node-card--analista',
  Comercializador: 'org-node-card--comercializador',
};

const ROLE_BADGE_CLASSES = {
  'Gerente Externo': 'org-badge-role--gerente',
  'Analista Externo': 'org-badge-role--analista',
  Comercializador: 'org-badge-role--comercializador',
};

const OrganigramaNode = ({
  node,
  parentId = null,
  onEditUser,
  currentUserId,
  isGerenteExterno,
  readOnly = false,
}) => {
  const isInactive = !node.is_active;
  const hideEdit =
    readOnly || (isGerenteExterno && Number(node.id) === Number(currentUserId));
  const hasChildren = Array.isArray(node.hijos) && node.hijos.length > 0;
  const isShared = Boolean(node.es_compartido);
  const sharedAnalysts = Array.isArray(node.analistas_compartidos)
    ? node.analistas_compartidos
    : [];

  const roleCardClass = ROLE_CARD_CLASSES[node.rol] || '';
  const roleBadgeClass = ROLE_BADGE_CLASSES[node.rol] || 'org-badge-role--default';

  const cardClasses = [
    'org-node-card',
    roleCardClass,
    isInactive ? 'org-node-card--inactive' : '',
    isShared ? 'org-node-card--shared' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className="org-tree-branch"
      data-testid={`org-node-${node.id}`}
      data-shared={isShared ? 'true' : 'false'}
      data-parent-id={parentId ?? 'root'}
      data-role={node.rol}
    >
      <div className={cardClasses}>
        <div className="org-card-header">
          <div className="org-card-identity">
            <strong className="org-card-name">{node.nombre_completo}</strong>
            <span className="org-card-email">({node.email})</span>
          </div>

          {!hideEdit && (
            <button
              type="button"
              className="org-edit-btn"
              onClick={() => onEditUser?.(node)}
            >
              Editar
            </button>
          )}
        </div>

        <div className="org-badges-row">
          <span className={`org-badge ${roleBadgeClass}`}>{node.rol}</span>

          {node.modo_alcance && (
            <span
              className="org-badge org-badge-scope"
              title="Modo de alcance externo"
            >
              {node.modo_alcance}
            </span>
          )}

          <span
            className={`org-badge ${
              node.is_active
                ? 'org-badge-status--active'
                : 'org-badge-status--inactive'
            }`}
          >
            {node.is_active
              ? 'Activo'
              : hasChildren
                ? 'Inactivo (Revisar rama)'
                : 'Inactivo'}
          </span>

          {isShared && (
            <span
              className="org-badge org-badge-shared"
              title={
                sharedAnalysts.length > 0
                  ? `Compartido entre: ${sharedAnalysts
                      .map((a) => a.nombre_completo)
                      .join(', ')}`
                  : 'Comercializador compartido'
              }
            >
              Compartido
            </span>
          )}
        </div>

        {isShared && sharedAnalysts.length > 0 && (
          <div className="org-shared-detail">
            Compartido entre:{' '}
            {sharedAnalysts.map((a) => a.nombre_completo).join(', ')}
          </div>
        )}

        <div className="org-meta-section">
          <div className="org-meta-row">
            <span className="org-meta-label">Socios:</span>
            {node.socios && node.socios.length > 0 ? (
              node.socios.map((s) => (
                <span key={s.id} className="org-badge org-badge-socio">
                  {s.razon_social}
                </span>
              ))
            ) : (
              <span className="org-meta-empty">Sin socios</span>
            )}
          </div>

          {node.comercializador_nombre && (
            <div className="org-meta-row">
              <span className="org-meta-label">Comercializador:</span>
              <span className="org-badge org-badge-comercializador">
                {node.comercializador_nombre}
              </span>
            </div>
          )}

          {node.comercializadores_asignados &&
            node.comercializadores_asignados.length > 0 && (
              <div className="org-meta-row">
                <span className="org-meta-label">Comercializadores compartidos:</span>
                {node.comercializadores_asignados.map((c) => (
                  <span key={c.id} className="org-badge org-badge-comercializador">
                    {c.nombre_completo}
                  </span>
                ))}
              </div>
            )}
        </div>
      </div>

      {hasChildren && (
        <>
          <div className="org-connector-stem" aria-hidden="true" />
          <ul className="org-children-list">
            {node.hijos.map((child) => (
              <li
                key={child.renderKey || `${node.id}-${child.id}`}
                className="org-child-item"
              >
                <OrganigramaNode
                  node={child}
                  parentId={node.id}
                  onEditUser={onEditUser}
                  currentUserId={currentUserId}
                  isGerenteExterno={isGerenteExterno}
                  readOnly={readOnly}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

const OrganigramaExternoView = ({
  onEditUser,
  refreshTrigger = 0,
  currentUserId = null,
  isGerenteExterno = false,
  readOnly = false,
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

  const { roots: hierarchicalRoots, totalUniqueNodes } = useMemo(
    () => buildOrganigramaHierarchy(treeData),
    [treeData]
  );

  return (
    <div className="org-view-root">
      <div className="org-toolbar">
        <div className="form-group org-filter-group">
          <label htmlFor="organigrama-socio-filter" className="org-filter-label">
            Filtrar por Socio Originador
          </label>
          <select
            id="organigrama-socio-filter"
            className="form-control org-filter-select"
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

        <div className="org-toolbar-meta">
          <div className="org-total-counter">
            Total nodos visibles: <strong>{totalUniqueNodes}</strong>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="glass-panel org-state-box">Cargando organigrama...</div>
      ) : error ? (
        <div className="org-error-box">{error}</div>
      ) : hierarchicalRoots.length === 0 ? (
        <div className="glass-panel org-state-box">
          No hay usuarios externos configurados para el criterio seleccionado.
        </div>
      ) : (
        <div className="org-tree-canvas">
          <div className="org-tree-forest">
            {hierarchicalRoots.map((rootNode) => (
              <OrganigramaNode
                key={rootNode.renderKey || `root-${rootNode.id}`}
                node={rootNode}
                parentId={null}
                onEditUser={onEditUser}
                currentUserId={currentUserId}
                isGerenteExterno={isGerenteExterno}
                readOnly={readOnly}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default OrganigramaExternoView;
