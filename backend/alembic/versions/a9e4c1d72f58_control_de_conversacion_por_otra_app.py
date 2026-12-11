"""Chats que atiende otra aplicación conectada al mismo número de WhatsApp.

Revision ID: a9e4c1d72f58
Revises: d3a9c5e7f1b2

Meta permite conectar un número a más de un proveedor y reparte las
conversaciones entre ellos (Conversation Routing): solo quien tiene el control
de una conversación puede mandar texto libre, y a los demás les rechaza el
envío con el código 131070. No hay consulta para saber quién lo tiene: Meta lo
avisa por los webhooks ``standby`` y ``messaging_handovers``.
``whatsapp_thread_control`` guarda el último estado conocido de cada chat,
incluso cuando el control vuelve al CRM, para descartar avisos atrasados.

Plano tenant: corre en cada schema. ``migrate.py`` también recorre public,
donde puede no existir ``leads`` (ver c7d4a1e9b263): ahí no se crea nada.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a9e4c1d72f58"
down_revision: Union[str, None] = "d3a9c5e7f1b2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "whatsapp_thread_control"


def _table_exists(bind, table: str) -> bool:
    """En el schema activo (el del negocio que se está migrando)."""
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.tables "
        "WHERE table_schema = current_schema() AND table_name = :table"
    ), {"table": table}).first() is not None


def upgrade() -> None:
    bind = op.get_bind()
    if not _table_exists(bind, "leads") or _table_exists(bind, TABLE):
        return
    op.create_table(
        TABLE,
        sa.Column("chat_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("other_app", sa.Boolean(), nullable=False),
        sa.Column("event_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("explicit_handover", sa.Boolean(), nullable=False),
        sa.Column("owner_role", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["chat_id"], ["leads.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("chat_id"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    if _table_exists(bind, TABLE):
        op.drop_table(TABLE)
