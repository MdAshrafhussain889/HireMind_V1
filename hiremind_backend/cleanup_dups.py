from app.core.database import SessionLocal
import sqlalchemy as sa

db = SessionLocal()
copy_ids = [
    r[0] for r in db.execute(
        sa.text("SELECT id FROM assessments WHERE title LIKE '%(Copy%'")
    ).all()
]

for cid in copy_ids:
    db.execute(sa.text("DELETE FROM proctor_events WHERE attempt_id IN (SELECT id FROM assessment_attempts WHERE assessment_id = :id)"), {"id": cid})
    db.execute(sa.text("DELETE FROM code_submissions WHERE attempt_id IN (SELECT id FROM assessment_attempts WHERE assessment_id = :id)"), {"id": cid})
    db.execute(sa.text("DELETE FROM candidate_answers WHERE attempt_id IN (SELECT id FROM assessment_attempts WHERE assessment_id = :id)"), {"id": cid})
    db.execute(sa.text("DELETE FROM assessment_attempts WHERE assessment_id = :id"), {"id": cid})
    db.execute(sa.text("DELETE FROM questions WHERE assessment_id = :id"), {"id": cid})
    db.execute(sa.text("DELETE FROM assessments WHERE id = :id"), {"id": cid})

db.commit()
print(f"Deleted {len(copy_ids)} duplicate assessments")
db.close()
