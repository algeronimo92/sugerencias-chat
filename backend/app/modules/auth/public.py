"""Dependencias de identidad compartidas con otros módulos.

``User`` es el usuario autenticado que entregan ``get_current_user`` y
``require_permission``: las rutas de otros módulos lo usan para anotar la
dependencia sin tocar el modelo de auth.
"""

from app.db.models.auth import User

from app.modules.auth.auth_service import (
    cookie_is_secure,
    get_current_user,
    hash_password,
    hash_password_async,
    require_permission,
    verify_password,
)
from app.modules.auth.permissions import Permission, can
from app.db.privileges import BusinessLoginError
from app.modules.auth.roles_service import business_db_access, reset_business_login, roles_with_permission, set_role_permission, sync_db_privileges
from app.modules.auth.login_throttle import (
    LoginThrottledError,
    clear_account_attempts,
    reserve_login_attempt,
)
from app.modules.auth.users_repository import list_active_sellers, team_summary
from app.modules.auth.users_repository import names_by_ids as user_names
from app.modules.auth.account_actions import try_send_operational_alert
from app.modules.auth.errors import MfaNotEnabledError
from app.modules.auth.mfa_reset import UserNotFoundError, list_admins_with_mfa, reset_user_mfa
