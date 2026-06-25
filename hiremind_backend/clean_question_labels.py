import re
from app.core.database import SessionLocal
from app.models.user import Question

def clean_labels():
    db = SessionLocal()
    try:
        questions = db.query(Question).all()
        count = 0
        for q in questions:
            cleaned = re.sub(r'\s*\(Question\s*\d+\)', '', q.prompt).strip()
            if cleaned != q.prompt:
                print(f"  Before: {q.prompt}")
                print(f"  After:  {cleaned}")
                q.prompt = cleaned
                count += 1
        db.commit()
        print(f"\nCleaned {count} questions")
    except Exception as e:
        print(f"Error: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    clean_labels()
