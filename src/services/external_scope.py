"""
Módulo: external_scope.py
Descripción: Servicio centralizado de resolución de alcance, árbol jerárquico
             y control de acceso sobre créditos, clientes y socios para roles externos.
"""

from __future__ import annotations

from collections import deque
from fastapi import HTTPException, status
from sqlalchemy import false, or_
from sqlalchemy.orm import Session

from src.database.models.auth import (
    ModoAlcanceExternoEnum,
    TipoRolEnum,
    Usuario,
    usuarios_comercializadores_asignados,
    usuarios_socios,
)
from src.database.models.creditos.clientes import Cliente
from src.database.models.creditos.creditos import Credito

EXTERNAL_ROLES: frozenset[TipoRolEnum] = frozenset(
    {
        TipoRolEnum.GERENTE_EXTERNO,
        TipoRolEnum.ANALISTA_EXTERNO,
        TipoRolEnum.COMERCIALIZADOR,
    }
)

INTERNAL_USER_MANAGER_ROLES: frozenset[TipoRolEnum] = frozenset(
    {
        TipoRolEnum.ADMINISTRADOR,
        TipoRolEnum.GERENTE,
    }
)


def get_user_role_enum(user: Usuario | None) -> TipoRolEnum | None:
    """Normaliza el rol de un usuario a `TipoRolEnum`, o retorna `None`."""
    if user is None or getattr(user, "rol", None) is None:
        return None
    raw_role = user.rol.nombre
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


def _get_user_modo_alcance(user: Usuario | None) -> ModoAlcanceExternoEnum | None:
    """Normaliza `user.modo_alcance` a `ModoAlcanceExternoEnum` cuando viene como string o enum."""
    if user is None:
        return None
    raw_modo = getattr(user, "modo_alcance", None)
    if raw_modo is None:
        return None
    if isinstance(raw_modo, ModoAlcanceExternoEnum):
        return raw_modo
    if isinstance(raw_modo, str):
        try:
            return ModoAlcanceExternoEnum(raw_modo)
        except ValueError:
            try:
                return ModoAlcanceExternoEnum[raw_modo]
            except KeyError:
                return None
    return None


def is_external_user(user: Usuario | None) -> bool:
    """Indica si el usuario pertenece a alguno de los roles externos."""
    return get_user_role_enum(user) in EXTERNAL_ROLES


def is_internal_user_manager(user: Usuario | None) -> bool:
    """Indica si el usuario es un gestor interno (`ADMINISTRADOR` o `GERENTE`)."""
    return get_user_role_enum(user) in INTERNAL_USER_MANAGER_ROLES


def get_allowed_socio_ids(db: Session, user: Usuario | None) -> list[int]:
    """
    Retorna la lista ordenada de IDs de Socios Originadores asignados al usuario externo.
    Para usuarios internos retorna `[]` (no aplica restricción por socio).
    """
    if user is None or not is_external_user(user) or user.id is None:
        return []

    rows = (
        db.query(usuarios_socios.c.socio_comercial_id)
        .filter(usuarios_socios.c.usuario_id == user.id)
        .all()
    )
    return sorted({int(r[0]) for r in rows if r[0] is not None})


def get_subtree_user_ids(db: Session, root_user_id: int) -> set[int]:
    """
    Retorna el conjunto de IDs que incluye `root_user_id` y todos sus subordinados
    directos e indirectos siguiendo `Usuario.supervisor_id`, con protección ante ciclos.
    """
    if root_user_id is None:
        return set()

    visited: set[int] = {int(root_user_id)}
    queue: deque[int] = deque([int(root_user_id)])

    while queue:
        batch_parents: list[int] = []
        while queue:
            batch_parents.append(queue.popleft())

        children = (
            db.query(Usuario.id)
            .filter(Usuario.supervisor_id.in_(batch_parents))
            .all()
        )
        for (child_id,) in children:
            if child_id is not None:
                cid = int(child_id)
                if cid not in visited:
                    visited.add(cid)
                    queue.append(cid)

    return visited


def validate_no_supervisor_cycle(
    db: Session, user_id: int | None, new_supervisor_id: int | None
) -> None:
    """
    Verifica que asignar `new_supervisor_id` a `user_id` no produzca un ciclo
    en la jerarquía `supervisor_id`.
    """
    if new_supervisor_id is None:
        return

    sup_id = int(new_supervisor_id)
    if user_id is not None and sup_id == int(user_id):
        raise ValueError("Un usuario no puede ser su propio supervisor.")

    visited: set[int] = set()
    current_id: int | None = sup_id

    while current_id is not None:
        if user_id is not None and current_id == int(user_id):
            raise ValueError("La asignación de supervisor generaría un ciclo en el organigrama.")
        if current_id in visited:
            raise ValueError("La cadena jerárquica del supervisor seleccionado contiene un ciclo.")
        visited.add(current_id)

        row = db.query(Usuario.supervisor_id).filter(Usuario.id == current_id).first()
        if not row:
            break
        current_id = int(row[0]) if row[0] is not None else None


def get_visible_creator_scope(db: Session, user: Usuario) -> tuple[set[int], set[int]]:
    """
    Resuelve `(visible_user_ids, visible_comercializador_ids)` para usuarios externos
    cuyo alcance está acotado por creador (`COMERCIALIZADOR` o `SUBGRUPO`).
    Para `TODO_SOCIO` retorna `(set(), set())` porque el filtro se aplica solo por Socio.
    """
    if user is None or not is_external_user(user) or user.id is None:
        return set(), set()

    rol = get_user_role_enum(user)
    if rol == TipoRolEnum.COMERCIALIZADOR:
        vis_users = {int(user.id)}
        vis_coms = (
            {int(user.comercializador_id)}
            if getattr(user, "comercializador_id", None) is not None
            else set()
        )
        return vis_users, vis_coms

    modo = _get_user_modo_alcance(user)
    if rol in (TipoRolEnum.ANALISTA_EXTERNO, TipoRolEnum.GERENTE_EXTERNO):
        if modo == ModoAlcanceExternoEnum.TODO_SOCIO:
            return set(), set()

        assigned_rows = (
            db.query(usuarios_comercializadores_asignados.c.comercializador_usuario_id)
            .filter(usuarios_comercializadores_asignados.c.analista_usuario_id == user.id)
            .all()
        )
        assigned_ids = {int(r[0]) for r in assigned_rows if r[0] is not None}
        vis_users = get_subtree_user_ids(db, int(user.id)) | assigned_ids

        vis_coms: set[int] = set()
        if vis_users:
            com_rows = (
                db.query(Usuario.comercializador_id)
                .filter(
                    Usuario.id.in_(vis_users),
                    Usuario.comercializador_id.isnot(None),
                )
                .all()
            )
            vis_coms = {int(r[0]) for r in com_rows if r[0] is not None}

        return vis_users, vis_coms

    return set(), set()


def _is_todo_socio_scope(user: Usuario | None) -> bool:
    return (
        get_user_role_enum(user) in (TipoRolEnum.ANALISTA_EXTERNO, TipoRolEnum.GERENTE_EXTERNO)
        and _get_user_modo_alcance(user) == ModoAlcanceExternoEnum.TODO_SOCIO
    )


def apply_credito_scope(query, db: Session, user: Usuario | None):
    """
    Aplica el filtro de visibilidad de créditos al query de SQLAlchemy según el rol
    y árbol jerárquico del usuario. Fail-closed si un usuario externo no tiene socios.
    """
    if not is_external_user(user):
        return query

    socio_ids = get_allowed_socio_ids(db, user)
    if not socio_ids:
        return query.filter(false())

    query = query.filter(Credito.socio_originador_id.in_(socio_ids))

    if _is_todo_socio_scope(user):
        return query

    vis_users, vis_coms = get_visible_creator_scope(db, user)
    conds = []
    if vis_users:
        conds.append(Credito.creado_por_usuario_id.in_(vis_users))
    if vis_coms:
        conds.append(Credito.comercializador_id.in_(vis_coms))

    if not conds:
        return query.filter(false())

    return query.filter(or_(*conds))


def can_access_credito(db: Session, user: Usuario | None, credito: Credito | None) -> bool:
    """Indica si `user` tiene permiso de visibilidad sobre `credito`."""
    if credito is None:
        return False
    if not is_external_user(user):
        return True

    socio_ids = get_allowed_socio_ids(db, user)
    if not socio_ids or credito.socio_originador_id not in socio_ids:
        return False

    if _is_todo_socio_scope(user):
        return True

    vis_users, vis_coms = get_visible_creator_scope(db, user)
    creator_match = (
        credito.creado_por_usuario_id is not None
        and int(credito.creado_por_usuario_id) in vis_users
    )
    comercializador_match = (
        credito.comercializador_id is not None
        and int(credito.comercializador_id) in vis_coms
    )
    return creator_match or comercializador_match


def assert_can_access_credito(db: Session, user: Usuario | None, credito: Credito | None) -> None:
    """Lanza 403 Forbidden si `user` no tiene visibilidad sobre `credito`."""
    if not can_access_credito(db, user, credito):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tiene permisos para acceder a este crédito.",
        )


def assert_can_access_socio(db: Session, user: Usuario | None, socio_id: int | None) -> None:
    """Lanza 403 Forbidden si un usuario externo intenta operar sobre un Socio no asignado."""
    if not is_external_user(user):
        return
    allowed_socios = get_allowed_socio_ids(db, user)
    if socio_id is None or int(socio_id) not in allowed_socios:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tiene permisos para operar con el socio originador especificado.",
        )


def apply_cliente_scope(query, db: Session, user: Usuario | None):
    """
    Restringe el listado de clientes a aquellos vinculados con al menos un crédito
    visible para `user`. Para usuarios internos retorna el query sin filtrar.
    """
    if not is_external_user(user):
        return query

    cuils_subquery = (
        apply_credito_scope(db.query(Credito.cliente_cuil), db, user)
        .distinct()
        .subquery()
    )
    return query.filter(Cliente.cuil.in_(db.query(cuils_subquery.c.cliente_cuil)))
