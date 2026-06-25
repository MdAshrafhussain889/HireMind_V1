"""
WebSocket endpoint for live proctoring stream.
ws://host/ws/proctor/{session_id}
"""
import asyncio
import json
import logging
from datetime import datetime, timezone
from uuid import UUID
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from app.core.database import SessionLocal
from app.core.security import decode_token
from app.models.user import ProctorEvent

logger = logging.getLogger(__name__)
router = APIRouter()

_connections: dict[str, list[WebSocket]] = {}
_HEARTBEAT_INTERVAL = 30.0
_REPLAY_EVENT_LIMIT = 100


async def broadcast_proctor_event(session_id: str, payload: dict):
    """Broadcast a proctoring payload to live viewers for an attempt."""
    stale = []
    for ws in list(_connections.get(session_id, [])):
        try:
            await ws.send_json(payload)
        except Exception:
            stale.append(ws)

    for ws in stale:
        try:
            _connections.get(session_id, []).remove(ws)
        except ValueError:
            pass


async def _heartbeat_loop(session_id: str, websocket: WebSocket):
    """Send periodic pings; close connection if send fails."""
    try:
        while True:
            await asyncio.sleep(_HEARTBEAT_INTERVAL)
            try:
                await websocket.send_json({"type": "ping"})
            except Exception:
                conns = _connections.get(session_id, [])
                if websocket in conns:
                    conns.remove(websocket)
                break
    except asyncio.CancelledError:
        pass


async def _send_replay(session_id: str, websocket: WebSocket):
    """Query recent proctor events from DB and send to reconnecting recruiter."""
    db = SessionLocal()
    try:
        attempt_uuid = UUID(session_id)
        events = (
            db.query(ProctorEvent)
            .filter(ProctorEvent.attempt_id == attempt_uuid)
            .order_by(ProctorEvent.timestamp.desc())
            .limit(_REPLAY_EVENT_LIMIT)
            .all()
        )

        replay = [
            {
                "event_id": str(e.id),
                "session_id": session_id,
                "event_type": e.event_type,
                "timestamp": e.timestamp.isoformat() if e.timestamp else None,
                "snapshot_url": e.frame_snapshot_url,
                "metadata": e.metadata_ or {},
                "replay": True,
            }
            for e in reversed(events)
        ]

        if replay:
            await websocket.send_json({"type": "replay_start", "count": len(replay)})
            for event in replay:
                await websocket.send_json(event)
            await websocket.send_json({"type": "replay_end", "count": len(replay)})
    except Exception as exc:
        logger.warning("Replay failed for session %s: %s", session_id, exc)
    finally:
        db.close()


@router.websocket("/ws/proctor/{session_id}")
async def proctor_ws(
    websocket: WebSocket,
    session_id: str,
):
    """
    Live proctoring WebSocket.

    Authentication: client must send a JSON message with `token` as the first
    message after connecting.

    Recruiters can request event replay by sending {"type": "replay"} after auth.

    Heartbeat: server sends {"type": "ping"} every 30s. Client should respond
    with {"type": "pong"}.
    """
    await websocket.accept()

    user_id = None
    role = None
    try:
        raw = await websocket.receive_text()
        msg = json.loads(raw)
        token = msg.get("token")
        if not token:
            await websocket.close(code=4001)
            return
        payload = decode_token(token)
        user_id = payload.get("sub")
        role = payload.get("role", "candidate")
    except Exception:
        await websocket.close(code=4001)
        return

    _connections.setdefault(session_id, []).append(websocket)
    logger.info("WS connect: user=%s role=%s session=%s", user_id, role, session_id)

    heartbeat_task = asyncio.create_task(_heartbeat_loop(session_id, websocket))

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_json({"error": "Invalid JSON"})
                continue

            msg_type = msg.get("type")

            if msg_type == "pong":
                continue

            if msg_type == "replay" and role == "recruiter":
                await _send_replay(session_id, websocket)
                continue

            if msg_type == "ping":
                await websocket.send_json({"type": "pong"})
                continue

            broadcast_msg = {
                "from": user_id,
                "role": role,
                "session_id": session_id,
                **msg,
            }

            for ws in list(_connections.get(session_id, [])):
                if ws is not websocket:
                    try:
                        await ws.send_json(broadcast_msg)
                    except Exception:
                        pass

            await websocket.send_json({"ack": True, "event": msg.get("event_type")})

    except WebSocketDisconnect:
        conns = _connections.get(session_id, [])
        if websocket in conns:
            conns.remove(websocket)
        logger.info("WS disconnect: user=%s session=%s", user_id, session_id)
    except Exception as exc:
        logger.warning("WS error: user=%s session=%s error=%s", user_id, session_id, exc)
        conns = _connections.get(session_id, [])
        if websocket in conns:
            conns.remove(websocket)
    finally:
        heartbeat_task.cancel()
        try:
            await heartbeat_task
        except asyncio.CancelledError:
            pass
