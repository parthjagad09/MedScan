"""Supabase access-token verification for FastAPI routes.

Security guarantees:
- Verifies the Bearer token directly with Supabase Auth (`/auth/v1/user`).
- Never trusts any `user_id` sent in request body, form fields, or query params.
- Never requires or exposes `SUPABASE_SERVICE_ROLE_KEY`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

import httpx
from fastapi import Depends, Header, HTTPException, status

from config import settings


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    email: str | None
    access_token: str


async def require_supabase_user(
    authorization: Annotated[str | None, Header()] = None,
) -> AuthenticatedUser:
    if not settings.require_auth:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="REQUIRE_AUTH=false is disallowed for authenticated prediction endpoints.",
        )

    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Backend Supabase auth is not configured. Set SUPABASE_URL and "
                "SUPABASE_PUBLISHABLE_KEY in backend/.env or Colab Secrets."
            ),
        )

    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed Authorization Bearer token.",
        )

    token = authorization.removeprefix("Bearer ").strip()
    if not token or len(token.split(".")) != 3:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Supabase access token format.",
        )

    headers = {
        "apikey": settings.supabase_publishable_key,
        "Authorization": f"Bearer {token}",
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(f"{settings.supabase_url}/auth/v1/user", headers=headers)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Could not verify token with Supabase Auth: {exc}",
        ) from exc

    if response.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase session token.",
        )

    payload = response.json()
    user_id = payload.get("id")
    if not isinstance(user_id, str) or not user_id.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Supabase Auth response did not contain a valid user ID.",
        )

    email = payload.get("email") if isinstance(payload.get("email"), str) else None
    return AuthenticatedUser(id=user_id, email=email, access_token=token)


CurrentUser = Annotated[AuthenticatedUser, Depends(require_supabase_user)]
