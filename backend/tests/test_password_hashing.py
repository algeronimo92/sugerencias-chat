import asyncio

from app.modules.auth import auth_service


async def test_verify_password_runs_bcrypt_in_a_thread(monkeypatch) -> None:
    # bcrypt en el event loop congelaba la API con logins seguidos (auditoría 11, S3).
    calls = []
    real_to_thread = asyncio.to_thread

    async def spy(func, *args):
        calls.append(func.__name__)
        return await real_to_thread(func, *args)

    monkeypatch.setattr(auth_service.asyncio, "to_thread", spy)
    password_hash = await auth_service.hash_password_async("correcta")

    assert await auth_service.verify_password("correcta", password_hash)
    assert not await auth_service.verify_password("otra", password_hash)
    assert calls == ["hash_password", "checkpw", "checkpw"]
