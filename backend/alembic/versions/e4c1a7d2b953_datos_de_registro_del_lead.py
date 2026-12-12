"""Apellidos, DNI y correo del lead.

El lead solo tenía ``nombre``: lo que WhatsApp dice de la persona. Para
registrarla como paciente desde el chat hacen falta sus datos de verdad. Van
como columnas y no en ``custom_fields`` porque son los mismos para cualquier
clínica y porque, al pasar por ``Lead.update``, quedan en el historial del
lead; los campos personalizados se escriben sin auditoría.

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


def upgrade() -> None:
    op.add_column("leads", sa.Column("apellidos", sa.Text(), nullable=True))
    op.add_column("leads", sa.Column("dni", sa.Text(), nullable=True))
    op.add_column("leads", sa.Column("email", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("leads", "email")
    op.drop_column("leads", "dni")
    op.drop_column("leads", "apellidos")
