"""Las citas ya no pasan por n8n: se borra lo que quedaba en la base.

Revision ID: e7b3c1f9a052
Revises: d4f1a7c29e86

- ``appointments.n8n_status``: el estado que devolvía el workflow de citas.
  Dejó de escribirse y de leerse en el despliegue anterior; se borra recién
  ahora porque durante el blue-green el color viejo todavía la leía
  (``scripts/deploy-bluegreen.sh``: expandir primero, contraer después).
- ``n8n_citas_webhook_url`` y ``n8n_citas_webhook_test_url`` en
  ``app_settings``: claves que el código ya no conoce. En producción estaban
  vacías; la última cita que pasó por n8n fue del 2026-11-06.

Plano tenant: corre en cada schema, también en ``public``, donde producción
no tiene ``appointments`` ni ``app_settings``. Solo toca lo que existe.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e7b3c1f9a052"
down_revision: Union[str, None] = "d4f1a7c29e86"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SETTING_KEYS = ("n8n_citas_webhook_url", "n8n_citas_webhook_test_url")


def _table_exists(bind, table: str) -> bool:
    """En el schema activo (el del negocio que se está migrando)."""
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.tables "
        "WHERE table_schema = current_schema() AND table_name = :table"
    ), {"table": table}).first() is not None


def _column_exists(bind, table: str, column: str) -> bool:
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.columns "
        "WHERE table_schema = current_schema() AND table_name = :table AND column_name = :column"
    ), {"table": table, "column": column}).first() is not None


def upgrade() -> None:
    bind = op.get_bind()
    if _column_exists(bind, "appointments", "n8n_status"):
        op.drop_column("appointments", "n8n_status")
    if _table_exists(bind, "app_settings"):
        bind.execute(
            sa.text("DELETE FROM app_settings WHERE key IN :keys").bindparams(sa.bindparam("keys", expanding=True)),
            {"keys": list(SETTING_KEYS)},
        )


def downgrade() -> None:
    # Las URLs borradas no vuelven: estaban vacías y el código ya no las lee.
    bind = op.get_bind()
    if _table_exists(bind, "appointments") and not _column_exists(bind, "appointments", "n8n_status"):
        op.add_column("appointments", sa.Column("n8n_status", sa.Text(), nullable=True))
