"""add password reset fields

Revision ID: hh_password_reset
Revises: gg_add_proctor_event_types
Create Date: 2026-06-25
"""

from alembic import op


revision = "hh_password_reset"
down_revision = "gg_add_proctor_event_types"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token VARCHAR(255)"
    )
    op.execute(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expiry "
        "TIMESTAMP WITH TIME ZONE"
    )


def downgrade():
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS reset_token_expiry")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS reset_token")
