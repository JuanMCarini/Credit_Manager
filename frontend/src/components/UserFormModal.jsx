import React, { useState, useEffect, useMemo } from 'react';
import axiosClient from '../api/axiosClient';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';

export const EXTERNAL_ROLES = ['Gerente Externo', 'Analista Externo', 'Comercializador'];

export const getRoleName = (roleOrObj) =>
  typeof roleOrObj === 'object' ? roleOrObj?.nombre || '' : roleOrObj || '';

export const validatePasswordStrength = (password) => {
  if (!password || password.length < 10) {
    return 'La contraseña debe tener al menos 10 caracteres.';
  }
  if (password.length > 128) {
    return 'La contraseña no puede superar los 128 caracteres.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'La contraseña debe contener al menos una letra mayúscula.';
  }
  if (!/[a-z]/.test(password)) {
    return 'La contraseña debe contener al menos una letra minúscula.';
  }
  if (!/([0-9]|[^A-Za-z0-9])/.test(password)) {
    return 'La contraseña debe contener al menos un número o carácter especial.';
  }
  return null;
};

const formatApiError = (err) => {
  const detail = err?.response?.data?.detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => d?.msg || JSON.stringify(d)).join(' | ');
  }
  if (typeof detail === 'string' && detail.trim()) {
    return detail;
  }
  return err?.message || 'Error al guardar usuario';
};

const buildInitialFormState = ({ user, roles, actor, isActorGerenteExterno }) => {
  const isEditing = Boolean(user);
  const initialRolId = user?.rol?.id
    ? String(user.rol.id)
    : roles && roles.length > 0
      ? String(roles[0].id)
      : '';

  const initialRoleName = getRoleName(
    roles?.find((r) => String(r.id) === initialRolId) || user?.rol
  );

  const defaultModoAlcance =
    initialRoleName === 'Comercializador'
      ? 'PROPIO'
      : user?.modo_alcance || 'SUBGRUPO';

  return {
    nombre_completo: user?.nombre_completo || '',
    email: user?.email || '',
    rol_id: initialRolId,
    is_active: user?.is_active ?? true,
    password: '',
    socio_ids: (user?.socios_asignados || []).map((s) => Number(s.id)),
    supervisor_id:
      user?.supervisor_id != null
        ? String(user.supervisor_id)
        : isActorGerenteExterno && !isEditing && actor?.id
          ? String(actor.id)
          : '',
    modo_alcance: defaultModoAlcance,
    comercializadores_asignados_ids: (user?.comercializadores_asignados || []).map((c) =>
      Number(c.id)
    ),
    crear_comercializador_auto: isEditing ? false : true,
    comercializador_id:
      user?.comercializador_id != null ? String(user.comercializador_id) : '',
  };
};

const UserFormModal = ({
  user,
  onClose,
  onSuccess,
  roles = [],
  users = [],
  socios: sociosProp = null,
  comercializadores: comercializadoresProp = null,
  currentUser: currentUserProp = null,
}) => {
  const isEditing = Boolean(user);
  const {
    socios: storeSocios,
    comercializadores: storeComercializadores,
    fetchAuxiliares,
  } = useAppStore();
  const { user: authUser } = useAuthStore();

  const actor = currentUserProp ?? authUser;
  const actorRole = getRoleName(actor?.rol);
  const isActorGerenteExterno = actorRole === 'Gerente Externo';
  const actorCanAssignTodoSocio =
    !isActorGerenteExterno || actor?.modo_alcance === 'TODO_SOCIO';

  const effectiveSocios = useMemo(
    () => (Array.isArray(sociosProp) ? sociosProp : storeSocios || []),
    [sociosProp, storeSocios]
  );

  const availableSocios = useMemo(() => {
    if (!isActorGerenteExterno) {
      return effectiveSocios;
    }
    const assigned = actor?.socios_asignados || [];
    if (assigned.length === 0) {
      return effectiveSocios;
    }
    const assignedIds = new Set(assigned.map((s) => Number(s.id)));
    const filtered = effectiveSocios.filter((s) => assignedIds.has(Number(s.id)));
    return filtered.length > 0 ? filtered : assigned;
  }, [isActorGerenteExterno, actor, effectiveSocios]);

  const effectiveComercializadores = useMemo(
    () =>
      Array.isArray(comercializadoresProp)
        ? comercializadoresProp
        : storeComercializadores || [],
    [comercializadoresProp, storeComercializadores]
  );

  const [formData, setFormData] = useState(() =>
    buildInitialFormState({ user, roles, actor, isActorGerenteExterno })
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setFormData(buildInitialFormState({ user, roles, actor, isActorGerenteExterno }));
    setFeedback(null);
    setSaving(false);
  }, [user, roles, actor, isActorGerenteExterno]);

  const selectedRole = useMemo(
    () => roles.find((r) => String(r.id) === String(formData.rol_id)),
    [roles, formData.rol_id]
  );
  const selectedRoleName = getRoleName(selectedRole || (isEditing ? user?.rol : null));
  const isExternalRole = EXTERNAL_ROLES.includes(selectedRoleName);
  const isComercializadorRole = selectedRoleName === 'Comercializador';
  const isAnalystOrManagerRole =
    selectedRoleName === 'Analista Externo' || selectedRoleName === 'Gerente Externo';

  const externalUserOptions = useMemo(() => {
    const map = new Map();
    const list = [...(users || [])];
    if (isActorGerenteExterno && actor?.id) {
      list.unshift({
        ...actor,
        nombre_completo: actor.nombre_completo || actor.nombre || actor.email,
        rol: typeof actor.rol === 'object' ? actor.rol : { nombre: actorRole },
      });
    }
    for (const u of list) {
      if (!u || !u.id || u.id === user?.id) continue;
      const roleName = getRoleName(u.rol);
      if (u.es_externo || EXTERNAL_ROLES.includes(roleName)) {
        map.set(Number(u.id), { ...u, _roleName: roleName });
      }
    }
    return Array.from(map.values());
  }, [users, user, isActorGerenteExterno, actor, actorRole]);

  const supervisorOptions = useMemo(() => {
    const selectedSet = new Set((formData.socio_ids || []).map(Number));
    return externalUserOptions
      .map((u) => {
        const uSocioIds = (u.socios_asignados || []).map((s) => Number(s.id));
        const sharesSocio =
          selectedSet.size > 0 && uSocioIds.some((id) => selectedSet.has(id));
        return { ...u, sharesSocio };
      })
      .sort((a, b) => Number(b.sharesSocio) - Number(a.sharesSocio));
  }, [externalUserOptions, formData.socio_ids]);

  const sharedComercializadorCandidates = useMemo(
    () =>
      externalUserOptions.filter(
        (u) => !(isActorGerenteExterno && Number(u.id) === Number(actor?.id))
      ),
    [externalUserOptions, isActorGerenteExterno, actor]
  );

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    if (name === 'rol_id') {
      const nextRole = roles.find((r) => String(r.id) === String(value));
      const nextRoleName = getRoleName(nextRole);
      setFormData((prev) => {
        let nextModo = prev.modo_alcance;
        let nextComercs = prev.comercializadores_asignados_ids;
        let nextSup = prev.supervisor_id;
        if (nextRoleName === 'Comercializador') {
          nextModo = 'PROPIO';
          nextComercs = [];
        } else if (EXTERNAL_ROLES.includes(nextRoleName)) {
          if (!nextModo || nextModo === 'PROPIO') {
            nextModo = 'SUBGRUPO';
          }
          if (isActorGerenteExterno && !isEditing && !nextSup && actor?.id) {
            nextSup = String(actor.id);
          }
        }
        if (nextRoleName === 'Comercializador' && isActorGerenteExterno && !isEditing && !nextSup && actor?.id) {
          nextSup = String(actor.id);
        }
        return {
          ...prev,
          rol_id: value,
          modo_alcance: nextModo,
          comercializadores_asignados_ids: nextComercs,
          supervisor_id: nextSup,
        };
      });
      return;
    }

    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
  };

  const handleToggleSocio = (socioId) => {
    const numId = Number(socioId);
    setFormData((prev) => {
      const exists = prev.socio_ids.includes(numId);
      return {
        ...prev,
        socio_ids: exists
          ? prev.socio_ids.filter((id) => id !== numId)
          : [...prev.socio_ids, numId],
      };
    });
  };

  const handleToggleComercializadorAsignado = (usuarioId) => {
    const numId = Number(usuarioId);
    setFormData((prev) => {
      const exists = prev.comercializadores_asignados_ids.includes(numId);
      return {
        ...prev,
        comercializadores_asignados_ids: exists
          ? prev.comercializadores_asignados_ids.filter((id) => id !== numId)
          : [...prev.comercializadores_asignados_ids, numId],
      };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);

    if (!isEditing) {
      const passwordError = validatePasswordStrength(formData.password);
      if (passwordError) {
        setFeedback({ type: 'error', message: passwordError });
        return;
      }
    }

    if (isExternalRole && formData.socio_ids.length === 0) {
      setFeedback({
        type: 'error',
        message: 'Debe seleccionar al menos un Socio Originador para el usuario externo.',
      });
      return;
    }

    const payload = {
      nombre_completo: formData.nombre_completo.trim(),
      email: formData.email.trim(),
      rol_id: parseInt(formData.rol_id, 10),
      is_active: Boolean(formData.is_active),
    };

    if (!isEditing) {
      payload.password = formData.password;
    }

    if (isExternalRole) {
      const effectiveModo = isComercializadorRole
        ? 'PROPIO'
        : formData.modo_alcance || 'SUBGRUPO';

      payload.socio_ids = formData.socio_ids.map(Number);
      payload.supervisor_id = formData.supervisor_id
        ? parseInt(formData.supervisor_id, 10)
        : null;
      payload.modo_alcance = effectiveModo;
      payload.comercializadores_asignados_ids =
        isAnalystOrManagerRole && effectiveModo === 'SUBGRUPO'
          ? formData.comercializadores_asignados_ids.map(Number)
          : [];

      if (isEditing) {
        payload.comercializador_id = formData.comercializador_id
          ? parseInt(formData.comercializador_id, 10)
          : null;
      } else {
        payload.crear_comercializador_auto = Boolean(formData.crear_comercializador_auto);
        payload.comercializador_id =
          !formData.crear_comercializador_auto && formData.comercializador_id
            ? parseInt(formData.comercializador_id, 10)
            : null;
      }
    }

    setSaving(true);
    try {
      if (isEditing) {
        await axiosClient.put(`/api/usuarios/${user.id}`, payload);
      } else {
        await axiosClient.post('/api/usuarios', payload);
      }
      if (isExternalRole && typeof fetchAuxiliares === 'function') {
        await Promise.resolve(fetchAuxiliares()).catch(() => {});
      }
      onSuccess();
    } catch (err) {
      setFeedback({ type: 'error', message: formatApiError(err) });
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.5)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        backdropFilter: 'blur(5px)',
      }}
    >
      <div
        className="glass-panel"
        style={{
          width: '100%',
          maxWidth: isExternalRole ? '640px' : '500px',
          maxHeight: '90vh',
          overflowY: 'auto',
          position: 'relative',
          padding: '24px',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar modal"
          style={{
            position: 'absolute',
            top: '15px',
            right: '15px',
            background: 'none',
            border: 'none',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            fontSize: '20px',
          }}
        >
          ✕
        </button>

        <h2 style={{ marginBottom: '20px', fontFamily: 'var(--font-heading)' }}>
          {isEditing ? 'Editar Usuario' : 'Nuevo Usuario'}
        </h2>

        {feedback && (
          <div
            role="alert"
            className={`feedback-message ${feedback.type === 'error' ? 'error' : 'success'}`}
            style={{ marginBottom: '15px' }}
          >
            {feedback.message}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <div className="form-group">
            <label htmlFor="user-nombre-completo">Nombre Completo</label>
            <input
              id="user-nombre-completo"
              type="text"
              className="form-control"
              name="nombre_completo"
              value={formData.nombre_completo}
              onChange={handleChange}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="user-email">Email</label>
            <input
              id="user-email"
              type="email"
              className="form-control"
              name="email"
              value={formData.email}
              onChange={handleChange}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="user-rol-id">Rol</label>
            <select
              id="user-rol-id"
              className="form-control"
              name="rol_id"
              value={formData.rol_id}
              onChange={handleChange}
              required
            >
              <option value="">Seleccione un rol...</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre}
                </option>
              ))}
            </select>
          </div>

          {!isEditing && (
            <div className="form-group">
              <label htmlFor="user-password">Contraseña</label>
              <input
                id="user-password"
                type="password"
                className="form-control"
                name="password"
                value={formData.password}
                onChange={handleChange}
                required
                minLength={10}
              />
              <small style={{ color: 'var(--text-secondary)', fontSize: '0.8em' }}>
                Mínimo 10 caracteres, 1 mayúscula, 1 minúscula y 1 número o símbolo.
              </small>
            </div>
          )}

          {isEditing && (
            <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <input
                type="checkbox"
                id="is_active"
                name="is_active"
                checked={formData.is_active}
                onChange={handleChange}
              />
              <label htmlFor="is_active" style={{ marginBottom: 0 }}>
                Usuario Activo
              </label>
            </div>
          )}

          {isExternalRole && (
            <div
              data-testid="external-hierarchy-section"
              style={{
                border: '1px solid var(--glass-border, rgba(255,255,255,0.14))',
                borderRadius: '10px',
                padding: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                background: 'rgba(255,255,255,0.03)',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                Configuración de Acceso Externo y Jerarquía
              </div>

              <div className="form-group">
                <label>Socios Originadores asignados *</label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
                    gap: '8px',
                    maxHeight: '140px',
                    overflowY: 'auto',
                    padding: '8px',
                    borderRadius: '8px',
                    border: '1px solid var(--glass-border, rgba(255,255,255,0.12))',
                  }}
                >
                  {availableSocios.length === 0 ? (
                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.85em' }}>
                      No hay socios originadores disponibles.
                    </span>
                  ) : (
                    availableSocios.map((s) => (
                      <label
                        key={s.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          marginBottom: 0,
                          cursor: 'pointer',
                          fontSize: '0.9em',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={formData.socio_ids.includes(Number(s.id))}
                          onChange={() => handleToggleSocio(s.id)}
                        />
                        <span>{s.razon_social}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="user-supervisor-id">Supervisor directo</label>
                <select
                  id="user-supervisor-id"
                  className="form-control"
                  name="supervisor_id"
                  value={formData.supervisor_id}
                  onChange={handleChange}
                >
                  {!isActorGerenteExterno && (
                    <option value="">Sin supervisor directo (Raíz)</option>
                  )}
                  {supervisorOptions.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.nombre_completo} ({sup._roleName})
                      {sup.sharesSocio ? ' ★ Mismo socio' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="user-modo-alcance">Modo de Alcance</label>
                <select
                  id="user-modo-alcance"
                  className="form-control"
                  name="modo_alcance"
                  value={isComercializadorRole ? 'PROPIO' : formData.modo_alcance}
                  onChange={handleChange}
                  disabled={isComercializadorRole}
                >
                  {isComercializadorRole ? (
                    <option value="PROPIO">PROPIO - Solo sus créditos colocados</option>
                  ) : (
                    <>
                      <option value="SUBGRUPO">
                        SUBGRUPO - Subgrupo asignado (subárbol + comercializadores compartidos)
                      </option>
                      {actorCanAssignTodoSocio && (
                        <option value="TODO_SOCIO">
                          TODO_SOCIO - Todo el Socio asignado (incluye créditos históricos solo lectura)
                        </option>
                      )}
                    </>
                  )}
                </select>
              </div>

              {isAnalystOrManagerRole && formData.modo_alcance === 'SUBGRUPO' && (
                <div className="form-group">
                  <label>Comercializadores compartidos asignados (N:M)</label>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
                      gap: '8px',
                      maxHeight: '130px',
                      overflowY: 'auto',
                      padding: '8px',
                      borderRadius: '8px',
                      border: '1px solid var(--glass-border, rgba(255,255,255,0.12))',
                    }}
                  >
                    {sharedComercializadorCandidates.length === 0 ? (
                      <span style={{ color: 'var(--text-secondary)', fontSize: '0.85em' }}>
                        No hay otros usuarios externos disponibles para compartir.
                      </span>
                    ) : (
                      sharedComercializadorCandidates.map((cand) => (
                        <label
                          key={cand.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: 0,
                            cursor: 'pointer',
                            fontSize: '0.88em',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={formData.comercializadores_asignados_ids.includes(
                              Number(cand.id)
                            )}
                            onChange={() => handleToggleComercializadorAsignado(cand.id)}
                          />
                          <span>
                            {cand.nombre_completo} ({cand._roleName})
                          </span>
                        </label>
                      ))
                    )}
                  </div>
                </div>
              )}

              <div className="form-group">
                {!isEditing && (
                  <label
                    htmlFor="crear_comercializador_auto"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: formData.crear_comercializador_auto ? 0 : '10px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      id="crear_comercializador_auto"
                      name="crear_comercializador_auto"
                      checked={formData.crear_comercializador_auto}
                      onChange={handleChange}
                    />
                    <span>Crear/vincular automáticamente en tabla Comercializadores</span>
                  </label>
                )}

                {(isEditing || !formData.crear_comercializador_auto) && (
                  <>
                    <label htmlFor="user-comercializador-id">Comercializador vinculado</label>
                    <select
                      id="user-comercializador-id"
                      className="form-control"
                      name="comercializador_id"
                      value={formData.comercializador_id}
                      onChange={handleChange}
                    >
                      <option value="">Sin comercializador vinculado</option>
                      {effectiveComercializadores.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nombre}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Guardando...' : isEditing ? 'Actualizar' : 'Crear'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default UserFormModal;
