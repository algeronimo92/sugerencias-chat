"""Un ciclo por tipo de worker que recorre los negocios."""

import asyncio
from uuid import uuid4

from app.tenancy.context import TenantContext, get_current_tenant
from app.workers.tenant_supervisor import (
    CachedTenants, TenantLoop, TickSlots, run_tenant_loop, run_tick, worker_ticks_waiting_slot,
)


def _tenant(name: str) -> TenantContext:
    return TenantContext(uuid4(), f"tenant_{uuid4().hex}", f"{name}.example.test")


async def _run_until(loop: TenantLoop, tenants, condition, timeout: float = 2.0) -> None:
    task = asyncio.create_task(run_tenant_loop(loop, tenants))
    try:
        async with asyncio.timeout(timeout):
            while not condition():
                await asyncio.sleep(0.01)
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


def _gauge(gauge) -> float:
    return gauge.collect()[0].samples[0].value


def _source(contexts):
    async def source():
        return list(contexts)

    return source


async def _short_idle():
    await asyncio.sleep(0.02)


async def test_each_pass_runs_in_its_own_tenant_context() -> None:
    context = _tenant("a")
    observed = []

    async def tick():
        observed.append(get_current_tenant())

    await run_tick(TenantLoop("once", tick, _short_idle), context)

    assert observed == [context]
    assert get_current_tenant() is None


async def test_a_slow_tenant_does_not_hold_back_the_others() -> None:
    """Mientras el negocio A espera a su proveedor, B sigue haciendo pasadas."""
    slow, fast = _tenant("slow"), _tenant("fast")
    release = asyncio.Event()
    passes = {slow.organization_id: 0, fast.organization_id: 0}

    async def tick():
        key = get_current_tenant().organization_id
        passes[key] += 1
        if key == slow.organization_id:
            await release.wait()

    await _run_until(
        TenantLoop("outbox", tick, _short_idle), _source([slow, fast]),
        lambda: passes[fast.organization_id] >= 3,
    )
    release.set()

    assert passes[slow.organization_id] == 1


async def test_a_failing_tenant_does_not_stop_the_others() -> None:
    broken, healthy = _tenant("broken"), _tenant("healthy")
    passes = []

    async def tick():
        passes.append(get_current_tenant().organization_id)
        if get_current_tenant() is broken:
            raise RuntimeError("negocio roto")

    await _run_until(
        TenantLoop("round", tick, _short_idle), _source([broken, healthy]),
        lambda: passes.count(healthy.organization_id) >= 2,
    )

    assert passes.count(broken.organization_id) >= 1


async def test_pending_work_runs_again_without_waiting() -> None:
    """Una pasada que dejó trabajo vuelve enseguida, aunque el despertador
    tarde: la outbox no espera un sondeo entre lote y lote."""
    tenant = _tenant("a")
    batches = [True, True, True, False]

    async def tick():
        return batches.pop(0) if batches else False

    async def never():
        await asyncio.sleep(3600)

    await _run_until(TenantLoop("outbox", tick, never), _source([tenant]), lambda: not batches)


async def test_a_tenant_that_leaves_is_forgotten() -> None:
    staying, leaving = _tenant("staying"), _tenant("leaving")
    contexts = [staying, leaving]
    forgotten = []

    async def tick():
        return None

    async def source():
        return list(contexts)

    async def idle():
        contexts[:] = [staying]
        await asyncio.sleep(0.02)

    await _run_until(
        TenantLoop("chats", tick, idle, forgotten.append), source, lambda: forgotten,
    )

    assert forgotten == [leaving.organization_id]


async def test_the_tenant_list_is_reread_only_after_it_expires() -> None:
    calls = []

    async def source():
        calls.append(1)
        return [_tenant("a")]

    tenants = CachedTenants(refresh_seconds=60.0, source=source)
    await tenants()
    await tenants()

    assert len(calls) == 1


async def test_two_tenants_never_share_context_concurrently() -> None:
    tenants = [_tenant("a"), _tenant("b")]
    ready = asyncio.Event()
    observed = []

    async def tick():
        observed.append(get_current_tenant())
        if len(observed) == 2:
            ready.set()
        await ready.wait()

    loop = TenantLoop("parallel", tick, _short_idle)
    await asyncio.gather(*(run_tick(loop, context) for context in tenants))

    assert {item.organization_id for item in observed} == {context.organization_id for context in tenants}


async def test_all_loops_together_never_run_more_passes_than_the_pool_allows() -> None:
    # Auditoría 11, P2: once ciclos × ocho pasadas pedían más conexiones que
    # las 30 del pool y las que sobraban fallaban por timeout sin avisar.
    slots = TickSlots(3)
    running = 0
    peak = 0
    finished = 0

    async def tick() -> bool:
        nonlocal running, peak, finished
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.03)
        running -= 1
        finished += 1
        return False

    async def forever() -> None:
        await asyncio.Event().wait()

    tenants = _source([_tenant(str(n)) for n in range(5)])
    loops = [TenantLoop(f"loop-{n}", tick, forever, concurrency=8) for n in range(3)]
    tasks = [asyncio.create_task(run_tenant_loop(loop, tenants, slots)) for loop in loops]
    try:
        async with asyncio.timeout(2.0):
            while finished < 15:
                await asyncio.sleep(0.01)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    assert peak == 3
    assert _gauge(worker_ticks_waiting_slot) == 0


def test_tick_slots_leave_the_api_its_own_connections(monkeypatch) -> None:
    from app import runtime

    monkeypatch.setattr(runtime.settings, "database_pool_size", 10)
    monkeypatch.setattr(runtime.settings, "database_max_overflow", 20)

    assert runtime.tick_slots_for_pool(api=False) == 26
    assert runtime.tick_slots_for_pool(api=True) == 16

    monkeypatch.setattr(runtime.settings, "database_pool_size", 2)
    monkeypatch.setattr(runtime.settings, "database_max_overflow", 0)
    assert runtime.tick_slots_for_pool(api=True) == 1


def test_pool_gauges_read_the_live_pool(monkeypatch) -> None:
    from types import SimpleNamespace

    from app.db import pool_metrics, session

    monkeypatch.setattr(session, "_engine", SimpleNamespace(pool=SimpleNamespace(checkedout=lambda: 7)))
    assert _gauge(pool_metrics.db_pool_checked_out) == 7

    monkeypatch.setattr(session, "_engine", None)
    assert _gauge(pool_metrics.db_pool_checked_out) == 0
