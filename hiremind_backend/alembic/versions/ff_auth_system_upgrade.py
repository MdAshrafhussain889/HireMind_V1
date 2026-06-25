"""add auth fields: avatar_url, is_verified, last_login, recruiter_status, refresh_tokens

Revision ID: ff_auth_upgrade
Revises: ee1c2d3e4f
Create Date: 2026-06-23 00:00:00.000000
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = 'ff_auth_upgrade'
down_revision = 'ee1c2d3e4f'
branch_labels = None
depends_on = None


def upgrade():
    # Create enum type if not exists
    op.execute("""
        DO $$ BEGIN
            CREATE TYPE recruiter_status AS ENUM ('pending', 'approved', 'rejected');
        EXCEPTION
            WHEN duplicate_object THEN null;
        END $$;
    """)

    # Add columns to users table (IF NOT EXISTS for safety with auto-create_all)
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT false NOT NULL")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(500)")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS recruiter_status recruiter_status")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id)")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS rejected_reason VARCHAR(500)")

    # Create refresh_tokens table if not exists
    op.execute("""
        CREATE TABLE IF NOT EXISTS refresh_tokens (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id),
            token_hash VARCHAR(255) NOT NULL,
            expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
            revoked BOOLEAN DEFAULT false NOT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_refresh_tokens_token_hash ON refresh_tokens (token_hash)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_refresh_tokens_user_id ON refresh_tokens (user_id)")

    # Set existing users as verified
    op.execute("UPDATE users SET is_verified = true WHERE is_verified IS NULL OR is_verified = false")


def downgrade():
    op.execute("DROP TABLE IF EXISTS refresh_tokens")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS rejected_reason")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS approved_at")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS approved_by")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS recruiter_status")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS last_login")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS avatar_url")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS is_verified")
    op.execute("DROP TYPE IF EXISTS recruiter_status")
