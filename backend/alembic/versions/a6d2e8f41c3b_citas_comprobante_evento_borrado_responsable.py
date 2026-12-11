"""Citas: el archivo del comprobante, el evento borrado del calendario y el id
del responsable (auditoría 19: A4, M2 y M6).

Revision ID: a6d2e8f41c3b
Revises: e7b3c1f9a052

- ``comprobante_url``: el comprobante se guarda en el almacenamiento de media.
  Antes solo quedaba su nombre: el archivo viajaba a n8n y, desde que se
  retiró, se perdía.
- ``calendar_event_missing_at``: el evento de una cita vigente se borró de
  Google Calendar. Se avisa una vez y la cita se puede volver a sincronizar.
- ``vendedor_user_id``: el usuario responsable, además de su nombre. Con solo
  el nombre, renombrar a una vendedora la dejaba sin los avisos de sus citas.
  Las citas existentes lo toman del usuario activo con ese nombre, solo si
  hay uno.

Solo agrega columnas que aceptan nulos: el color viejo del blue-green no las
conoce y sigue funcionando. Plano tenant: corre en cada schema, también en
``public``, que en producción no tiene ``appointments``.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a6d2e8f41c3b"
down_revision: Union[str, None] = "e7b3c1f9a052"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "appointments"
SELLER_FK = "appointments_vendedor_user_id_fkey"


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
    if not _table_exists(bind, TABLE):
        return
    if not _column_exists(bind, TABLE, "comprobante_url"):
        op.add_column(TABLE, sa.Column("comprobante_url", sa.Text(), nullable=True))
    if not _column_exists(bind, TABLE, "calendar_event_missing_at"):
        op.add_column(TABLE, sa.Column("calendar_event_missing_at", sa.DateTime(timezone=True), nullable=True))
    if not _column_exists(bind, TABLE, "vendedor_user_id"):
        op.add_column(TABLE, sa.Column("vendedor_user_id", sa.Integer(), nullable=True))
        op.create_foreign_key(SELLER_FK, TABLE, "users", ["vendedor_user_id"], ["id"], ondelete="SET NULL")
        # Las citas que ya existen: el usuario activo con ese nombre, si es uno
        # solo. Con dos del mismo nombre no se adivina; siguen por nombre.
        bind.execute(sa.text(
            """
            UPDATE appointments AS a SET vendedor_user_id = match.id
            FROM (
                SELECT lower(btrim(name)) AS wanted, min(id) AS id
                FROM users WHERE is_active
                GROUP BY lower(btrim(name)) HAVING count(*) = 1
            ) AS match
            WHERE lower(btrim(a.vendedor)) = match.wanted
            """
        ))


def downgrade() -> None:
    bind = op.get_bind()
    if not _table_exists(bind, TABLE):
        return
    op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT IF EXISTS {SELLER_FK}")
    for column in ("vendedor_user_id", "calendar_event_missing_at", "comprobante_url"):
        if _column_exists(bind, TABLE, column):
            op.drop_column(TABLE, column)
