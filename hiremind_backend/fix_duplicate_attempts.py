from sqlalchemy import text
from app.core.database import SessionLocal

def fix():
    db = SessionLocal()
    try:
        # Find duplicate attempt IDs to remove (keep the one with higher id)
        rows = db.execute(text("""
            SELECT a.id FROM assessment_attempts a
            JOIN assessment_attempts b
              ON a.assessment_id = b.assessment_id
             AND a.candidate_id = b.candidate_id
             AND a.id < b.id
        """)).fetchall()

        if not rows:
            print("No duplicates found")
        else:
            print(f"Found {len(rows)} duplicate(s)")
            for row in rows:
                dup_id = row[0]
                db.execute(text(f"DELETE FROM code_submissions WHERE attempt_id = '{dup_id}'"))
                db.execute(text(f"DELETE FROM candidate_answers WHERE attempt_id = '{dup_id}'"))
                db.execute(text(f"DELETE FROM proctor_events WHERE attempt_id = '{dup_id}'"))
                db.execute(text(f"DELETE FROM assessment_attempts WHERE id = '{dup_id}'"))
                print(f"  Removed {dup_id}")
            db.commit()
            print("Duplicates removed")

        # Add unique constraint if it doesn't exist
        db.execute(text("""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_attempt_assessment_candidate'
                ) THEN
                    ALTER TABLE assessment_attempts
                    ADD CONSTRAINT uq_attempt_assessment_candidate
                    UNIQUE (assessment_id, candidate_id);
                END IF;
            END $$;
        """))
        db.commit()
        print("Unique constraint added")
    except Exception as e:
        db.rollback()
        print(f"Error: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    fix()
