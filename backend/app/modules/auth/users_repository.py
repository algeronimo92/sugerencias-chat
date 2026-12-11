from collections.abc import Iterable
from datetime import datetime, timezone

from sqlalchemy import false, func, insert, select, true, update
from sqlalchemy.exc import IntegrityError

from app.db.models.auth import User
from app.modules.auth.types import UserRole
from app.modules.auth.errors import (
    EmailAlreadyExistsError,
    LastAdminError,
    UserAlreadyActiveError,
)
from app.db.uow import session_scope

_SELLER_ROLES = (UserRole.ADMIN, UserRole.SELLER)


def _row_to_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": user.role,
        "is_active": user.is_active,
        "invitation_pending": user.invitation_pending,
        "phone": user.phone,
        "can_handle_calls": user.can_handle_calls,
    }


async def get_user_by_id(user_id: int) -> User | None:
    async with session_scope() as session:
        return await session.get(User, user_id)


async def get_user_by_email(email: str) -> User | None:
    stmt = select(User).where(User.email == email)
    async with session_scope() as session:
        return (await session.execute(stmt)).scalar_one_or_none()


async def count_seats(*, exclude_user_id: int | None = None, exclude_email: str | None = None) -> int:
    """Personas que ocupan lugar en el paquete: todo rol menos el de solo
    lectura, activas o con la invitación pendiente (el lugar queda reservado
    hasta que la acepten o se cancele). Las desactivadas no ocupan."""
    stmt = select(func.count()).select_from(User).where(
        User.role != UserRole.ANALYST,
        (User.is_active.is_(true())) | (User.activated_at.is_(None)),
    )
    if exclude_user_id is not None:
        stmt = stmt.where(User.id != exclude_user_id)
    if exclude_email is not None:
        stmt = stmt.where(User.email != exclude_email)
    async with session_scope() as session:
        return int(await session.scalar(stmt) or 0)


async def list_users() -> list[dict]:
    stmt = select(User).order_by(User.created_at.asc())
    async with session_scope() as session:
        users = (await session.execute(stmt)).scalars().all()
    return [_row_to_user(u) for u in users]


async def list_active_sellers() -> list[dict]:
    """Quiénes pueden atender leads: admins y vendedores. El analista no
    aparece porque no abre chats ni citas, así que asignarle un lead lo
    dejaría sin atención."""
    stmt = (
        select(User.id, User.name, User.role)
        .where(User.is_active == true(), User.role.in_(_SELLER_ROLES))
        .order_by(User.name.asc())
    )
    async with session_scope() as session:
        rows = (await session.execute(stmt)).mappings().all()
    return [dict(row) for row in rows]


async def list_seller_names() -> tuple[str, ...]:
    """Nombres del equipo de ventas, también de cuentas desactivadas."""
    stmt = select(User.name).where(User.role.in_(_SELLER_ROLES)).distinct()
    async with session_scope() as session:
        return tuple((await session.scalars(stmt)).all())


async def list_call_agents(roles: Iterable[str]) -> list[dict]:
    """Activos, con ``can_handle_calls`` y con uno de ``roles`` (los que
    tienen ``calls.handle``, ver users_service.list_call_agents)."""
    stmt = (
        select(User.id, User.name, User.role)
        .where(User.is_active == true(), User.can_handle_calls == true(), User.role.in_(sorted(roles)))
        .order_by(User.name.asc())
    )
    async with session_scope() as session:
        rows = (await session.execute(stmt)).mappings().all()
    return [dict(row) for row in rows]


async def names_by_ids(user_ids: Iterable[int]) -> dict[int, str]:
    """Nombre de cada usuario pedido, incluidos los inactivos.

    Sirve para firmar cosas que pasaron (quién mandó un mensaje): la persona
    puede haber dejado el equipo y el historial igual tiene que decir quién
    fue. Por eso no filtra por ``is_active`` como ``list_active_sellers``."""
    wanted = {int(user_id) for user_id in user_ids if user_id is not None}
    if not wanted:
        return {}
    stmt = select(User.id, User.name).where(User.id.in_(wanted))
    async with session_scope() as session:
        rows = (await session.execute(stmt)).all()
    return {user_id: name for user_id, name in rows}


async def emails_by_ids(user_ids: Iterable[int]) -> dict[int, str]:
    """Correo de cada usuario pedido, incluidos los inactivos: identifica a la
    misma persona en otro sistema del negocio (el ERP), aunque acá ya no
    esté en el equipo."""
    wanted = {int(user_id) for user_id in user_ids if user_id is not None}
    if not wanted:
        return {}
    stmt = select(User.id, User.email).where(User.id.in_(wanted))
    async with session_scope() as session:
        rows = (await session.execute(stmt)).all()
    return {user_id: email for user_id, email in rows}


async def create_user(email: str, name: str, password_hash: str, role: str) -> dict:
    now = datetime.now(timezone.utc)
    stmt = insert(User).values(
        email=email,
        name=name,
        password_hash=password_hash,
        role=role,
        is_active=True,
        created_at=now,
        activated_at=now,
    )
    async with session_scope() as session:
        try:
            await session.execute(stmt)
            await session.flush()
        except IntegrityError:
            raise EmailAlreadyExistsError(email)

    user = await get_user_by_email(email)
    return _row_to_user(user)


async def count_active_admins(exclude_user_id: int | None = None) -> int:
    stmt = select(func.count(User.id)).where(User.role == "admin", User.is_active == true())
    if exclude_user_id is not None:
        stmt = stmt.where(User.id != exclude_user_id)
    async with session_scope() as session:
        return (await session.execute(stmt)).scalar_one()


async def update_user(user_id: int, values: dict) -> dict | None:
    """values puede traer 'email', 'role', 'is_active', 'phone' y/o
    'can_handle_calls'. Si el cambio dejaría sin ningún admin activo, se
    rechaza con LastAdminError antes de aplicarlo; un correo que ya usa otra
    cuenta, con EmailAlreadyExistsError.

    La regla de llamadas según el rol la aplica antes users_service.

    El correo solo cambia mientras la invitación sigue pendiente: es la
    identidad con la que esa persona entra, y cambiárselo a alguien que ya
    activó su cuenta permitiría pedir un restablecimiento a la dirección
    nueva y entrar en su nombre (UserAlreadyActiveError)."""
    demotes_or_deactivates = values.get("role") not in (None, "admin") or values.get("is_active") is False
    if demotes_or_deactivates:
        user = await get_user_by_id(user_id)
        if user is not None and user.role == "admin" and await count_active_admins(exclude_user_id=user_id) == 0:
            raise LastAdminError()

    if not values:
        user = await get_user_by_id(user_id)
        return _row_to_user(user) if user else None

    stmt = update(User).where(User.id == user_id).values(**values)
    if "email" in values:
        stmt = stmt.where(User.is_active == false(), User.activated_at.is_(None))
    async with session_scope() as session:
        try:
            result = await session.execute(stmt)
            await session.flush()
        except IntegrityError:
            raise EmailAlreadyExistsError(values.get("email"))
        if result.rowcount == 0:
            if "email" in values and await session.get(User, user_id) is not None:
                raise UserAlreadyActiveError()
            return None

    user = await get_user_by_id(user_id)
    return _row_to_user(user) if user else None


async def set_user_password(user_id: int, password_hash: str) -> bool:
    stmt = update(User).where(User.id == user_id).values(password_hash=password_hash)
    async with session_scope() as session:
        result = await session.execute(stmt)
        await session.flush()
        return result.rowcount > 0


async def seed_admin_if_needed(email: str, password_hash: str) -> None:
    """Crea el primer admin si la tabla users está vacía. No hace nada si ya
    existe algún usuario (aunque ADMIN_EMAIL/ADMIN_PASSWORD sigan en el .env)."""
    async with session_scope() as session:
        count = (await session.execute(select(func.count(User.id)))).scalar_one()
    if count > 0:
        return

    try:
        await create_user(email=email, name="Admin", password_hash=password_hash, role="admin")
    except EmailAlreadyExistsError:
        # Otro proceso lo sembró entre la cuenta y el alta.
        return


async def team_summary() -> dict:
    """Cuántas personas tiene el equipo (contando invitaciones pendientes, que
    son usuarios inactivos) y el primer admin activo.

    El checklist de primeros pasos da por invitado al equipo apenas hay
    alguien más que el admin que abrió la cuenta, y el paquete inicial firma
    sus plantillas y automatizaciones con ese primer admin."""
    async with session_scope() as session:
        total = (await session.execute(select(func.count(User.id)))).scalar_one()
        first_admin_id = (
            await session.execute(
                select(User.id)
                .where(User.role == "admin", User.is_active == true())
                .order_by(User.created_at.asc(), User.id.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
    return {"users": int(total), "first_admin_id": first_admin_id}


async def staff_phones(user_ids: Iterable[int]) -> dict[int, str]:
    """El WhatsApp de cada usuario activo pedido que lo tenga cargado: a
    quién le llega el aviso de cita al equipo."""
    wanted = {int(user_id) for user_id in user_ids}
    if not wanted:
        return {}
    stmt = select(User.id, User.phone).where(
        User.id.in_(wanted), User.is_active == true(), User.phone.is_not(None), User.phone != "",
    )
    async with session_scope() as session:
        rows = (await session.execute(stmt)).all()
    return {user_id: phone for user_id, phone in rows}
