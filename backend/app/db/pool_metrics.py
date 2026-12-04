"""Ocupación del pool de conexiones, para Prometheus.

Sin esto, un pool agotado no se veía en ningún lado: las pasadas de los
workers esperaban 30 s y fallaban con TimeoutError, y lo único visible era que
algunas automatizaciones se saltaban rondas (auditoría 11, P2). Se lee al
momento del scrape, no se actualiza en cada checkout.
"""

from prometheus_client import Gauge

from app.core.config import settings
from app.db import session


def _pool_stat(name: str) -> float:
    pool = session.engine_pool()
    return float(getattr(pool, name)()) if pool is not None else 0.0


db_pool_checked_out = Gauge(
    "db_pool_checked_out", "Conexiones del pool en uso en este proceso"
)
db_pool_checked_out.set_function(lambda: _pool_stat("checkedout"))

db_pool_capacity = Gauge(
    "db_pool_capacity", "Conexiones que el pool puede abrir (pool_size + max_overflow)"
)
db_pool_capacity.set_function(
    lambda: float(settings.database_pool_size + settings.database_max_overflow)
)
