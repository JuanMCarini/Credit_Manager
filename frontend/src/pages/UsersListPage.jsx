import React, { useState, useEffect, useMemo } from 'react';
import axiosClient from '../api/axiosClient';
import UserFormModal from '../components/UserFormModal';
import UserPasswordModal from '../components/UserPasswordModal';
import UserAuditModal from '../components/UserAuditModal';
import OrganigramaExternoView from '../components/OrganigramaExternoView';
import ExportExcelButton from '../components/ExportExcelButton';
import ExcelListFilter from '../components/ExcelListFilter';
import ExcelTextFilter from '../components/ExcelTextFilter';
import ExcelNumberRangeFilter from '../components/ExcelNumberRangeFilter';
import { ClearFiltersButton, SortIcon } from '../components/TableFilterControls';
import { useTableFilters } from '../hooks/useTableFilters';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import {
  ROLES_USUARIOS_WRITE,
  hasWriteRole,
  isSocioUser,
} from '../utils/roles';

const formatUserExportRow = (u) => ({
  id: u.id,
  nombre_completo: u.nombre_completo,
  email: u.email,
  rol: u.rol?.nombre || '-',
  socios: (u.socios_asignados || []).map((s) => s.razon_social).join(', ') || '-',
  supervisor: u.supervisor?.nombre_completo || '-',
  alcance: u.modo_alcance || '-',
  comercializador: u.comercializador?.nombre || '-',
  estado: u.is_active ? 'Activo' : 'Inactivo',
});

const UsersListPage = () => {
  const { user: authUser } = useAuthStore();
  const { socios, comercializadores, fetchAuxiliares } = useAppStore();

  const authRole =
    typeof authUser?.rol === 'object' ? authUser?.rol?.nombre : authUser?.rol;
  const isGerenteInterno = authRole === 'Gerente';
  const isGerenteExterno = authRole === 'Gerente Externo';
  const isSocioReadOnly =
    isSocioUser(authUser) || !hasWriteRole(authUser, ROLES_USUARIOS_WRITE);

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingActions, setLoadingActions] = useState({});
  const [error, setError] = useState(null);

  const [activeTab, setActiveTab] = useState('listado');
  const [orgRefreshTrigger, setOrgRefreshTrigger] = useState(0);

  const [showFormModal, setShowFormModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);

  const columns = useMemo(
    () => [
      { key: 'id', type: 'number' },
      { key: 'nombre_completo', type: 'text' },
      { key: 'email', type: 'text' },
      { key: 'rol', type: 'list', accessor: (row) => row.rol?.nombre ?? null },
      {
        key: 'socios',
        type: 'text',
        accessor: (row) =>
          (row.socios_asignados || []).map((s) => s.razon_social).join(', ') || '-',
      },
      {
        key: 'supervisor',
        type: 'text',
        accessor: (row) => row.supervisor?.nombre_completo || '-',
      },
      { key: 'alcance', type: 'list', accessor: (row) => row.modo_alcance || '-' },
      {
        key: 'comercializador',
        type: 'text',
        accessor: (row) => row.comercializador?.nombre || '-',
      },
      {
        key: 'estado',
        type: 'list',
        accessor: (row) => (row.is_active ? 'Activo' : 'Inactivo'),
      },
    ],
    []
  );

  const {
    filters,
    setFilter,
    clearAllFilters,
    activeFilterCount,
    availableOptions,
    hasEmptyOptions,
    sortedData,
    sortConfig,
    toggleSort,
  } = useTableFilters(users, columns, { sortCycle: 'tri-state' });

  const exportData = useMemo(() => users.map(formatUserExportRow), [users]);

  const exportFilteredData = useMemo(
    () => sortedData.map(formatUserExportRow),
    [sortedData]
  );

  const modalUsers = useMemo(() => {
    if (!isGerenteExterno || !authUser?.id) {
      return users;
    }
    const alreadyPresent = users.some((u) => Number(u.id) === Number(authUser.id));
    if (alreadyPresent) return users;
    return [
      {
        ...authUser,
        nombre_completo: authUser.nombre_completo || authUser.nombre || authUser.email,
        rol: typeof authUser.rol === 'object' ? authUser.rol : { nombre: authRole },
        es_externo: true,
      },
      ...users,
    ];
  }, [users, isGerenteExterno, authUser, authRole]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [usersRes, rolesRes] = await Promise.all([
        axiosClient.get('/api/usuarios'),
        axiosClient.get('/api/usuarios/roles'),
      ]);
      setUsers(usersRes.data);
      setRoles(rolesRes.data);
      setError(null);
    } catch (err) {
      setError(err.response?.data?.detail || err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    if (
      typeof fetchAuxiliares === 'function' &&
      ((socios || []).length === 0 || (comercializadores || []).length === 0)
    ) {
      Promise.resolve(fetchAuxiliares()).catch(() => {});
    }
  }, []);

  const handleAddClick = () => {
    setSelectedUser(null);
    setShowFormModal(true);
  };

  const handleEditClick = (user) => {
    setSelectedUser(user);
    setShowFormModal(true);
  };

  const handleEditFromOrganigrama = (orgNode) => {
    const matched = users.find((u) => Number(u.id) === Number(orgNode.id));
    if (matched) {
      setSelectedUser(matched);
      setShowFormModal(true);
      return;
    }
    const resolvedRole = roles.find((r) => r.nombre === orgNode.rol);
    setSelectedUser({
      id: orgNode.id,
      nombre_completo: orgNode.nombre_completo,
      email: orgNode.email,
      is_active: orgNode.is_active,
      rol: resolvedRole || { id: '', nombre: orgNode.rol },
      supervisor_id: orgNode.supervisor_id,
      modo_alcance: orgNode.modo_alcance,
      comercializador_id: orgNode.comercializador_id,
      socios_asignados: orgNode.socios || [],
      comercializadores_asignados: orgNode.comercializadores_asignados || [],
      es_externo: true,
    });
    setShowFormModal(true);
  };

  const handleChangePasswordClick = (user) => {
    setSelectedUser(user);
    setShowPasswordModal(true);
  };

  const handleAuditClick = (user) => {
    setSelectedUser(user);
    setShowAuditModal(true);
  };

  const handleDeleteClick = async (user) => {
    if (
      window.confirm(
        `¿Estás seguro de que deseas eliminar al usuario ${user.nombre_completo}?`
      )
    ) {
      setLoadingActions((prev) => ({ ...prev, [`delete-${user.id}`]: true }));
      try {
        await axiosClient.delete(`/api/usuarios/${user.id}`);
        await fetchData();
        setOrgRefreshTrigger((prev) => prev + 1);
      } catch (err) {
        alert(err.response?.data?.detail || 'Error al eliminar el usuario');
      } finally {
        setLoadingActions((prev) => ({ ...prev, [`delete-${user.id}`]: false }));
      }
    }
  };

  const handleModalSuccess = () => {
    setShowFormModal(false);
    setShowPasswordModal(false);
    fetchData();
    setOrgRefreshTrigger((prev) => prev + 1);
  };

  return (
    <div className="page-container fade-in">
      <div
        className="page-header glass-panel"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '16px 20px',
          marginBottom: '16px',
        }}
      >
        <h1 className="page-title" style={{ margin: 0, display: 'flex', alignItems: 'center', fontSize: '22px' }}>
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            style={{ marginRight: '10px' }}
          >
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          {isGerenteExterno ? 'Mi Equipo y Organigrama' : 'Gestión de Usuarios y Organigrama'}
        </h1>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          {activeTab === 'listado' && (
            <>
              <ClearFiltersButton
                activeCount={activeFilterCount}
                onClear={clearAllFilters}
              />
              <ExportExcelButton
                data={exportData}
                filteredData={exportFilteredData}
                filename="usuarios_export"
              />
            </>
          )}
          {!isSocioReadOnly && (
            <button
              className="btn btn-primary"
              style={{ width: 'auto', padding: '10px 16px', fontSize: '14px' }}
              onClick={handleAddClick}
            >
              Nuevo Usuario
            </button>
          )}
        </div>
      </div>

      <div
        className="glass-panel mt-4"
        style={{
          padding: '8px 12px',
          display: 'flex',
          gap: '8px',
          flexWrap: 'wrap',
          alignItems: 'center',
          marginBottom: '16px',
        }}
        role="tablist"
        aria-label="Vistas de usuarios"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'listado'}
          className={`btn btn-sm ${activeTab === 'listado' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ width: 'auto', padding: '8px 14px', fontSize: '14px' }}
          onClick={() => setActiveTab('listado')}
        >
          Listado de Usuarios
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'organigrama'}
          className={`btn btn-sm ${activeTab === 'organigrama' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ width: 'auto', padding: '8px 14px', fontSize: '14px' }}
          onClick={() => setActiveTab('organigrama')}
        >
          Organigrama Externo
        </button>
      </div>

      <div className="content-card glass-panel mt-4" style={{ padding: '16px 20px' }}>
        {activeTab === 'organigrama' ? (
          <OrganigramaExternoView
            onEditUser={handleEditFromOrganigrama}
            refreshTrigger={orgRefreshTrigger}
            currentUserId={authUser?.id}
            isGerenteExterno={isGerenteExterno}
            readOnly={isSocioReadOnly}
            sociosCatalog={
              isGerenteExterno && (authUser?.socios_asignados || []).length > 0
                ? authUser.socios_asignados
                : socios || []
            }
          />
        ) : loading ? (
          <div style={{ textAlign: 'center', padding: '40px' }}>Cargando usuarios...</div>
        ) : error ? (
          <div className="feedback-message error">{error}</div>
        ) : (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th
                    onClick={() => toggleSort('id')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    ID <SortIcon columnKey="id" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelNumberRangeFilter
                        selectedRange={filters.id || {}}
                        onChange={(range) => setFilter('id', range)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('nombre_completo')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Nombre Completo{' '}
                    <SortIcon columnKey="nombre_completo" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.nombre_completo || ''}
                        onChange={(val) => setFilter('nombre_completo', val)}
                        placeholder="Filtrar nombre..."
                        title="Filtrar nombre..."
                        hasEmpty={Boolean(hasEmptyOptions.nombre_completo)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('email')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Email <SortIcon columnKey="email" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.email || ''}
                        onChange={(val) => setFilter('email', val)}
                        placeholder="Filtrar email..."
                        title="Filtrar email..."
                        hasEmpty={Boolean(hasEmptyOptions.email)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('rol')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Rol <SortIcon columnKey="rol" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.rol || []}
                        selectedOptions={filters.rol || []}
                        onChange={(val) => setFilter('rol', val)}
                        title="Filtrar rol..."
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('socios')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Socios <SortIcon columnKey="socios" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.socios || ''}
                        onChange={(val) => setFilter('socios', val)}
                        placeholder="Filtrar socios..."
                        title="Filtrar socios..."
                        hasEmpty={Boolean(hasEmptyOptions.socios)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('supervisor')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Supervisor{' '}
                    <SortIcon columnKey="supervisor" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.supervisor || ''}
                        onChange={(val) => setFilter('supervisor', val)}
                        placeholder="Filtrar supervisor..."
                        title="Filtrar supervisor..."
                        hasEmpty={Boolean(hasEmptyOptions.supervisor)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('alcance')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Alcance <SortIcon columnKey="alcance" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.alcance || []}
                        selectedOptions={filters.alcance || []}
                        onChange={(val) => setFilter('alcance', val)}
                        title="Filtrar alcance..."
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('comercializador')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Comercializador{' '}
                    <SortIcon columnKey="comercializador" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelTextFilter
                        value={filters.comercializador || ''}
                        onChange={(val) => setFilter('comercializador', val)}
                        placeholder="Filtrar comercializador..."
                        title="Filtrar comercializador..."
                        hasEmpty={Boolean(hasEmptyOptions.comercializador)}
                      />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('estado')}
                    style={{ cursor: 'pointer', verticalAlign: 'top' }}
                  >
                    Estado <SortIcon columnKey="estado" sortConfig={sortConfig} />
                    <div onClick={(e) => e.stopPropagation()}>
                      <ExcelListFilter
                        availableOptions={availableOptions.estado || []}
                        selectedOptions={filters.estado || []}
                        onChange={(val) => setFilter('estado', val)}
                        title="Filtrar estado..."
                      />
                    </div>
                  </th>
                  <th style={{ textAlign: 'right', verticalAlign: 'top' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {sortedData.map((user) => {
                  const rowRoleName = user.rol?.nombre || '-';
                  const hideRowActions =
                    isGerenteInterno && rowRoleName === 'Administrador';
                  const sociosLabels = (user.socios_asignados || []).map(
                    (s) => s.razon_social
                  );
                  return (
                    <tr key={user.id}>
                      <td>{user.id}</td>
                      <td>{user.nombre_completo}</td>
                      <td>{user.email}</td>
                      <td>
                        <span className="badge badge-info">{rowRoleName}</span>
                      </td>
                      <td>
                        {sociosLabels.length > 0 ? sociosLabels.join(', ') : '-'}
                      </td>
                      <td>{user.supervisor?.nombre_completo || '-'}</td>
                      <td>
                        {user.modo_alcance ? (
                          <span className="badge badge-secondary">
                            {user.modo_alcance}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td>{user.comercializador?.nombre || '-'}</td>
                      <td>
                        <span
                          className={`badge ${
                            user.is_active ? 'badge-success' : 'badge-secondary'
                          }`}
                        >
                          {user.is_active ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          display: 'flex',
                          gap: '5px',
                          justifyContent: 'flex-end',
                          alignItems: 'center',
                        }}
                      >
                        {isSocioReadOnly ? (
                          <button
                            className="btn btn-sm btn-secondary"
                            style={{ fontSize: '14px' }}
                            title="Ver Auditoría"
                            onClick={() => handleAuditClick(user)}
                          >
                            📄
                          </button>
                        ) : hideRowActions ? (
                          <span style={{ color: 'var(--text-secondary)' }}>
                            Solo Admin
                          </span>
                        ) : (
                          <>
                            <button
                              className="btn btn-sm btn-secondary"
                              style={{ fontSize: '14px' }}
                              title="Editar Usuario"
                              onClick={() => handleEditClick(user)}
                            >
                              ✏️
                            </button>
                            <button
                              className="btn btn-sm btn-secondary"
                              style={{ fontSize: '14px' }}
                              title="Cambiar Contraseña"
                              onClick={() => handleChangePasswordClick(user)}
                            >
                              🔑
                            </button>
                            <button
                              className="btn btn-sm btn-secondary"
                              style={{ fontSize: '14px' }}
                              title="Ver Auditoría"
                              onClick={() => handleAuditClick(user)}
                            >
                              📄
                            </button>
                            <button
                              className="btn btn-sm btn-secondary"
                              style={{ fontSize: '14px', color: 'var(--error)' }}
                              title="Borrar Usuario"
                              onClick={() => handleDeleteClick(user)}
                              disabled={loadingActions[`delete-${user.id}`]}
                            >
                              {loadingActions[`delete-${user.id}`] ? '⏳' : '🗑️'}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {sortedData.length === 0 && (
                  <tr>
                    <td colSpan="10" style={{ textAlign: 'center', padding: '20px' }}>
                      {users.length === 0
                        ? 'No hay usuarios registrados.'
                        : 'No hay usuarios que coincidan con los filtros actuales.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!isSocioReadOnly && showFormModal && (
        <UserFormModal
          user={selectedUser}
          roles={roles}
          users={modalUsers}
          socios={socios}
          comercializadores={comercializadores}
          currentUser={authUser}
          onClose={() => setShowFormModal(false)}
          onSuccess={handleModalSuccess}
        />
      )}

      {!isSocioReadOnly && showPasswordModal && selectedUser && (
        <UserPasswordModal
          user={selectedUser}
          onClose={() => setShowPasswordModal(false)}
          onSuccess={handleModalSuccess}
        />
      )}

      {showAuditModal && selectedUser && (
        <UserAuditModal
          user={selectedUser}
          onClose={() => setShowAuditModal(false)}
        />
      )}
    </div>
  );
};

export default UsersListPage;
