"""Restablecer la verificación en dos pasos de otra persona.

Es lo más delicado que se le puede hacer a una cuenta ajena: después entra
solo con contraseña. Estas pruebas fijan lo que no puede aflojar: quien lo
hace reconfirma su identidad, nunca es sobre uno mismo, cierra las sesiones de
la otra persona y deja aviso; y tener el segundo factor activo manda sobre el
rol que la cuenta tenga hoy.
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.errors import Unauthorized
from app.modules.auth import admin_totp, mfa_reset, users_api, users_repository, users_service
from app.modules.auth import api as auth
from app.modules.auth.auth_service import get_current_user
from app.modules.auth.errors import MfaBlocksRoleChangeError, MfaNotEnabledError
from app.modules.auth.login_throttle import LoginThrottledError
from app.modules.auth.mfa_reset import UserNotFoundError
from app.modules.platform import api as platform
from app.modules.platform.platform_auth import get_current_platform_user
from app.modules.platform.platform_organizations import OrganizationNotFoundError
from tests.conftest import patch_session_scope
from tests.permission_fakes import use_role_matrix

ADMIN = SimpleNamespace(id=1, email="admin@example.com", name="Ana", role="admin", is_active=True, password_hash="hash")
TARGET = SimpleNamespace(id=2, email="otra@example.com", name="Berta", role="admin", is_active=True)
ORG = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")


# ── Borrado del segundo factor ───────────────────────────────────────────────


class _Session:
    def __init__(self, row):
        self.row = row
        self.statements = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def scalar(self, _query):
        return self.row

    async def execute(self, statement):
        self.statements.append(statement)


async def test_clearing_removes_the_factor_and_its_recovery_codes(monkeypatch):
    session = _Session(SimpleNamespace(enabled_at=datetime.now(timezone.utc), secret_ciphertext="x"))
    patch_session_scope(monkeypatch, admin_totp, lambda: lambda: session)

    assert await admin_totp.clear_mfa(2) is True
    assert sorted(statement.table.name for statement in session.statements) == [
        "admin_totp", "admin_totp_recovery_codes",
    ]


@pytest.mark.parametrize("row", [None, SimpleNamespace(enabled_at=None, secret_ciphertext=None)])
async def test_clearing_reports_when_there_was_nothing_active(monkeypatch, row):
    # Una configuración a medias (sin confirmar) no es un 2FA activo.
    session = _Session(row)
    patch_session_scope(monkeypatch, admin_totp, lambda: lambda: session)

    assert await admin_totp.clear_mfa(2) is False
    assert session.statements == []


# ── Caso de uso ──────────────────────────────────────────────────────────────


@pytest.fixture
def reset_deps(monkeypatch):
    deps = SimpleNamespace(
        clear=AsyncMock(return_value=True),
        revoke=AsyncMock(),
        alert=AsyncMock(return_value=True),
        invalidated=[],
    )
    monkeypatch.setattr(mfa_reset, "get_user_by_id", AsyncMock(return_value=TARGET))
    monkeypatch.setattr(mfa_reset, "clear_mfa", deps.clear)
    monkeypatch.setattr(mfa_reset, "revoke_all_for_user", deps.revoke)
    monkeypatch.setattr(mfa_reset, "try_send_operational_alert", deps.alert)
    monkeypatch.setattr(mfa_reset, "invalidate_user_cache", deps.invalidated.append)
    return deps


async def test_a_reset_closes_every_session_and_tells_the_admins_who_did_it(reset_deps):
    result = await mfa_reset.reset_user_mfa(2, actor="Ana (admin@example.com)")

    assert result == {"notified": True}
    reset_deps.revoke.assert_awaited_once_with(2, include_devices=True)
    assert reset_deps.invalidated == [2]
    notice = reset_deps.alert.await_args.kwargs
    assert "Ana (admin@example.com)" in notice["message"]
    assert "Berta (otra@example.com)" in notice["message"]


async def test_every_reset_notifies_even_the_second_one_for_the_same_person(reset_deps):
    # La tabla de avisos conserva la clave de un envío exitoso: con una clave
    # fija por usuario, el segundo restablecimiento no avisaría a nadie.
    await mfa_reset.reset_user_mfa(2, actor="Ana")
    await mfa_reset.reset_user_mfa(2, actor="Ana")

    first, second = (call.kwargs["event_key"] for call in reset_deps.alert.await_args_list)
    assert first != second


async def test_a_reset_still_happens_when_the_notice_cannot_be_sent(reset_deps):
    # Sin correo configurado el aviso no sale; quien lo hizo tiene que saberlo.
    reset_deps.alert.return_value = False

    assert await mfa_reset.reset_user_mfa(2, actor="Ana") == {"notified": False}
    reset_deps.revoke.assert_awaited_once()


async def test_the_operator_email_stays_in_the_log_not_in_the_notice(reset_deps, monkeypatch):
    # Se mira lo que el módulo manda a registrar, no `caplog`: en la suite
    # contra PostgreSQL alembic ya reconfiguró el registro y `caplog` llega
    # vacío (así falló migrations-check con esta prueba).
    logged: list[str] = []
    monkeypatch.setattr(mfa_reset.logger, "warning", lambda message, *args: logged.append(message % args))

    await mfa_reset.reset_user_mfa(2, actor="El equipo de soporte", audit="operador de plataforma op@plataforma.com")

    [line] = logged
    assert "op@plataforma.com" in line
    assert "op@plataforma.com" not in reset_deps.alert.await_args.kwargs["message"]


async def test_nothing_is_closed_or_announced_when_the_account_has_no_second_factor(reset_deps):
    reset_deps.clear.return_value = False

    with pytest.raises(MfaNotEnabledError):
        await mfa_reset.reset_user_mfa(2, actor="Ana")
    reset_deps.revoke.assert_not_awaited()
    reset_deps.alert.assert_not_awaited()


async def test_an_unknown_user_is_reported_before_touching_anything(reset_deps, monkeypatch):
    monkeypatch.setattr(mfa_reset, "get_user_by_id", AsyncMock(return_value=None))

    with pytest.raises(UserNotFoundError):
        await mfa_reset.reset_user_mfa(99, actor="Ana")
    reset_deps.clear.assert_not_awaited()


async def test_the_platform_sees_only_admins_and_whether_they_have_the_factor(monkeypatch):
    monkeypatch.setattr(mfa_reset, "users_with_mfa", AsyncMock(return_value={2}))
    monkeypatch.setattr(mfa_reset, "list_users", AsyncMock(return_value=[
        {"id": 1, "name": "Ana", "email": "a@x.com", "role": "admin", "is_active": True},
        {"id": 2, "name": "Berta", "email": "b@x.com", "role": "admin", "is_active": True},
        {"id": 3, "name": "Caro", "email": "c@x.com", "role": "vendedor", "is_active": True},
    ]))

    admins = await mfa_reset.list_admins_with_mfa()

    assert [(admin["id"], admin["mfa_enabled"]) for admin in admins] == [(1, False), (2, True)]


# ── Ruta del negocio: POST /api/users/{id}/reset-mfa ─────────────────────────


@pytest.fixture
def users(monkeypatch):
    use_role_matrix(monkeypatch)
    deps = SimpleNamespace(
        reset=AsyncMock(return_value={"notified": True}),
        reserve=AsyncMock(),
        password_ok=True,
        actor_mfa=False,
        verify_mfa=AsyncMock(return_value=True),
    )

    async def verify_password(*_args):
        return deps.password_ok

    async def mfa_status(_user_id):
        return {"enabled": deps.actor_mfa, "recovery_codes_remaining": 0}

    monkeypatch.setattr(users_api, "reset_user_mfa", deps.reset)
    monkeypatch.setattr(users_api, "reserve_login_attempt", deps.reserve)
    monkeypatch.setattr(users_api, "clear_account_attempts", AsyncMock())
    monkeypatch.setattr(users_api, "verify_password", verify_password)
    monkeypatch.setattr(users_api, "mfa_status", mfa_status)
    monkeypatch.setattr(users_api, "verify_mfa", deps.verify_mfa)
    app = FastAPI()
    app.include_router(users_api.router)
    app.dependency_overrides[get_current_user] = lambda: ADMIN
    deps.client = TestClient(app)
    return deps


def test_another_admin_resets_it_after_confirming_their_password(users):
    response = users.client.post("/api/users/2/reset-mfa", json={"current_password": "secreta"})

    assert response.status_code == 200
    assert response.json() == {"notified": True}
    users.reset.assert_awaited_once_with(2, actor="Ana (admin@example.com)")
    # El intento se reserva antes de comprobar la contraseña.
    assert users.reserve.await_args.kwargs == {"scope": "mfa_reset"}


def test_a_wrong_password_resets_nothing_and_keeps_the_session(users):
    users.password_ok = False

    response = users.client.post("/api/users/2/reset-mfa", json={"current_password": "mala"})

    # 400 y no 401: el interceptor del frontend trata un 401 como sesión vencida.
    assert response.status_code == 400
    users.reset.assert_not_awaited()


@pytest.mark.parametrize("body", [
    {"current_password": "secreta"},
    {"current_password": "secreta", "code": "000000"},
])
def test_an_actor_with_their_own_second_factor_must_pass_it_too(users, body):
    users.actor_mfa = True
    users.verify_mfa.return_value = False

    response = users.client.post("/api/users/2/reset-mfa", json=body)

    assert response.status_code == 400
    users.reset.assert_not_awaited()


def test_an_actor_with_their_own_second_factor_passes_with_a_valid_code(users):
    users.actor_mfa = True

    response = users.client.post("/api/users/2/reset-mfa", json={"current_password": "secreta", "code": "123456"})

    assert response.status_code == 200
    users.verify_mfa.assert_awaited_once_with(1, "123456")


def test_nobody_resets_their_own_second_factor_this_way(users):
    # Para la propia cuenta está "Desactivar 2FA", que pide un código.
    response = users.client.post("/api/users/1/reset-mfa", json={"current_password": "secreta"})

    assert response.status_code == 400
    users.reset.assert_not_awaited()
    users.reserve.assert_not_awaited()


def test_too_many_attempts_are_cut_before_checking_the_password(users):
    users.reserve.side_effect = LoginThrottledError(120)

    response = users.client.post("/api/users/2/reset-mfa", json={"current_password": "secreta"})

    assert response.status_code == 429
    assert response.headers["Retry-After"] == "120"
    users.reset.assert_not_awaited()


@pytest.mark.parametrize(("error", "status"), [(MfaNotEnabledError(), 409), (UserNotFoundError(), 404)])
def test_reset_errors_are_told_apart(users, error, status):
    users.reset.side_effect = error

    assert users.client.post("/api/users/2/reset-mfa", json={"current_password": "secreta"}).status_code == status


# ── El segundo factor manda sobre el rol ─────────────────────────────────────


async def test_the_role_of_someone_with_the_factor_cannot_be_lowered(monkeypatch):
    use_role_matrix(monkeypatch)
    monkeypatch.setattr(users_service, "users_with_mfa", AsyncMock(return_value={7}))
    monkeypatch.setattr(users_repository, "update_user", AsyncMock(side_effect=AssertionError("no debe guardar")))

    with pytest.raises(MfaBlocksRoleChangeError):
        await users_service.update_user(7, {"role": "vendedor"})


async def test_other_changes_to_someone_with_the_factor_still_go_through(monkeypatch):
    use_role_matrix(monkeypatch)
    monkeypatch.setattr(users_service, "users_with_mfa", AsyncMock(return_value={7}))
    monkeypatch.setattr(users_repository, "update_user", AsyncMock(return_value={"id": 7, "role": "admin"}))

    updated = await users_service.update_user(7, {"role": "admin", "phone": "51999888777"})

    assert updated["mfa_enabled"] is True


def test_the_blocked_role_change_explains_what_to_do(monkeypatch):
    use_role_matrix(monkeypatch)
    monkeypatch.setattr(users_api, "update_user", AsyncMock(side_effect=MfaBlocksRoleChangeError()))
    monkeypatch.setattr(users_api, "calls_enabled", AsyncMock(return_value=False))
    app = FastAPI()
    app.include_router(users_api.router)
    app.dependency_overrides[get_current_user] = lambda: ADMIN

    response = TestClient(app).patch("/api/users/2", json={"role": "vendedor"})

    assert response.status_code == 409
    assert "Restablécela" in response.json()["detail"]


async def test_the_user_list_marks_who_has_the_factor(monkeypatch):
    monkeypatch.setattr(users_service, "users_with_mfa", AsyncMock(return_value={2}))
    monkeypatch.setattr(users_repository, "list_users", AsyncMock(return_value=[{"id": 1}, {"id": 2}]))

    assert await users_service.list_users() == [
        {"id": 1, "mfa_enabled": False},
        {"id": 2, "mfa_enabled": True},
    ]


@pytest.fixture
def login(monkeypatch):
    """Una cuenta que ya no es administradora pero conserva su 2FA activo."""
    use_role_matrix(monkeypatch)
    user = SimpleNamespace(id=7, email="v@example.com", name="Vendedora", role="vendedor", is_active=True, password_hash="hash")

    async def accept(*_args):
        return True

    monkeypatch.setattr(auth, "reserve_login_attempt", AsyncMock())
    monkeypatch.setattr(auth, "clear_account_attempts", AsyncMock())
    monkeypatch.setattr(auth, "mfa_status", AsyncMock(return_value={"enabled": True, "recovery_codes_remaining": 8}))
    monkeypatch.setattr(auth, "get_user_by_email", AsyncMock(return_value=user))
    monkeypatch.setattr(auth, "verify_password", accept)
    create = AsyncMock()
    monkeypatch.setattr(auth, "create_session", create)
    app = FastAPI()
    app.include_router(auth.router)
    return SimpleNamespace(client=TestClient(app), user=user, create=create)


def test_login_asks_for_the_code_whatever_the_role_is_today(login):
    response = login.client.post("/api/auth/login", json={"email": login.user.email, "password": "secreta"})

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "mfa_required"
    login.create.assert_not_awaited()


def test_the_pin_does_not_skip_the_code_whatever_the_role_is_today(login, monkeypatch):
    trusted = SimpleNamespace(device_id="d", token="t", expires_at=datetime.now(timezone.utc))
    monkeypatch.setattr(auth, "authenticate_pin", AsyncMock(return_value=(login.user, trusted)))

    response = login.client.post("/api/auth/pin/login", json={"pin": "1234"})

    assert response.status_code == 403
    login.create.assert_not_awaited()


# ── Ruta de plataforma ───────────────────────────────────────────────────────


@pytest.fixture
def panel(monkeypatch):
    operator = SimpleNamespace(id=1, email="op@plataforma.com", password_hash="hash")
    deps = SimpleNamespace(
        reset=AsyncMock(return_value={"notified": False}),
        reserve=AsyncMock(),
        password_ok=True,
    )

    async def operator_password_is_valid(_user, _password):
        return deps.password_ok

    monkeypatch.setattr(platform, "reset_organization_admin_mfa", deps.reset)
    monkeypatch.setattr(platform, "reserve_login_attempt", deps.reserve)
    monkeypatch.setattr(platform, "clear_account_attempts", AsyncMock())
    monkeypatch.setattr(platform, "operator_password_is_valid", operator_password_is_valid)
    monkeypatch.setattr(platform, "organization_admins", AsyncMock(return_value=[
        {"id": 2, "name": "Berta", "email": "b@x.com", "is_active": True, "mfa_enabled": True},
    ]))
    app = FastAPI()
    app.include_router(platform.router)
    deps.app = app
    deps.client = TestClient(app)
    deps.sign_in = lambda: app.dependency_overrides.__setitem__(get_current_platform_user, lambda: operator)
    return deps


def test_the_operator_resets_it_after_confirming_their_password(panel):
    panel.sign_in()

    response = panel.client.post(f"/api/platform/organizations/{ORG}/admins/2/reset-mfa", json={"current_password": "secreta"})

    assert response.status_code == 200
    assert response.json() == {"notified": False}
    panel.reset.assert_awaited_once_with(
        ORG, 2, actor="El equipo de soporte", audit="operador de plataforma op@plataforma.com",
    )
    assert panel.reserve.await_args.kwargs == {"scope": "platform_mfa_reset"}


def test_an_open_panel_session_is_not_enough_without_the_password(panel):
    panel.sign_in()
    panel.password_ok = False

    response = panel.client.post(f"/api/platform/organizations/{ORG}/admins/2/reset-mfa", json={"current_password": "mala"})

    assert response.status_code == 400
    panel.reset.assert_not_awaited()


def test_the_platform_reset_needs_a_panel_session(panel, monkeypatch):
    from app.modules.platform import platform_auth

    monkeypatch.setattr(platform_auth, "resolve_platform_session", AsyncMock(return_value=None))

    with pytest.raises(Unauthorized):
        panel.client.post(f"/api/platform/organizations/{ORG}/admins/2/reset-mfa", json={"current_password": "secreta"})
    panel.reset.assert_not_awaited()
    panel.reserve.assert_not_awaited()


@pytest.mark.parametrize(("error", "status"), [
    (MfaNotEnabledError(), 409), (UserNotFoundError(), 404), (OrganizationNotFoundError(), 404),
])
def test_platform_reset_errors_are_told_apart(panel, error, status):
    panel.sign_in()
    panel.reset.side_effect = error

    response = panel.client.post(f"/api/platform/organizations/{ORG}/admins/2/reset-mfa", json={"current_password": "secreta"})

    assert response.status_code == status


def test_the_panel_lists_the_admins_of_a_business(panel):
    panel.sign_in()

    response = panel.client.get(f"/api/platform/organizations/{ORG}/admins")

    assert response.status_code == 200
    assert response.json()[0]["mfa_enabled"] is True
