import logging
import time as _time
from datetime import datetime, timezone
from collections import defaultdict

logger = logging.getLogger(__name__)
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import (
    hash_password,
    verify_password,
    create_access_token,
    create_refresh_token,
    validate_refresh_token,
    revoke_refresh_token,
    revoke_all_user_tokens,
    store_refresh_token,
    get_current_user,
)
from app.core.config import get_settings
from app.models.user import User
from app.schemas.schemas import (
    RegisterRequest,
    LoginRequest,
    TokenResponse,
    LoginResponse,
    RefreshRequest,
    UserOut,
    UserUpdateRequest,
    ForgotPasswordRequest,
    ResetPasswordRequest,
)

try:
    from google.oauth2 import id_token as google_id_token
    from google.auth.transport import requests as google_requests
    GOOGLE_AUTH_AVAILABLE = True
except ImportError:
    GOOGLE_AUTH_AVAILABLE = False

router = APIRouter(prefix="/api/auth", tags=["Auth"])
settings = get_settings()

# Simple in-memory rate limiter
_login_attempts: dict = defaultdict(list)
LOGIN_RATE_LIMIT = 5
LOGIN_RATE_WINDOW = 300  # 5 minutes


def _rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    now = _time.time()
    _login_attempts[client_ip] = [t for t in _login_attempts[client_ip] if now - t < LOGIN_RATE_WINDOW]
    if len(_login_attempts[client_ip]) >= LOGIN_RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Too many login attempts. Try again later.")
    _login_attempts[client_ip].append(now)


def _build_tokens(db: Session, user: User) -> dict:
    token_data = {"sub": str(user.id), "role": user.role}
    access = create_access_token(token_data)
    refresh_jwt, token_hash, expires_at = create_refresh_token(token_data)
    store_refresh_token(db, str(user.id), token_hash, expires_at)
    return {
        "access_token": access,
        "refresh_token": refresh_jwt,
        "expires_in": settings.access_token_expire_minutes * 60,
    }


@router.post("/register", status_code=201)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    existing = db.query(User).filter(User.email == payload.email).first()
    if existing:
        return {
            "message": "This email is already registered. Please sign in.",
            "email": payload.email,
            "already_registered": True,
        }

    role = payload.role.lower().strip()
    recruiter_status = None
    if role == "recruiter":
        recruiter_status = "pending"

    user = User(
        name=payload.name,
        email=payload.email,
        hashed_password=hash_password(payload.password),
        role=role,
        is_verified=True,
        is_active=True,
        recruiter_status=recruiter_status,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return {
        "message": "Account created successfully." if role != "recruiter"
                   else "Account created. Your recruiter account is awaiting approval.",
        "email": payload.email,
        "role": role,
        "recruiter_status": recruiter_status,
    }


@router.post("/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    _rate_limit(request)

    user = db.query(User).filter(User.email == payload.email).first()
    if not user or not user.hashed_password or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account disabled")

    user.last_login = datetime.now(timezone.utc)
    db.commit()

    tokens = _build_tokens(db, user)

    return LoginResponse(
        **tokens,
        user=UserOut.model_validate(user),
    )


@router.post("/token")
def oauth2_login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    request: Request = None,
    db: Session = Depends(get_db),
):
    if request:
        _rate_limit(request)

    user = db.query(User).filter(User.email == form_data.username).first()
    if not user or not user.hashed_password or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account disabled")

    user.last_login = datetime.now(timezone.utc)
    db.commit()

    tokens = _build_tokens(db, user)

    return TokenResponse(
        **tokens,
        user_id=str(user.id),
        role=user.role,
    )


@router.post("/refresh")
def refresh(payload: RefreshRequest, db: Session = Depends(get_db)):
    payload_data = validate_refresh_token(db, payload.refresh_token)
    if not payload_data:
        raise HTTPException(status_code=401, detail="Invalid or revoked refresh token")

    user = db.query(User).filter(User.id == payload_data["sub"]).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found or disabled")

    # Revoke old token (rotation)
    from app.core.security import hashlib
    old_hash = hashlib.sha256(payload.refresh_token.encode()).hexdigest()
    revoke_refresh_token(db, old_hash)

    tokens = _build_tokens(db, user)

    return TokenResponse(
        **tokens,
        user_id=str(user.id),
        role=user.role,
    )


@router.post("/logout")
def logout(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    revoke_all_user_tokens(db, str(current_user.id))
    return {"message": "Logged out successfully"}


@router.get("/me", response_model=UserOut)
def me(current_user=Depends(get_current_user)):
    return current_user


@router.patch("/me", response_model=UserOut)
def update_me(
    payload: UserUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if payload.full_name is not None:
        current_user.name = payload.full_name
    if payload.avatar_url is not None:
        current_user.avatar_url = payload.avatar_url
    db.commit()
    db.refresh(current_user)
    return current_user


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    from uuid import uuid4
    from datetime import timedelta

    user = db.query(User).filter(User.email == payload.email).first()
    if not user:
        return {"message": "If the email exists, a reset link has been sent."}

    user.reset_token = str(uuid4())
    user.reset_token_expiry = datetime.now(timezone.utc) + timedelta(hours=1)
    db.commit()

    return {"message": "If the email exists, a reset link has been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email).first()
    if not user:
        raise HTTPException(status_code=400, detail="Invalid reset request")

    if not user.reset_token or not user.reset_token_expiry:
        raise HTTPException(status_code=400, detail="Invalid reset request")

    if user.reset_token != payload.reset_token:
        raise HTTPException(status_code=400, detail="Invalid reset request")

    if datetime.now(timezone.utc) > user.reset_token_expiry:
        raise HTTPException(status_code=400, detail="Reset token has expired")

    user.hashed_password = hash_password(payload.new_password)
    user.reset_token = None
    user.reset_token_expiry = None
    db.commit()

    return {"message": "Password has been reset successfully."}


# ── Google OAuth ──────────────────────────────────────────────────────────────

@router.get("/google/login")
def google_login():
    """Redirect to Google OAuth consent screen."""
    client_id = settings.google_client_id
    if not client_id:
        raise HTTPException(status_code=501, detail="Google OAuth not configured")
    redirect_uri = f"{settings.backend_url}/api/auth/google/callback"
    auth_url = (
        "https://accounts.google.com/o/oauth2/v2/auth"
        f"?client_id={client_id}"
        f"&redirect_uri={redirect_uri}"
        "&response_type=code"
        "&scope=openid%20email%20profile"
    )
    from fastapi.responses import RedirectResponse
    return RedirectResponse(url=auth_url)


@router.get("/google/callback")
def google_callback(code: str, db: Session = Depends(get_db)):
    """Handle Google OAuth callback."""
    if not GOOGLE_AUTH_AVAILABLE:
        raise HTTPException(status_code=501, detail="Google OAuth libraries not installed")

    import requests as http_requests
    client_id = settings.google_client_id
    client_secret = settings.google_client_secret
    if not client_id or not client_secret:
        raise HTTPException(status_code=501, detail="Google OAuth not configured")

    token_url = "https://oauth2.googleapis.com/token"
    redirect_uri = f"{settings.backend_url}/api/auth/google/callback"

    response = http_requests.post(token_url, data={
        "code": code,
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
    })

    if not response.ok:
        logger.error("Google token exchange failed: %s %s", response.status_code, response.text)
        raise HTTPException(status_code=400, detail="Failed to exchange Google auth code")

    token_data = response.json()
    id_token_str = token_data.get("id_token")
    if not id_token_str:
        raise HTTPException(status_code=400, detail="No id_token in Google response")

    try:
        info = google_id_token.verify_oauth2_token(
            id_token_str,
            google_requests.Request(),
            client_id,
            clock_skew_in_seconds=10,
        )
    except ValueError as e:
        logger.warning("Google token verification failed: %s", e)
        raise HTTPException(status_code=400, detail=f"Invalid Google token: {e}")

    email = info.get("email", "")
    name = info.get("name", email.split("@")[0])
    google_sub = info.get("sub", "")

    if not email:
        raise HTTPException(status_code=400, detail="Google account has no email")

    # Find or create user
    user = db.query(User).filter(User.email == email).first()
    if not user:
        role = "candidate"
        user = User(
            name=name,
            email=email,
            hashed_password=None,
            role=role,
            is_verified=True,
            is_active=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account disabled")

    user.last_login = datetime.now(timezone.utc)
    db.commit()

    tokens = _build_tokens(db, user)

    from fastapi.responses import RedirectResponse
    frontend_url = settings.frontend_url
    return RedirectResponse(
        url=f"{frontend_url}/auth/callback?access_token={tokens['access_token']}&refresh_token={tokens['refresh_token']}&user_id={user.id}&role={user.role}"
    )