"""add new proctor event types: audio_anomaly, devtools_opened, window_blur

Revision ID: gg_add_proctor_event_types
Revises: ff_auth_upgrade
Create Date: 2026-06-24 00:00:00.000000
"""
from alembic import op

revision = 'gg_add_proctor_event_types'
down_revision = 'ff_auth_upgrade'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TYPE proctor_event_type ADD VALUE IF NOT EXISTS 'audio_anomaly'")
    op.execute("ALTER TYPE proctor_event_type ADD VALUE IF NOT EXISTS 'devtools_opened'")
    op.execute("ALTER TYPE proctor_event_type ADD VALUE IF NOT EXISTS 'window_blur'")


def downgrade():
    # PostgreSQL does not support removing values from an enum.
    # Downgrade is a no-op — the new values will simply remain unused.
    pass
