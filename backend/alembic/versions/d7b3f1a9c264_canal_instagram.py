"""Canal de mensajes directos de Instagram (docs/analisis/21-plan-canal-instagram.md §3).

Revision ID: d7b3f1a9c264
Revises: c4e1a7d93b20

Plano de control: ``instagram_connections``, hermana de ``whatsapp_connections``.
El webhook de Instagram llega antes de saber de qué negocio es y se rutea por
la cuenta profesional (``entry[].id``). Tabla aparte y no una fila más de
``whatsapp_connections``: allí cada consulta de WhatsApp tendría que recordar
filtrar por proveedor.

Plano tenant:

- ``wsp_messages.channel``: por qué canal entró o salió el mensaje. Con
  ``DEFAULT 'whatsapp'`` el color viejo de un deploy blue-green sigue
  insertando sin conocer la columna, y en PostgreSQL 11+ agregarla no reescribe
  la tabla. ``wsp_messages`` está en ``EXTERNAL_TABLES``: esta migración manda.
- ``whatsapp_identities.kind`` admite ``igsid``: el identificador de la persona
  para la cuenta de Instagram del negocio, un alias más del lead.

Sin cambio de comportamiento: nadie escribe todavía ``instagram``.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import context, op
from sqlalchemy.dialects import postgresql


revision: str = "d7b3f1a9c264"
down_revision: Union[str, None] = "c4e1a7d93b20"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CHANNEL_CHECK = "wsp_messages_channel_check"
KIND_CHECK = "whatsapp_identities_kind_check"


def _table_exists(bind, table: str) -> bool:
    """En el schema activo: ``public`` ya no tiene tablas de negocio."""
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.tables "
        "WHERE table_schema = current_schema() AND table_name = :table"
    ), {"table": table}).first() is not None


def _upgrade_control_plane() -> None:
    op.create_table(
        "instagram_connections",
        sa.Column("id", postgresql.UUID(as_uuid=False), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("instagram_account_id", sa.Text(), nullable=False),
        sa.Column("username", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default="active", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("status IN ('active', 'disabled')", name="instagram_connections_status_check"),
        sa.ForeignKeyConstraint(["organization_id"], ["public.organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("instagram_account_id"),
        schema="public",
    )
    op.create_index(
        "idx_instagram_connections_organization",
        "instagram_connections",
        ["organization_id"],
        unique=False,
        schema="public",
    )


def _upgrade_tenant_plane() -> None:
    bind = op.get_bind()
    if _table_exists(bind, "wsp_messages"):
        op.execute("ALTER TABLE wsp_messages ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'whatsapp'")
        op.execute(f"ALTER TABLE wsp_messages DROP CONSTRAINT IF EXISTS {CHANNEL_CHECK}")
        op.execute(
            f"ALTER TABLE wsp_messages ADD CONSTRAINT {CHANNEL_CHECK} "
            "CHECK (channel IN ('whatsapp', 'instagram'))"
        )
    if _table_exists(bind, "whatsapp_identities"):
        op.execute(f"ALTER TABLE whatsapp_identities DROP CONSTRAINT IF EXISTS {KIND_CHECK}")
        op.execute(
            f"ALTER TABLE whatsapp_identities ADD CONSTRAINT {KIND_CHECK} "
            "CHECK (kind IN ('wa_id', 'user_id', 'igsid'))"
        )


def upgrade() -> None:
    # Mismo reparto que d2b7c4e91a60: el plano de control se instala una sola
    # vez en public; el plano tenant corre en cada schema.
    if not context.config.attributes.get("tenant_schema"):
        _upgrade_control_plane()
    _upgrade_tenant_plane()


def downgrade() -> None:
    bind = op.get_bind()
    if _table_exists(bind, "whatsapp_identities"):
        # Volver atrás pierde los alias de Instagram: sin el CHECK viejo no
        # entrarían, y el lead conserva sus mensajes.
        op.execute("DELETE FROM whatsapp_identities WHERE kind = 'igsid'")
        op.execute(f"ALTER TABLE whatsapp_identities DROP CONSTRAINT IF EXISTS {KIND_CHECK}")
        op.execute(
            f"ALTER TABLE whatsapp_identities ADD CONSTRAINT {KIND_CHECK} "
            "CHECK (kind IN ('wa_id', 'user_id'))"
        )
    if _table_exists(bind, "wsp_messages"):
        op.execute(f"ALTER TABLE wsp_messages DROP CONSTRAINT IF EXISTS {CHANNEL_CHECK}")
        op.execute("ALTER TABLE wsp_messages DROP COLUMN IF EXISTS channel")
    if context.config.attributes.get("tenant_schema"):
        return
    op.drop_index("idx_instagram_connections_organization", table_name="instagram_connections", schema="public")
    op.drop_table("instagram_connections", schema="public")
