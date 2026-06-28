from app.core.database import SessionLocal
from app.models.user import (
    ProctorEvent, CandidateAnswer, CodeSubmission,
    AssessmentAttempt, Question, Assessment, User, RefreshToken
)

def clear_all_data():
    db = SessionLocal()
    try:
        db.query(ProctorEvent).delete()
        db.query(CandidateAnswer).delete()
        db.query(CodeSubmission).delete()
        db.query(AssessmentAttempt).delete()
        db.query(Question).delete()
        db.query(Assessment).delete()
        db.query(RefreshToken).delete()
        db.query(User).delete()
        db.commit()
        print("All user/sign data cleared successfully.")
    except Exception as e:
        db.rollback()
        print(f"Error: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    clear_all_data()
