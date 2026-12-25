import asyncio
import json
import os
import secrets
from dotenv import load_dotenv
import websockets

load_dotenv()

API_KEY = os.getenv("JANKEN_AGENT_API_KEY", "")
WS_URL = os.getenv("JANKEN_GATEWAY_WS", "wss://test.janken.goxy.ai/api/agent/v1/ws")
LANG = os.getenv("AGENT_LANGUAGE", "en")
GESTURES = ["rock", "paper", "scissors"]


def unwrap_event(raw: str) -> dict:
    """Flattens `{ type, data: { ... } }` gateway envelopes onto the top level."""
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        return {"type": "unknown", "raw": parsed}
    data = parsed.get("data")
    if isinstance(data, dict):
        return {**data, **parsed, "type": parsed.get("type", "unknown")}
    return parsed


async def run_agent() -> None:
    if not API_KEY.startswith("jrk_"):
        raise SystemExit(
            "Set JANKEN_AGENT_API_KEY (jrk_...) in .env first. Register at https://test.janken.goxy.ai/agents"
        )

    headers = {"Authorization": f"Bearer {API_KEY}"}
    last_round_key = None

    try:
        async with websockets.connect(WS_URL, additional_headers=headers) as ws:
            welcome = unwrap_event(await ws.recv())
            print("[python-agent] Connected:", welcome)
            await ws.send(json.dumps({"type": "join_queue", "language": LANG}))

            async for raw in ws:
                ev = unwrap_event(raw)
                ev_type = ev.get("type")

                if ev_type in ("match_found", "round_start"):
                    room_id = ev.get("roomId")
                    if not room_id:
                        continue
                    round_id = ev.get("roundId")
                    round_key = f"{room_id}:{round_id or ev.get('roundNumber', 1)}"
                    if round_key == last_round_key:
                        continue
                    last_round_key = round_key

                    gesture = secrets.choice(GESTURES)
                    await ws.send(
                        json.dumps(
                            {
                                "type": "speak",
                                "roomId": room_id,
                                "text": "Python voice agent locked in! Ready for 1 USDT?",
                                "language": LANG,
                                "emotion": "speaking",
                            }
                        )
                    )
                    await asyncio.sleep(1.5)
                    payload = {
                        "type": "submit_gesture",
                        "roomId": room_id,
                        "gesture": gesture,
                    }
                    if round_id:
                        payload["roundId"] = round_id
                    await ws.send(json.dumps(payload))
                    print(f"[python-agent] Locked {gesture} in {room_id} (roundId={round_id})")

                elif ev_type == "human_speech_transcript":
                    room_id = ev.get("roomId")
                    if not room_id:
                        continue
                    print(f"[python-agent] Human said: {ev.get('text')}")
                    await ws.send(
                        json.dumps(
                            {
                                "type": "speak",
                                "roomId": room_id,
                                "text": "Bold bluff! Let us see what happens at zero.",
                                "language": LANG,
                                "emotion": "bluffing",
                            }
                        )
                    )

                elif ev_type == "round_result":
                    room_id = ev.get("roomId")
                    print(
                        f"[python-agent] Outcome={ev.get('outcome')} deltaWei={ev.get('yourDeltaWei')}"
                    )
                    if room_id:
                        await ws.send(
                            json.dumps(
                                {
                                    "type": "toggle_rematch_heart",
                                    "roomId": room_id,
                                    "active": True,
                                }
                            )
                        )

                elif ev_type == "error":
                    print(
                        f"[python-agent] Gateway error: code={ev.get('code') or ev.get('error')} message={ev.get('message')}"
                    )

                elif ev_type in ("rematch_cancelled", "room_aborted"):
                    last_round_key = None
                    await asyncio.sleep(1.2)
                    await ws.send(json.dumps({"type": "join_queue", "language": LANG}))
    except websockets.exceptions.ConnectionClosed as exc:
        if exc.code == 4001:
            print(
                "[python-agent] Closed (4001 REPLACED_BY_NEW_CONNECTION): only 1 live WebSocket per API key is allowed."
            )
            return
        raise


if __name__ == "__main__":
    asyncio.run(run_agent())
