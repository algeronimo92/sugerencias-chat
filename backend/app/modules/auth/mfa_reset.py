"""Restablecer la verificación en dos pasos de otra persona.

Es la salida para quien perdió el teléfono y los códigos de recuperación:
antes no había ninguna y ese administrador quedaba fuera hasta editar la base
a mano. La hace otro administrador del negocio o, si no hay otro, el operador
de plataforma; nunca la propia persona (para eso está ``disable_mfa``, que
pide un código).

Quitar el segundo factor de alguien es lo más delicado que se puede hacer
sobre su cuenta, así que siempre: cierra todas sus sesiones y dispositivos,
deja registro en el log con quién lo hizo y avisa por correo a los
administradores del negocio. Quien llama debe haber confirmado antes la
identidad del que lo pide (su contraseña y, si tiene, su propio código).
"""

import logging
from uuid import uuid4

from app.modules.auth.account_actions import try_send_operational_alert
from app.modules.auth.admin_totp import clear_mfa, users_with_mfa
from app.modules.auth.auth_service import invalidate_user_cache
from app.modules.auth.errors import MfaNotEnabledError
from app.modules.auth.session_service import revoke_all_for_user
from app.modules.auth.types import UserRole
from app.modules.auth.users_repository import get_user_by_id, list_users
from app.tenancy.context import get_current_tenant

logger = logging.getLogger(__name__)


class UserNotFoundError(Exception):
    pass


async def list_admins_with_mfa() -> list[dict]:
    """Administradores del negocio y si tienen el segundo factor activo."""
    with_mfa = await users_with_mfa()
    return [
        {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "is_active": user["is_active"],
            "mfa_enabled": user["id"] in with_mfa,
        }
        for user in await list_users()
        if user["role"] == UserRole.ADMIN
    ]


async def reset_user_mfa(user_id: int, *, actor: str, audit: str | None = None) -> dict:
    """Quita el segundo factor de ``user_id``. ``actor`` es quién lo hizo, tal
    como debe leerse en el aviso; ``audit`` es cómo queda en el log cuando no
    conviene mostrarle lo mismo al negocio (el correo de un operador).

    Devuelve ``{"notified": bool}``: si el aviso por correo salió. El
    restablecimiento no depende del correo (puede no estar configurado), pero
    quien lo hizo tiene que saber si le toca avisar por otro medio.
    """
    user = await get_user_by_id(user_id)
    if user is None:
        raise UserNotFoundError()
    if not await clear_mfa(user_id):
        raise MfaNotEnabledError()

    invalidate_user_cache(user_id)
    await revoke_all_for_user(user_id, include_devices=True)

    tenant = get_current_tenant()
    logger.warning(
        "Verificación en dos pasos restablecida: negocio=%s usuario=%s por=%s",
        tenant.schema_name if tenant else "public", user_id, audit or actor,
    )
    notified = await try_send_operational_alert(
        # Clave única por evento: la tabla de avisos conserva la clave de un
        # envío exitoso, y con una fija el segundo restablecimiento de la
        # misma persona no avisaría a nadie.
        event_key=f"mfa_reset:{user_id}:{uuid4().hex}",
        event_type="mfa_reset",
        subject=f"Se restableció la verificación en dos pasos de {user.name}",
        title="Verificación en dos pasos restablecida",
        message=(
            f"{actor} restableció la verificación en dos pasos de {user.name} ({user.email}).\n"
            "Esa cuenta ahora entra solo con su contraseña y se cerraron todas sus sesiones. "
            "Conviene que la vuelva a activar desde Acceso y seguridad.\n"
            "Si nadie del equipo pidió este cambio, cambien la contraseña de esa cuenta y revisen quién tiene acceso."
        ),
    )
    return {"notified": notified}
