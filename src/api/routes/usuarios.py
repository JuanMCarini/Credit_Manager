from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, func
from sqlalchemy.orm import Session, joinedload

from src.api.dependencies.auth import (
    audit_log,
    get_current_user,
    get_password_hash,
    require_role,
    verify_password,
)
from src.api.schemas.usuarios import (
    ComercializadorResumen,
    OrganigramaNodeResponse,
    OrganigramaResponse,
    RegistroAuditoriaResponse,
    RolResponse,
    SocioResumen,
    UsuarioCreate,
    UsuarioMyPasswordUpdate,
    UsuarioPasswordUpdate,
    UsuarioResponse,
    UsuarioResumen,
    UsuarioUpdate,
)
from src.database.connection import get_db
from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    RegistroAuditoria,
    Rol,
    TipoRolEnum,
    Usuario,
)
from src.database.models.creditos.creditos import Credito
from src.database.models.socios import Comercializador, SocioComercial
from src.services.external_scope import (
    EXTERNAL_ROLES,
    assert_can_access_socio,
    get_allowed_socio_ids,
    get_subtree_user_ids,
    get_user_role_enum,
    is_external_user,
    validate_no_supervisor_cycle,
)

router = APIRouter(prefix="/api/usuarios", tags=["Usuarios"])

user_managers = Depends(
    require_role(
        [
            TipoRolEnum.ADMINISTRADOR,
            TipoRolEnum.GERENTE,
            TipoRolEnum.GERENTE_EXTERNO,
        ]
    )
)

user_readers = Depends(
    require_role(
        [
            TipoRolEnum.ADMINISTRADOR,
            TipoRolEnum.GERENTE,
            TipoRolEnum.GERENTE_EXTERNO,
            TipoRolEnum.SOCIO,
        ]
    )
)

GERENTE_EXTERNO_MANAGEABLE_ROLES: frozenset[TipoRolEnum] = frozenset(
    {
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.COMERCIALIZADOR,
    }
)


def _as_role_enum(raw_role) -> TipoRolEnum | None:
    if isinstance(raw_role, TipoRolEnum):
        return raw_role
    if isinstance(raw_role, str):
        try:
            return TipoRolEnum(raw_role)
        except ValueError:
            try:
                return TipoRolEnum[raw_role]
            except KeyError:
                return None
    return None


def _role_label(raw_role) -> str:
    if hasattr(raw_role, "value"):
        return str(raw_role.value)
    return str(raw_role)


def _load_usuario_query(db: Session):
    return db.query(Usuario).options(
        joinedload(Usuario.rol),
        joinedload(Usuario.supervisor).joinedload(Usuario.rol),
        joinedload(Usuario.comercializador),
        joinedload(Usuario.socios_asignados),
        joinedload(Usuario.comercializadores_asignados).joinedload(Usuario.rol),
    )


def _serialize_usuario_resumen(user: Usuario | None) -> UsuarioResumen | None:
    if user is None:
        return None
    rol_nombre = _role_label(user.rol.nombre) if getattr(user, "rol", None) else None
    return UsuarioResumen(
        id=user.id,
        nombre_completo=user.nombre_completo,
        email=user.email,
        rol_nombre=rol_nombre,
    )


def _serialize_usuario(user: Usuario) -> UsuarioResponse:
    rol_obj = RolResponse(
        id=user.rol.id,
        nombre=_role_label(user.rol.nombre),
        descripcion=user.rol.descripcion,
    )
    socios = [
        SocioResumen(id=s.id, razon_social=s.razon_social, cuit=s.cuit)
        for s in sorted((user.socios_asignados or []), key=lambda x: x.id)
    ]
    comercializadores_asig = [
        res
        for res in (
            _serialize_usuario_resumen(u)
            for u in sorted((user.comercializadores_asignados or []), key=lambda x: x.id)
        )
        if res is not None
    ]
    com_res = (
        ComercializadorResumen(id=user.comercializador.id, nombre=user.comercializador.nombre)
        if user.comercializador is not None
        else None
    )
    return UsuarioResponse(
        id=user.id,
        email=user.email,
        nombre_completo=user.nombre_completo,
        is_active=bool(user.is_active),
        rol=rol_obj,
        supervisor_id=user.supervisor_id,
        supervisor=_serialize_usuario_resumen(user.supervisor),
        modo_alcance=user.modo_alcance,
        comercializador_id=user.comercializador_id,
        comercializador=com_res,
        socios_asignados=socios,
        comercializadores_asignados=comercializadores_asig,
        es_externo=is_external_user(user),
    )


def _get_gerente_externo_manageable_user_ids(db: Session, actor: Usuario) -> set[int]:
    actor_socios = set(get_allowed_socio_ids(db, actor))
    if not actor_socios:
        return set()

    is_todo_socio = actor.modo_alcance == ModoAlcanceExternoEnum.TODO_SOCIO
    subtree_ids = set() if is_todo_socio else get_subtree_user_ids(db, actor.id)

    candidates = (
        _load_usuario_query(db)
        .join(Rol)
        .filter(
            Rol.nombre.in_(list(GERENTE_EXTERNO_MANAGEABLE_ROLES)),
            Usuario.id != actor.id,
        )
        .all()
    )

    manageable: set[int] = set()
    for cand in candidates:
        cand_socios = {s.id for s in (cand.socios_asignados or [])}
        if not cand_socios or not cand_socios.issubset(actor_socios):
            continue
        if is_todo_socio or cand.id in subtree_ids:
            manageable.add(cand.id)
    return manageable


def _assert_can_manage_target(
    db: Session,
    actor: Usuario,
    target_role: TipoRolEnum | None,
    *,
    target_user: Usuario | None = None,
    target_socio_ids: list[int] | None = None,
) -> None:
    actor_role = get_user_role_enum(actor)
    if actor_role == TipoRolEnum.ADMINISTRADOR:
        return

    if actor_role == TipoRolEnum.GERENTE:
        if target_role == TipoRolEnum.ADMINISTRADOR or (
            target_user is not None and get_user_role_enum(target_user) == TipoRolEnum.ADMINISTRADOR
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo un Administrador puede gestionar usuarios con rol Administrador.",
            )
        return

    if actor_role == TipoRolEnum.GERENTE_EXTERNO:
        if target_role not in GERENTE_EXTERNO_MANAGEABLE_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="El Gerente Externo solo puede gestionar Analistas Externos y Comercializadores.",
            )
        actor_socios = set(get_allowed_socio_ids(db, actor))
        if target_socio_ids is not None:
            if not set(target_socio_ids).issubset(actor_socios):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="No puede asignar Socios Originadores que no posee asignados.",
                )
        if target_user is not None:
            if target_user.id == actor.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="No puede modificar su propio usuario desde esta operación.",
                )
            manageable_ids = _get_gerente_externo_manageable_user_ids(db, actor)
            if target_user.id not in manageable_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="El usuario objetivo se encuentra fuera de su rama o Socios asignados.",
                )
        return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Operación no permitida para este rol.",
    )


def _resolve_socios_asignados(db: Session, socio_ids: list[int]) -> list[SocioComercial]:
    unique_ids = list(dict.fromkeys(int(sid) for sid in socio_ids))
    if not unique_ids:
        raise HTTPException(
            status_code=400,
            detail="Todo usuario externo debe tener al menos un Socio Originador asignado.",
        )
    socios = db.query(SocioComercial).filter(SocioComercial.id.in_(unique_ids)).all()
    found_ids = {s.id for s in socios}
    missing = [sid for sid in unique_ids if sid not in found_ids]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Los siguientes Socios Originadores no existen: {missing}",
        )
    return socios


def _resolve_modo_alcance(
    actor: Usuario,
    target_role: TipoRolEnum,
    requested_modo: ModoAlcanceExternoEnum | None,
) -> ModoAlcanceExternoEnum:
    if target_role == TipoRolEnum.COMERCIALIZADOR:
        return ModoAlcanceExternoEnum.PROPIO

    resolved = requested_modo or ModoAlcanceExternoEnum.SUBGRUPO
    if resolved == ModoAlcanceExternoEnum.PROPIO:
        raise HTTPException(
            status_code=400,
            detail="Los roles Analista Externo y Gerente Externo solo admiten modo de alcance SUBGRUPO o TODO_SOCIO.",
        )
    if (
        get_user_role_enum(actor) == TipoRolEnum.GERENTE_EXTERNO
        and actor.modo_alcance != ModoAlcanceExternoEnum.TODO_SOCIO
        and resolved == ModoAlcanceExternoEnum.TODO_SOCIO
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Un Gerente Externo con alcance SUBGRUPO no puede asignar alcance TODO_SOCIO.",
        )
    return resolved


def _resolve_supervisor(
    db: Session,
    actor: Usuario,
    supervisor_id: int | None,
    *,
    editing_user_id: int | None = None,
    apply_gerente_ext_default: bool = False,
) -> int | None:
    actor_role = get_user_role_enum(actor)

    if supervisor_id is None:
        if actor_role == TipoRolEnum.GERENTE_EXTERNO:
            if apply_gerente_ext_default:
                return actor.id
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Un Gerente Externo no puede desvincular al usuario de su rama jerárquica.",
            )
        return None

    sup_user = _load_usuario_query(db).filter(Usuario.id == supervisor_id).first()
    if not sup_user:
        raise HTTPException(status_code=400, detail="El supervisor especificado no existe.")
    if not is_external_user(sup_user):
        raise HTTPException(
            status_code=400,
            detail="El supervisor de un usuario externo debe tener un rol externo.",
        )

    try:
        validate_no_supervisor_cycle(db, editing_user_id, supervisor_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if actor_role == TipoRolEnum.GERENTE_EXTERNO:
        allowed_supervisors = {actor.id} | _get_gerente_externo_manageable_user_ids(db, actor)
        if supervisor_id not in allowed_supervisors:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="El supervisor seleccionado debe pertenecer a su rama jerárquica.",
            )

    return supervisor_id


def _resolve_comercializador_id(
    db: Session,
    nombre_completo: str,
    email: str,
    requested_comercializador_id: int | None,
    crear_auto: bool,
    *,
    current_user_id: int | None = None,
) -> int | None:
    if requested_comercializador_id is not None:
        com = db.query(Comercializador).filter(Comercializador.id == requested_comercializador_id).first()
        if not com:
            raise HTTPException(status_code=400, detail="El comercializador especificado no existe.")
        return com.id

    if not crear_auto:
        return None

    base_name = (nombre_completo or "").strip() or email.split("@")[0]
    base_name = base_name[:150]

    existing = (
        db.query(Comercializador)
        .filter(func.lower(Comercializador.nombre) == func.lower(base_name))
        .first()
    )
    if existing:
        taken_by = (
            db.query(Usuario.id)
            .filter(Usuario.comercializador_id == existing.id)
            .first()
        )
        if not taken_by or (current_user_id is not None and taken_by[0] == current_user_id):
            return existing.id

        candidate_name = f"{base_name[:110]} ({email.strip().lower()})"[:150]
        suffix = 2
        while (
            db.query(Comercializador.id)
            .filter(func.lower(Comercializador.nombre) == func.lower(candidate_name))
            .first()
            is not None
        ):
            candidate_name = f"{base_name[:100]} ({email.strip().lower()} #{suffix})"[:150]
            suffix += 1
        new_com = Comercializador(nombre=candidate_name)
        db.add(new_com)
        db.flush()
        return new_com.id

    new_com = Comercializador(nombre=base_name)
    db.add(new_com)
    db.flush()
    return new_com.id


def _resolve_comercializadores_asignados(
    db: Session,
    actor: Usuario,
    modo_alcance: ModoAlcanceExternoEnum,
    comercializadores_ids: list[int],
    *,
    editing_user_id: int | None = None,
) -> list[Usuario]:
    if modo_alcance != ModoAlcanceExternoEnum.SUBGRUPO or not comercializadores_ids:
        return []

    unique_ids = list(dict.fromkeys(int(uid) for uid in comercializadores_ids))
    if editing_user_id is not None and editing_user_id in unique_ids:
        raise HTTPException(
            status_code=400,
            detail="Un usuario no puede asignarse a sí mismo como comercializador asignado.",
        )

    users = _load_usuario_query(db).filter(Usuario.id.in_(unique_ids)).all()
    found_ids = {u.id for u in users}
    missing = [uid for uid in unique_ids if uid not in found_ids]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Los siguientes usuarios asignados no existen: {missing}",
        )

    for u in users:
        if not is_external_user(u):
            raise HTTPException(
                status_code=400,
                detail=f"El usuario '{u.nombre_completo}' debe tener rol externo para asignarse como comercializador.",
            )

    if get_user_role_enum(actor) == TipoRolEnum.GERENTE_EXTERNO:
        manageable_ids = _get_gerente_externo_manageable_user_ids(db, actor)
        unauthorized = [u.id for u in users if u.id not in manageable_ids]
        if unauthorized:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo puede asignar comercializadores pertenecientes a su rama y Socios asignados.",
            )

    return users


@router.get("/roles", response_model=List[RolResponse], dependencies=[user_readers])
def get_roles(
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Listar roles disponibles según el alcance del gestor autenticado."""
    actor_role = get_user_role_enum(current_user)
    query = db.query(Rol)
    if actor_role == TipoRolEnum.GERENTE:
        query = query.filter(Rol.nombre != TipoRolEnum.ADMINISTRADOR)
    elif actor_role == TipoRolEnum.GERENTE_EXTERNO:
        query = query.filter(Rol.nombre.in_(list(GERENTE_EXTERNO_MANAGEABLE_ROLES)))

    roles = query.all()
    return [
        RolResponse(id=r.id, nombre=_role_label(r.nombre), descripcion=r.descripcion)
        for r in roles
    ]


_ROLE_PRIORITY: dict[TipoRolEnum, int] = {
    TipoRolEnum.GERENTE_EXTERNO: 0,
    TipoRolEnum.ANALISTA_EXTERNO: 1,
    TipoRolEnum.COMERCIALIZADOR: 2,
}


def _role_priority(raw_role: str) -> int:
    role_enum = _as_role_enum(raw_role)
    if role_enum is None:
        return 3
    return _ROLE_PRIORITY.get(role_enum, 3)


def _clone_organigrama_node(
    base: OrganigramaNodeResponse,
    *,
    es_compartido: bool | None = None,
    analistas_compartidos: list[UsuarioResumen] | None = None,
) -> OrganigramaNodeResponse:
    return OrganigramaNodeResponse(
        id=base.id,
        nombre_completo=base.nombre_completo,
        email=base.email,
        rol=base.rol,
        is_active=base.is_active,
        supervisor_id=base.supervisor_id,
        modo_alcance=base.modo_alcance,
        comercializador_id=base.comercializador_id,
        comercializador_nombre=base.comercializador_nombre,
        socios=[s.model_copy() for s in base.socios],
        comercializadores_asignados=[c.model_copy() for c in base.comercializadores_asignados],
        es_compartido=base.es_compartido if es_compartido is None else es_compartido,
        analistas_compartidos=(
            [a.model_copy() for a in base.analistas_compartidos]
            if analistas_compartidos is None
            else [a.model_copy() for a in analistas_compartidos]
        ),
        hijos=[],
    )


def _build_organigrama_tree(usuarios: list[Usuario]) -> OrganigramaResponse:
    usuarios_sorted = sorted(usuarios, key=lambda u: u.id)
    visible_ids = {u.id for u in usuarios_sorted}

    socios_map: dict[int, SocioResumen] = {}
    base_map: dict[int, OrganigramaNodeResponse] = {}
    flat_map: dict[int, OrganigramaNodeResponse] = {}
    flat_nodes: list[OrganigramaNodeResponse] = []
    tree_node_map: dict[int, OrganigramaNodeResponse] = {}
    assigned_ids_by_user: dict[int, set[int]] = {}

    for u in usuarios_sorted:
        socios_list = [
            SocioResumen(id=s.id, razon_social=s.razon_social, cuit=s.cuit)
            for s in sorted((u.socios_asignados or []), key=lambda x: x.id)
        ]
        for s_res in socios_list:
            socios_map.setdefault(s_res.id, s_res)

        com_asignados_users = sorted(
            (c for c in (u.comercializadores_asignados or []) if c.id in visible_ids),
            key=lambda x: x.id,
        )
        assigned_ids_by_user[u.id] = {c.id for c in com_asignados_users}
        com_asignados = [
            res
            for res in (_serialize_usuario_resumen(c) for c in com_asignados_users)
            if res is not None
        ]
        modo_val = (
            u.modo_alcance.value
            if hasattr(u.modo_alcance, "value")
            else (str(u.modo_alcance) if u.modo_alcance else None)
        )
        base_node = OrganigramaNodeResponse(
            id=u.id,
            nombre_completo=u.nombre_completo,
            email=u.email,
            rol=_role_label(u.rol.nombre),
            is_active=bool(u.is_active),
            supervisor_id=u.supervisor_id,
            modo_alcance=modo_val,
            comercializador_id=u.comercializador_id,
            comercializador_nombre=u.comercializador.nombre if u.comercializador else None,
            socios=socios_list,
            comercializadores_asignados=com_asignados,
            es_compartido=False,
            analistas_compartidos=[],
            hijos=[],
        )
        base_map[u.id] = base_node

        flat_node = _clone_organigrama_node(base_node)
        flat_map[u.id] = flat_node
        flat_nodes.append(flat_node)

        if _as_role_enum(base_node.rol) != TipoRolEnum.COMERCIALIZADOR:
            tree_node_map[u.id] = _clone_organigrama_node(base_node)

    roots: list[OrganigramaNodeResponse] = []

    def _creates_cycle(parent_id: int, child_id: int) -> bool:
        if parent_id == child_id:
            return True
        visited: set[int] = set()
        curr: int | None = parent_id
        while curr is not None and curr not in visited:
            if curr == child_id:
                return True
            visited.add(curr)
            parent_node = base_map.get(curr)
            curr = parent_node.supervisor_id if parent_node else None
        return False

    # Paso 1: Jerarquía de Gerentes y Analistas según supervisor_id (sin ciclos y sin supervisores Comercializador)
    for u in usuarios_sorted:
        base_node = base_map[u.id]
        if _as_role_enum(base_node.rol) == TipoRolEnum.COMERCIALIZADOR:
            continue
        tree_node = tree_node_map[u.id]
        sup_id = base_node.supervisor_id
        sup_base = base_map.get(sup_id) if sup_id is not None else None
        if (
            sup_base is not None
            and sup_id != base_node.id
            and _as_role_enum(sup_base.rol) != TipoRolEnum.COMERCIALIZADOR
            and not _creates_cycle(sup_id, base_node.id)
        ):
            tree_node_map[sup_id].hijos.append(tree_node)
        else:
            roots.append(tree_node)

    # Paso 2: Asociación de cada Comercializador con Analistas visibles o fallback a Gerente / raíz
    analista_nodes = [
        base_map[u.id]
        for u in usuarios_sorted
        if _as_role_enum(base_map[u.id].rol) == TipoRolEnum.ANALISTA_EXTERNO
    ]
    gerente_nodes = [
        base_map[u.id]
        for u in usuarios_sorted
        if _as_role_enum(base_map[u.id].rol) == TipoRolEnum.GERENTE_EXTERNO
    ]
    comercializador_nodes = [
        base_map[u.id]
        for u in usuarios_sorted
        if _as_role_enum(base_map[u.id].rol) == TipoRolEnum.COMERCIALIZADOR
    ]

    for c_node in comercializador_nodes:
        assigned_analysts = [
            a
            for a in analista_nodes
            if c_node.supervisor_id == a.id or c_node.id in assigned_ids_by_user.get(a.id, set())
        ]

        if assigned_analysts:
            is_shared = len(assigned_analysts) > 1
            shared_summary = (
                [
                    UsuarioResumen(
                        id=a.id,
                        nombre_completo=a.nombre_completo,
                        email=a.email,
                        rol_nombre=a.rol,
                    )
                    for a in assigned_analysts
                ]
                if is_shared
                else []
            )
            flat_map[c_node.id].es_compartido = is_shared
            flat_map[c_node.id].analistas_compartidos = [s.model_copy() for s in shared_summary]
            for a in assigned_analysts:
                tree_node_map[a.id].hijos.append(
                    _clone_organigrama_node(
                        c_node,
                        es_compartido=is_shared,
                        analistas_compartidos=shared_summary,
                    )
                )
        else:
            g_sup = (
                base_map[c_node.supervisor_id]
                if (
                    c_node.supervisor_id is not None
                    and c_node.supervisor_id in base_map
                    and _as_role_enum(base_map[c_node.supervisor_id].rol)
                    == TipoRolEnum.GERENTE_EXTERNO
                )
                else None
            )
            assigned_managers = ([g_sup] if g_sup is not None else []) + [
                g
                for g in gerente_nodes
                if (g_sup is None or g.id != g_sup.id)
                and c_node.id in assigned_ids_by_user.get(g.id, set())
            ]
            if assigned_managers:
                is_shared_mgr = len(assigned_managers) > 1
                flat_map[c_node.id].es_compartido = is_shared_mgr
                flat_map[c_node.id].analistas_compartidos = []
                for g in assigned_managers:
                    tree_node_map[g.id].hijos.append(
                        _clone_organigrama_node(
                            c_node,
                            es_compartido=is_shared_mgr,
                            analistas_compartidos=[],
                        )
                    )
            else:
                flat_map[c_node.id].es_compartido = False
                flat_map[c_node.id].analistas_compartidos = []
                roots.append(
                    _clone_organigrama_node(
                        c_node,
                        es_compartido=False,
                        analistas_compartidos=[],
                    )
                )

    for tree_node in tree_node_map.values():
        tree_node.hijos.sort(key=lambda n: (_role_priority(n.rol), n.id))
    roots.sort(key=lambda n: (_role_priority(n.rol), n.id))

    return OrganigramaResponse(
        roots=roots,
        nodes=flat_nodes,
        socios=sorted(socios_map.values(), key=lambda s: s.id),
    )


@router.get("/organigrama", response_model=OrganigramaResponse, dependencies=[user_readers])
def get_organigrama(
    socio_id: Optional[int] = Query(None, description="Filtrar el árbol por Socio Originador"),
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Devuelve el organigrama jerárquico de usuarios externos agrupable por Socio Originador."""
    actor_role = get_user_role_enum(current_user)

    if actor_role == TipoRolEnum.GERENTE_EXTERNO:
        if socio_id is not None:
            assert_can_access_socio(db, current_user, socio_id)
        visible_ids = {current_user.id} | _get_gerente_externo_manageable_user_ids(db, current_user)
        usuarios = (
            _load_usuario_query(db)
            .filter(Usuario.id.in_(visible_ids))
            .order_by(Usuario.id.asc())
            .all()
        )
    else:
        usuarios = (
            _load_usuario_query(db)
            .join(Rol)
            .filter(Rol.nombre.in_(list(EXTERNAL_ROLES)))
            .order_by(Usuario.id.asc())
            .all()
        )

    if socio_id is not None:
        usuarios = [
            u
            for u in usuarios
            if any(s.id == socio_id for s in (u.socios_asignados or []))
        ]

    return _build_organigrama_tree(usuarios)


@router.get("", response_model=List[UsuarioResponse], dependencies=[user_readers])
def list_usuarios(
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Listar usuarios según permisos del rol autenticado."""
    actor_role = get_user_role_enum(current_user)
    if actor_role == TipoRolEnum.GERENTE_EXTERNO:
        manageable_ids = _get_gerente_externo_manageable_user_ids(db, current_user)
        if not manageable_ids:
            return []
        usuarios = (
            _load_usuario_query(db)
            .filter(Usuario.id.in_(manageable_ids))
            .order_by(Usuario.id.asc())
            .all()
        )
    else:
        usuarios = _load_usuario_query(db).order_by(Usuario.id.asc()).all()

    return [_serialize_usuario(u) for u in usuarios]


@router.get("/{user_id}/auditoria", response_model=List[RegistroAuditoriaResponse], dependencies=[user_readers])
def get_user_audit_logs(
    user_id: int,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Obtener el historial de auditoría de un usuario dentro del alcance permitido."""
    db_user = _load_usuario_query(db).filter(Usuario.id == user_id).first()
    if not db_user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    if get_user_role_enum(current_user) != TipoRolEnum.SOCIO:
        _assert_can_manage_target(
            db, current_user, get_user_role_enum(db_user), target_user=db_user
        )

    logs = (
        db.query(RegistroAuditoria)
        .filter(RegistroAuditoria.usuario_id == user_id)
        .order_by(desc(RegistroAuditoria.timestamp))
        .limit(100)
        .all()
    )
    return logs


@router.post("", response_model=UsuarioResponse, status_code=status.HTTP_201_CREATED, dependencies=[user_managers, Depends(audit_log("Crear Usuario"))])
def create_usuario(
    usuario: UsuarioCreate,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Crear un nuevo usuario (interno o externo según rol gestor)."""
    db_user = db.query(Usuario).filter(func.lower(Usuario.email) == func.lower(usuario.email)).first()
    if db_user:
        raise HTTPException(status_code=400, detail="El email ya está registrado")

    db_rol = db.query(Rol).filter(Rol.id == usuario.rol_id).first()
    if not db_rol:
        raise HTTPException(status_code=400, detail="El rol especificado no existe")

    target_role = _as_role_enum(db_rol.nombre)
    _assert_can_manage_target(
        db,
        current_user,
        target_role,
        target_socio_ids=usuario.socio_ids if target_role in EXTERNAL_ROLES else None,
    )

    supervisor_id = None
    modo_alcance = None
    comercializador_id = None
    socios_objs: list[SocioComercial] = []
    comercializadores_objs: list[Usuario] = []

    if target_role in EXTERNAL_ROLES:
        socios_objs = _resolve_socios_asignados(db, usuario.socio_ids)
        modo_alcance = _resolve_modo_alcance(current_user, target_role, usuario.modo_alcance)
        supervisor_id = _resolve_supervisor(
            db,
            current_user,
            usuario.supervisor_id,
            editing_user_id=None,
            apply_gerente_ext_default=True,
        )
        comercializador_id = _resolve_comercializador_id(
            db,
            usuario.nombre_completo,
            usuario.email,
            usuario.comercializador_id,
            usuario.crear_comercializador_auto,
        )
        comercializadores_objs = _resolve_comercializadores_asignados(
            db,
            current_user,
            modo_alcance,
            usuario.comercializadores_asignados_ids,
        )

    new_user = Usuario(
        email=usuario.email,
        hashed_password=get_password_hash(usuario.password),
        nombre_completo=usuario.nombre_completo,
        is_active=usuario.is_active,
        rol_id=usuario.rol_id,
        supervisor_id=supervisor_id,
        modo_alcance=modo_alcance,
        comercializador_id=comercializador_id,
    )
    if socios_objs:
        new_user.socios_asignados = socios_objs
    if comercializadores_objs:
        new_user.comercializadores_asignados = comercializadores_objs

    db.add(new_user)
    db.commit()

    created = _load_usuario_query(db).filter(Usuario.id == new_user.id).first()
    return _serialize_usuario(created)


@router.put("/me/password", dependencies=[Depends(audit_log("Cambio Contraseña Personal"))])
def update_my_password(
    password_data: UsuarioMyPasswordUpdate,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Permite al usuario logueado cambiar su propia contraseña"""
    if not verify_password(password_data.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="La contraseña actual es incorrecta")
    if verify_password(password_data.new_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="La nueva contraseña no puede ser igual a la contraseña actual")

    current_user.hashed_password = get_password_hash(password_data.new_password)
    db.commit()
    return {"msg": "Tu contraseña ha sido actualizada exitosamente"}


@router.put("/{user_id}", response_model=UsuarioResponse, dependencies=[user_managers, Depends(audit_log("Actualizar Usuario"))])
def update_usuario(
    user_id: int,
    usuario_update: UsuarioUpdate,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Actualizar datos de un usuario dentro del alcance permitido."""
    db_user = _load_usuario_query(db).filter(Usuario.id == user_id).first()
    if not db_user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    current_target_role = get_user_role_enum(db_user)
    _assert_can_manage_target(
        db, current_user, current_target_role, target_user=db_user
    )

    if usuario_update.email is not None and usuario_update.email.lower() != db_user.email.lower():
        existing_email = db.query(Usuario).filter(func.lower(Usuario.email) == usuario_update.email.lower()).first()
        if existing_email:
            raise HTTPException(status_code=400, detail="El email ya está registrado por otro usuario")
        db_user.email = usuario_update.email

    if usuario_update.nombre_completo is not None:
        db_user.nombre_completo = usuario_update.nombre_completo

    final_role = current_target_role
    if usuario_update.rol_id is not None and usuario_update.rol_id != db_user.rol_id:
        if current_target_role == TipoRolEnum.ADMINISTRADOR:
            admin_count = (
                db.query(Usuario)
                .join(Rol)
                .filter(Rol.nombre == TipoRolEnum.ADMINISTRADOR, Usuario.is_active == True, Usuario.id != user_id)
                .count()
            )
            if admin_count == 0:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede cambiar el rol a este usuario porque es el único administrador activo del sistema.",
                )
        db_rol = db.query(Rol).filter(Rol.id == usuario_update.rol_id).first()
        if not db_rol:
            raise HTTPException(status_code=400, detail="El rol especificado no existe")
        final_role = _as_role_enum(db_rol.nombre)
        _assert_can_manage_target(db, current_user, final_role)
        db_user.rol_id = usuario_update.rol_id

    if usuario_update.is_active is not None and usuario_update.is_active != db_user.is_active:
        if usuario_update.is_active is False and current_target_role == TipoRolEnum.ADMINISTRADOR:
            admin_count = (
                db.query(Usuario)
                .join(Rol)
                .filter(Rol.nombre == TipoRolEnum.ADMINISTRADOR, Usuario.is_active == True, Usuario.id != user_id)
                .count()
            )
            if admin_count == 0:
                raise HTTPException(
                    status_code=400,
                    detail="No se puede desactivar a este usuario porque es el único administrador activo del sistema.",
                )
        db_user.is_active = usuario_update.is_active

    fields_set = usuario_update.model_fields_set

    if final_role in EXTERNAL_ROLES:
        if "socio_ids" in fields_set:
            new_socio_ids = usuario_update.socio_ids or []
            _assert_can_manage_target(
                db, current_user, final_role, target_socio_ids=new_socio_ids
            )
            db_user.socios_asignados = _resolve_socios_asignados(db, new_socio_ids)
        elif not (db_user.socios_asignados or []):
            raise HTTPException(
                status_code=400,
                detail="Todo usuario externo debe tener al menos un Socio Originador asignado.",
            )

        requested_modo = (
            usuario_update.modo_alcance
            if "modo_alcance" in fields_set
            else db_user.modo_alcance
        )
        db_user.modo_alcance = _resolve_modo_alcance(current_user, final_role, requested_modo)

        if "supervisor_id" in fields_set:
            db_user.supervisor_id = _resolve_supervisor(
                db,
                current_user,
                usuario_update.supervisor_id,
                editing_user_id=user_id,
                apply_gerente_ext_default=False,
            )

        if "comercializador_id" in fields_set or "crear_comercializador_auto" in fields_set:
            req_com_id = (
                usuario_update.comercializador_id
                if "comercializador_id" in fields_set
                else db_user.comercializador_id
            )
            crear_auto = bool(usuario_update.crear_comercializador_auto) if "crear_comercializador_auto" in fields_set else False
            db_user.comercializador_id = _resolve_comercializador_id(
                db,
                db_user.nombre_completo,
                db_user.email,
                req_com_id,
                crear_auto,
                current_user_id=user_id,
            )

        if db_user.modo_alcance != ModoAlcanceExternoEnum.SUBGRUPO:
            db_user.comercializadores_asignados = []
        elif "comercializadores_asignados_ids" in fields_set:
            db_user.comercializadores_asignados = _resolve_comercializadores_asignados(
                db,
                current_user,
                db_user.modo_alcance,
                usuario_update.comercializadores_asignados_ids or [],
                editing_user_id=user_id,
            )
    else:
        # Si pasa a rol interno o se edita un interno, limpiar jerarquía externa
        db_user.supervisor_id = None
        db_user.modo_alcance = None
        db_user.comercializador_id = None
        db_user.socios_asignados = []
        db_user.comercializadores_asignados = []

    db.commit()
    updated = _load_usuario_query(db).filter(Usuario.id == user_id).first()
    return _serialize_usuario(updated)


@router.put("/{user_id}/password", dependencies=[user_managers, Depends(audit_log("Cambio Contraseña Usuario"))])
def update_user_password(
    user_id: int,
    password_update: UsuarioPasswordUpdate,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Actualizar la contraseña de un usuario dentro del alcance permitido."""
    db_user = _load_usuario_query(db).filter(Usuario.id == user_id).first()
    if not db_user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    _assert_can_manage_target(
        db, current_user, get_user_role_enum(db_user), target_user=db_user
    )

    db_user.hashed_password = get_password_hash(password_update.password)
    db.commit()
    return {"msg": "Contraseña actualizada exitosamente"}


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[user_managers, Depends(audit_log("Eliminar Usuario"))])
def delete_usuario(
    user_id: int,
    current_user: Usuario = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Eliminar un usuario dentro del alcance permitido (solo si no tiene dependencias)."""
    db_user = _load_usuario_query(db).filter(Usuario.id == user_id).first()
    if not db_user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    target_role = get_user_role_enum(db_user)
    _assert_can_manage_target(db, current_user, target_role, target_user=db_user)

    if target_role == TipoRolEnum.ADMINISTRADOR:
        admin_count = (
            db.query(Usuario)
            .join(Rol)
            .filter(Rol.nombre == TipoRolEnum.ADMINISTRADOR, Usuario.is_active == True, Usuario.id != user_id)
            .count()
        )
        if admin_count == 0:
            raise HTTPException(
                status_code=400,
                detail="No se puede eliminar a este usuario porque es el único administrador activo del sistema.",
            )

    has_subordinates = db.query(Usuario.id).filter(Usuario.supervisor_id == user_id).first() is not None
    has_credits = db.query(Credito.id).filter(Credito.creado_por_usuario_id == user_id).first() is not None
    if has_subordinates or has_credits:
        raise HTTPException(
            status_code=400,
            detail="No se puede eliminar el usuario porque tiene subordinados o créditos asociados. En su lugar, desactívelo.",
        )

    try:
        db.delete(db_user)
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="No se puede eliminar el usuario porque tiene registros asociados. En su lugar, desactívelo.",
        )
    return None
