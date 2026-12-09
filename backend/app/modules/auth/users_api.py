import re

from app.modules.auth.schemas import InvitationLinkOut, MfaResetOut, MfaResetRequest, UserItem, CreateUserRequest, UpdateUserRequest
from fastapi import APIRouter, Depends, HTTPException, Request

from app.db.models.auth import User
from app.modules.auth.account_actions import (
    InvalidActionTokenError,
    invite_user,
    issue_invitation_link,
    request_password_reset,
    revoke_pending_invitations,
)
from app.modules.auth.admin_totp import mfa_status, verify_mfa
from app.modules.auth.auth_service import invalidate_user_cache, require_permission, verify_password
from app.modules.auth.login_throttle import LoginThrottledError, clear_account_attempts, reserve_login_attempt
from app.modules.auth.mfa_reset import UserNotFoundError, reset_user_mfa
from app.modules.auth.permissions import Permission
from app.modules.auth.errors import (
    AnalystCannotHandleCallsError,
    LastCallAgentError,
    MfaBlocksRoleChangeError,
    MfaNotEnabledError,
    UserAlreadyActiveError,
)
from app.modules.auth.users_service import (
    ensure_seat_for_invite,
    EmailAlreadyExistsError,
    LastAdminError,
    get_user_by_id,
    list_call_agents,
    list_users,
    role_handles_calls,
    update_user,
)
from app.integrations.email_service import EmailDeliveryError, EmailNotConfiguredError
from app.modules.auth.session_service import revoke_all_for_user
from app.modules.auth.types import UserRole
from app.core.phone_utils import PhoneValidationError, normalize_phone
from app.modules.platform.public import calls_enabled, effective_country_code

require_users_manage = require_permission(Permission.USERS_MANAGE)

router = APIRouter(prefix="/api/users", tags=["users"], dependencies=[Depends(require_users_manage)])

# Un correo con forma de correo: lo que importa es no guardar algo a lo que
# nunca llegará una invitación ni un restablecimiento.
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


async def _normalized_phone(raw: str | None) -> str | None:
    """El WhatsApp del usuario como lo identifica Meta (E.164 sin "+"); vacío
    lo borra. Sin código de país se asume el del negocio."""
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return normalize_phone(raw, await effective_country_code())
    except PhoneValidationError as exc:
        raise HTTPException(status_code=400, detail="El teléfono no es válido") from exc


async def _keep_someone_answering(user_id: int, values: dict) -> None:
    """Quitarle el permiso, desactivar o pasar a un rol sin ``calls.handle`` a
    la última persona que atiende, con las llamadas activas, se rechaza."""
    leaves = (
        values.get("can_handle_calls") is False
        or values.get("is_active") is False
        or (values.get("role") is not None and not await role_handles_calls(values["role"]))
    )
    if not leaves or not await calls_enabled():
        return
    agents = [agent["id"] for agent in await list_call_agents()]
    if agents == [user_id]:
        raise LastCallAgentError()


@router.get("", response_model=list[UserItem])
async def get_users():
    return await list_users()


@router.post("", response_model=UserItem, status_code=201)
async def add_user(body: CreateUserRequest):
    if body.role not in UserRole:
        raise HTTPException(status_code=400, detail="Rol inválido")
    if not body.email.strip() or not body.name.strip():
        raise HTTPException(status_code=400, detail="Nombre y correo son obligatorios")

    # Antes de mandar el correo: no se invita a alguien que no va a poder entrar.
    await ensure_seat_for_invite(body.email.strip().lower(), body.role)
    try:
        user = await invite_user(
            email=body.email.strip().lower(),
            name=body.name.strip(),
            role=body.role,
        )
        invalidate_user_cache(user["id"])
        return user
    except EmailAlreadyExistsError:
        raise HTTPException(status_code=409, detail="Ya existe un usuario con ese email")
    except EmailNotConfiguredError:
        raise HTTPException(
            status_code=503,
            detail="No se pudo enviar la invitación. Revisa la configuración de correo.",
        )
    except EmailDeliveryError as exc:
        # El motivo es un texto fijo de email_service, nunca la respuesta
        # del servidor SMTP: sirve para corregir el correo en Integraciones.
        raise HTTPException(
            status_code=503,
            detail=f"No se pudo enviar la invitación. Revisa la configuración de correo: {exc}",
        )


@router.patch("/{user_id}", response_model=UserItem)
async def patch_user(user_id: int, body: UpdateUserRequest, current: User = Depends(require_users_manage)):
    if body.role is not None and body.role not in UserRole:
        raise HTTPException(status_code=400, detail="Rol inválido")

    if user_id == current.id and (body.role not in (None, UserRole.ADMIN) or body.is_active is False):
        raise HTTPException(status_code=400, detail="No puedes quitarte a ti mismo el acceso de administrador")

    values = body.model_dump(exclude_unset=True)
    if "email" in values:
        values["email"] = (values["email"] or "").strip().lower()
        if not EMAIL_RE.match(values["email"]):
            raise HTTPException(status_code=400, detail="El correo no es válido")
    if "phone" in values:
        values["phone"] = await _normalized_phone(values["phone"])
    if values.get("can_handle_calls") is None:
        # Un null explícito no es "quitar el permiso": la columna no lo admite.
        values.pop("can_handle_calls", None)
    try:
        await _keep_someone_answering(user_id, values)
        user = await update_user(user_id, values)
    except LastAdminError:
        raise HTTPException(status_code=400, detail="No puedes dejar la cuenta sin ningún administrador activo")
    except EmailAlreadyExistsError:
        raise HTTPException(status_code=409, detail="Ya existe un usuario con ese email")
    except UserAlreadyActiveError:
        raise HTTPException(
            status_code=409,
            detail="El correo solo se puede cambiar mientras la invitación está pendiente",
        )
    except LastCallAgentError:
        raise HTTPException(
            status_code=409,
            detail="Es la única persona que atiende llamadas. Elige a otra o desactiva las llamadas en Integraciones.",
        )
    except AnalystCannotHandleCallsError:
        raise HTTPException(status_code=400, detail="Ese rol no tiene permiso para atender llamadas")
    except MfaBlocksRoleChangeError:
        raise HTTPException(
            status_code=409,
            detail="Tiene la verificación en dos pasos activa. Restablécela antes de cambiarle el rol.",
        )

    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    invalidate_user_cache(user_id)
    if body.is_active is False:
        await revoke_all_for_user(user_id, include_devices=True)
    if "email" in values:
        # La invitación fue al correo anterior; la nueva se pide desde el panel.
        await revoke_pending_invitations(user_id)
    return user


@router.post("/{user_id}/send-password-reset", status_code=202)
async def send_password_reset(user_id: int):
    user = await get_user_by_id(user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    await request_password_reset(user.email)
    return {"status": "ok"}


@router.post("/{user_id}/reset-mfa", response_model=MfaResetOut)
async def reset_mfa(user_id: int, body: MfaResetRequest, request: Request, current: User = Depends(require_users_manage)):
    """Quita el segundo factor de otra persona que perdió el teléfono y los
    códigos. Quien lo hace confirma su contraseña (y su propio código si tiene
    2FA): con una sesión abierta ajena no alcanza para dejar una cuenta de
    administrador entrando solo con contraseña."""
    if user_id == current.id:
        raise HTTPException(
            status_code=400,
            detail="Tu propia verificación en dos pasos se desactiva desde Acceso y seguridad",
        )
    email = current.email.strip().lower()
    try:
        await reserve_login_attempt(
            email, request.client.host if request.client else "unknown", scope="mfa_reset"
        )
    except LoginThrottledError as exc:
        raise HTTPException(
            status_code=429,
            detail="Demasiados intentos. Espera antes de volver a probar.",
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    # 400 y no 401: la sesión sigue siendo válida y el interceptor global
    # trata un 401 como sesión vencida.
    if not await verify_password(body.current_password, current.password_hash):
        raise HTTPException(status_code=400, detail="La contraseña actual es incorrecta")
    if (await mfa_status(current.id))["enabled"] and not (
        body.code and await verify_mfa(current.id, body.code)
    ):
        raise HTTPException(status_code=400, detail="Ingresa un código válido de tu app de autenticación")
    await clear_account_attempts(email, scope="mfa_reset")
    try:
        return await reset_user_mfa(user_id, actor=f"{current.name} ({current.email})")
    except UserNotFoundError:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    except MfaNotEnabledError:
        raise HTTPException(status_code=409, detail="Esa cuenta no tiene la verificación en dos pasos activa")


@router.post("/{user_id}/resend-invitation", response_model=UserItem)
async def resend_invitation(user_id: int):
    user = await get_user_by_id(user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if not user.invitation_pending:
        raise HTTPException(status_code=409, detail="El usuario ya activó su cuenta")
    try:
        return await invite_user(email=user.email, name=user.name, role=user.role)
    except EmailNotConfiguredError:
        raise HTTPException(
            status_code=503,
            detail="No se pudo reenviar la invitación. Revisa la configuración de correo.",
        )
    except EmailDeliveryError as exc:
        # El motivo es un texto fijo de email_service, nunca la respuesta
        # del servidor SMTP: sirve para corregir el correo en Integraciones.
        raise HTTPException(
            status_code=503,
            detail=f"No se pudo reenviar la invitación. Revisa la configuración de correo: {exc}",
        )


@router.post("/{user_id}/invitation-link", response_model=InvitationLinkOut)
async def create_invitation_link(user_id: int):
    """Para cuando el correo no llega: el admin copia el enlace y lo pasa por
    otro canal. Cada pedido reemplaza al enlace anterior."""
    try:
        return await issue_invitation_link(user_id)
    except InvalidActionTokenError:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    except UserAlreadyActiveError:
        raise HTTPException(status_code=409, detail="El usuario ya activó su cuenta")
    except EmailNotConfiguredError:
        raise HTTPException(
            status_code=503,
            detail="No se pudo armar el enlace: falta la URL pública de la aplicación.",
        )
