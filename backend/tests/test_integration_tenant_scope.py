"""Las llamadas de n8n eligen negocio solo con el contexto firmado de su job.

Antes `/api/media/upload` (y los webhooks) tomaban el negocio de
`X-Meta-Phone-Number-Id`: con el token compartido filtrado y un phone_number_id
—visible en la consola de Meta— se escribía en cualquier negocio (auditoría 11,
S1). Estos tests usan la app real para cubrir el cableado de `bootstrap.py`, que
es donde se decide qué dependencia protege cada router.
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.core.config import settings
from app.modules.ai import ai_job_tokens
from app.modules.media import api as media_api
from app.modules.platform import public as platform_public
from app.tenancy.context import TenantContext, get_current_tenant

SHARED_TOKEN = "token-compartido-de-n8n"
BODY = {"content_type": "image/png", "data_base64": "aGVsbG8="}


@pytest.fixture
def client(monkeypatch):
    from app.bootstrap import app

    monkeypatch.setattr(platform_public, "platform_setting", AsyncMock(return_value=SHARED_TOKEN))
    monkeypatch.setattr(settings, "ai_job_signing_secret", "clave-de-firma-de-jobs")
    return TestClient(app)


@pytest.fixture
def saved(monkeypatch):
    seen = MagicMock()

    def fake_save(content_type, data_base64):
        seen(get_current_tenant())
        return "/media/archivo.png"

    monkeypatch.setattr(media_api, "save_media_file", fake_save)
    return seen


def _signed(organization_id) -> str:
    return ai_job_tokens.issue_ai_job_token(
        organization_id,
        str(uuid4()),
        "analyst",
        datetime.now(timezone.utc) + timedelta(minutes=5),
    )


def test_media_upload_ignores_a_business_chosen_by_header(client, saved) -> None:
    response = client.post(
        "/api/media/upload",
        json=BODY,
        headers={"Authorization": f"Bearer {SHARED_TOKEN}", "X-Meta-Phone-Number-Id": "PHONE_1"},
    )

    assert response.status_code == 422
    saved.assert_not_called()


def test_media_upload_rejects_a_forged_context(client, saved) -> None:
    forged = _signed(uuid4()).rsplit(".", 1)[0] + ".firma-inventada"

    response = client.post(
        "/api/media/upload",
        json=BODY,
        headers={"Authorization": f"Bearer {SHARED_TOKEN}", "X-Tenant-Context": forged},
    )

    assert response.status_code == 401
    saved.assert_not_called()


def test_media_upload_saves_into_the_business_of_the_signed_job(client, saved, monkeypatch) -> None:
    organization_id = uuid4()
    tenant = TenantContext(organization_id=organization_id, schema_name=f"tenant_{organization_id.hex}", hostname="clinica.cliniventas.com")
    resolve = AsyncMock(return_value=tenant)
    monkeypatch.setattr(ai_job_tokens, "resolve_tenant_by_organization_id", resolve)

    response = client.post(
        "/api/media/upload",
        json=BODY,
        headers={"Authorization": f"Bearer {SHARED_TOKEN}", "X-Tenant-Context": _signed(organization_id)},
    )

    assert response.status_code == 200, response.text
    assert response.json() == {"media_url": "/media/archivo.png"}
    resolve.assert_awaited_once_with(organization_id)
    saved.assert_called_once_with(tenant)


def test_media_upload_still_needs_the_shared_token(client, saved) -> None:
    response = client.post(
        "/api/media/upload",
        json=BODY,
        headers={"X-Tenant-Context": _signed(uuid4())},
    )

    assert response.status_code == 401
    saved.assert_not_called()


def test_no_route_lets_the_caller_pick_the_business_by_meta_header() -> None:
    from app.bootstrap import app

    def header_names(dependant):
        for param in dependant.header_params:
            yield (param.alias or param.name).lower()
        for sub in dependant.dependencies:
            yield from header_names(sub)

    offenders = [
        route.path
        for route in app.routes
        if isinstance(route, APIRoute)
        and {"x-meta-phone-number-id", "x-meta-waba-id"} & set(header_names(route.dependant))
    ]
    assert offenders == []
