"""Domain HTTP contracts."""

from datetime import datetime
from pydantic import BaseModel, Field, field_validator
from app.modules.auth.types import AccountActionPurpose, SessionAuthMethod, UserRole

class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=1024)
    remember_device: bool = True
    mfa_code: str | None = Field(default=None, max_length=32)

class PinLoginRequest(BaseModel):
    pin: str

class PinSetupRequest(BaseModel):
    pin: str
    current_password: str

class MfaStartRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)

class MfaCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=32)

class MfaDisableRequest(MfaCodeRequest):
    current_password: str = Field(min_length=1, max_length=1024)

class UserOut(BaseModel):
    id: int
    email: str
    name: str
    role: UserRole
    # Le suenan las llamadas de WhatsApp: la app monta el timbre solo para ellos.
    can_handle_calls: bool = False
    # Los de su rol hoy (``app/modules/auth/permissions.py``). La app decide
    # qué mostrar con esto; el backend igual los exige en cada ruta.
    permissions: list[str] = []
    # Paquete del negocio y las funciones que trae
    # (``app/modules/platform/plans.py``). Igual que los permisos: la app
    # esconde con esto y el backend igual lo exige.
    plan: str | None = None
    features: list[str] = []
    max_seats: int | None = None
    max_active_automations: int | None = None


class RoleItem(BaseModel):
    key: UserRole
    name: str
    # ``admin`` no se edita: tiene todos los permisos.
    editable: bool
    permissions: list[str]
    active_users: int


class PermissionItem(BaseModel):
    key: str
    group: str
    label: str
    # No se puede dar a un rol que no sea admin.
    admin_only: bool


class RolesOut(BaseModel):
    roles: list[RoleItem]
    permissions: list[PermissionItem]


class RolePermissionsUpdate(BaseModel):
    permissions: list[str] = Field(max_length=200)


class DbSystemPrivileges(BaseModel):
    """Atributos del rol en PostgreSQL y lo que puede hacer con el schema."""
    superuser: bool
    create_db: bool
    create_role: bool
    login: bool
    bypass_rls: bool
    schema_usage: bool
    # Crear objetos (DDL) en el schema del negocio: debe ser siempre falso.
    schema_create: bool


class DbObjectPrivileges(BaseModel):
    # "tabla" o "tabla.columna".
    object: str
    privileges: list[str]


class DbRolePrivileges(BaseModel):
    db_role: str
    system: DbSystemPrivileges
    objects: list[DbObjectPrivileges]


class DbPrivilegesOut(BaseModel):
    # Si las peticiones de este proceso corren hoy con SET LOCAL ROLE.
    enforcement_active: bool
    # Si el usuario de la base puede crear los roles de un negocio. Sin
    # CREATEROLE, scripts.migrate avisa y el negocio queda sin roles: la
    # pantalla tiene que decir eso y no "corre las migraciones".
    can_create_roles: bool
    roles: list[DbRolePrivileges]

class PinStatusOut(BaseModel):
    available: bool
    user_name: str | None = None
    masked_email: str | None = None
    device_name: str | None = None
    locked_seconds: int = 0

class SessionOut(BaseModel):
    id: str
    device_name: str
    auth_method: SessionAuthMethod
    current: bool
    created_at: datetime
    last_used_at: datetime
    absolute_expires_at: datetime

class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)

class CompleteActionRequest(BaseModel):
    token: str = Field(min_length=32, max_length=256)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("password")
    @classmethod
    def password_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("La contraseña no puede estar vacía")
        return value

class ActionTokenOut(BaseModel):
    purpose: AccountActionPurpose
    email: str
    name: str



class UserItem(BaseModel):
    id: int
    email: str
    name: str
    role: UserRole
    is_active: bool
    # Nunca activó su cuenta: el correo se puede corregir y la invitación
    # reenviar o copiar. Un desactivado (entró alguna vez) no es pendiente.
    invitation_pending: bool
    # WhatsApp para el aviso de cita al equipo; nulo si no lo cargaron.
    phone: str | None = None
    # Le suenan las llamadas de WhatsApp del negocio y puede llamar a clientes.
    can_handle_calls: bool = False
    # Tiene la verificación en dos pasos activa: otro administrador se la
    # puede restablecer si perdió el teléfono y los códigos.
    mfa_enabled: bool = False

class CreateUserRequest(BaseModel):
    email: str
    name: str
    role: str = "vendedor"

class UpdateUserRequest(BaseModel):
    email: str | None = Field(default=None, min_length=3, max_length=254)
    role: str | None = None
    is_active: bool | None = None
    # Vacío lo borra.
    phone: str | None = Field(default=None, max_length=30)
    can_handle_calls: bool | None = None

class InvitationLinkOut(BaseModel):
    url: str
    expires_at: datetime

class MfaStatusOut(BaseModel):
    enabled: bool
    recovery_codes_remaining: int


class MfaEnrollmentOut(BaseModel):
    secret: str
    otpauth_uri: str


class RecoveryCodesOut(BaseModel):
    recovery_codes: list[str]


class MfaResetRequest(BaseModel):
    """Quien restablece el 2FA de otra persona confirma que es quien dice ser."""

    current_password: str = Field(min_length=1, max_length=1024)
    # Solo si quien lo hace tiene su propio 2FA activo.
    code: str | None = Field(default=None, max_length=32)


class MfaResetOut(BaseModel):
    # Si el aviso por correo a los administradores salió. Con el correo sin
    # configurar el restablecimiento igual se hace y esto llega en falso.
    notified: bool
