"""Apellidos, DNI y correo del lead.

El lead solo tenía ``nombre``: lo que WhatsApp dice de la persona. Para
registrarla como paciente desde el chat hacen falta sus datos de verdad. Van
como columnas y no en ``custom_fields`` porque son los mismos para cualquier
clínica y porque, al pasar por ``Lead.update``, quedan en el historial del
lead; los campos personalizados se escriben sin auditoría.

``leads`` está en ``EXTERNAL_TABLES`` y es del plano tenant: en producción
``public`` no la tiene, así que la migración no hace nada ahí y corre en cada
schema de negocio (como c4e1a7d93b20).

Revision ID: e4c1a7d2b953
Revises: d7b3f1a9c264
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "e4c1a7d2b953"
down_revision: Union[str, None] = "d7b3f1a9c264"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


COLUMNS = ("apellidos", "dni", "email")


def _leads_exists(bind) -> bool:
    """En el schema activo (el del negocio que se está migrando)."""
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.tables "
        "WHERE table_schema = current_schema() AND table_name = 'leads'"
    )).first() is not None


def upgrade() -> None:
    if not _leads_exists(op.get_bind()):
        return
    for column in COLUMNS:
        op.execute(f"ALTER TABLE leads ADD COLUMN IF NOT EXISTS {column} text")


def downgrade() -> None:
    if not _leads_exists(op.get_bind()):
        return
    for column in reversed(COLUMNS):
        op.execute(f"ALTER TABLE leads DROP COLUMN IF EXISTS {column}")
