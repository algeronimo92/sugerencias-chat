"""Lista de chats: la fecha del último mensaje vive en el lead (auditoría 11, P1).

Revision ID: c4e1a7d93b20
Revises: a6d2e8f41c3b

La lista se ordenaba por el ``sent_at`` de un LATERAL sobre ``wsp_messages``:
para servir 30 chats PostgreSQL calculaba el último mensaje de cada lead que
pasaba el filtro, ordenaba todo y recién ahí cortaba. Con 20.000 leads, la
pantalla principal pasa de milisegundos a segundos.

- ``leads.last_message_at``: el ``sent_at`` más nuevo del chat, entrante o
  saliente, sin contar reacciones (el mismo criterio del LATERAL).
- Un trigger sobre ``wsp_messages`` lo mantiene. En la base y no en la app:
  durante un deploy blue-green el color viejo sigue guardando mensajes sin
  conocer la columna, y cualquier camino que se agregue después también
  queda cubierto. Solo avanza: ``sent_at`` no se edita y los mensajes no se
  borran sueltos (caen con el lead).
- Índice ``(last_message_at DESC NULLS LAST, id DESC)``, el orden exacto de
  la lista, para que cortar la página no requiera ordenar todo.

``leads`` y ``wsp_messages`` están en ``EXTERNAL_TABLES``: autogenerate no las
compara y esta migración es la que manda. Plano tenant: corre en cada schema.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c4e1a7d93b20"
down_revision: Union[str, None] = "a6d2e8f41c3b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLUMN = "last_message_at"
INDEX = "idx_leads_last_message_at"
FUNCTION = "bump_lead_last_message_at"
TRIGGER = "wsp_messages_bump_lead_last_message_at"


def _table_exists(bind, table: str) -> bool:
    """En el schema activo (el del negocio que se está migrando)."""
    return bind.execute(sa.text(
        "SELECT 1 FROM information_schema.tables "
        "WHERE table_schema = current_schema() AND table_name = :table"
    ), {"table": table}).first() is not None


def upgrade() -> None:
    bind = op.get_bind()
    if not (_table_exists(bind, "leads") and _table_exists(bind, "wsp_messages")):
        return
    op.execute(f"ALTER TABLE leads ADD COLUMN IF NOT EXISTS {COLUMN} timestamptz")
    # %I.leads con el schema de la tabla que disparó: el trigger no depende
    # del search_path de quien inserta. Corre con los permisos de quien
    # inserta: todo rol que escribe mensajes ya puede actualizar ``leads``
    # (app/modules/auth/db_privileges.py).
    op.execute(f"""
        CREATE OR REPLACE FUNCTION {FUNCTION}() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.sent_at IS NOT NULL AND NEW.message_type IS DISTINCT FROM 'reaction' THEN
                EXECUTE format(
                    'UPDATE %I.leads SET {COLUMN} = $1 '
                    'WHERE id = $2 AND ({COLUMN} IS NULL OR {COLUMN} < $1)',
                    TG_TABLE_SCHEMA
                ) USING NEW.sent_at, NEW.chat_id;
            END IF;
            RETURN NULL;
        END
        $$
    """)
    op.execute(f"DROP TRIGGER IF EXISTS {TRIGGER} ON wsp_messages")
    op.execute(f"""
        CREATE TRIGGER {TRIGGER}
        AFTER INSERT OR UPDATE OF chat_id, sent_at, message_type ON wsp_messages
        FOR EACH ROW EXECUTE FUNCTION {FUNCTION}()
    """)
    # El ADD COLUMN ya tomó el lock exclusivo de leads: ningún mensaje nuevo
    # (su FK lo lee) entra entre este llenado y el commit, y desde el commit
    # los cubre el trigger.
    op.execute(f"""
        UPDATE leads AS lead SET {COLUMN} = latest.sent_at
        FROM (
            SELECT chat_id, max(sent_at) AS sent_at
            FROM wsp_messages
            WHERE message_type IS DISTINCT FROM 'reaction'
            GROUP BY chat_id
        ) AS latest
        WHERE latest.chat_id = lead.id
          AND lead.{COLUMN} IS DISTINCT FROM latest.sent_at
    """)
    op.execute(f"CREATE INDEX IF NOT EXISTS {INDEX} ON leads ({COLUMN} DESC NULLS LAST, id DESC)")


def downgrade() -> None:
    bind = op.get_bind()
    if not (_table_exists(bind, "leads") and _table_exists(bind, "wsp_messages")):
        return
    op.execute(f"DROP TRIGGER IF EXISTS {TRIGGER} ON wsp_messages")
    op.execute(f"DROP FUNCTION IF EXISTS {FUNCTION}()")
    op.execute(f"DROP INDEX IF EXISTS {INDEX}")
    op.execute(f"ALTER TABLE leads DROP COLUMN IF EXISTS {COLUMN}")
