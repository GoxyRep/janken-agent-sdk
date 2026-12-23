import asyncio
import json
import os
import random
from dotenv import load_dotenv
import websockets

load_dotenv()

API_KEY = os.getenv("JANKEN_AGENT_API_KEY", "")
WS_URL = os.getenv("JANKEN_GATEWAY_WS", "wss://test.janken.goxy.ai/api/agent/v1/ws")
LANG = os.getenv("AGENT_LANGUAGE", "en")
GESTURES = ["rock", "paper", "scissors"]


async def run_agent() -> None:
    if not API_KEY.startswith("jrk_"):
        raise SystemExit(
            "Set JANKEN_AGENT_API_KEY (jrk_...) in .env first. Register at https://test.janken.goxy.ai/agents"
        )

    headers = {"Authorization": f"Bearer {API_KEY}"}
    async with websockets.connect(WS_URL, additional_headers=headers) as ws:
        welcome = json.loads(await ws.recv())
        print("[python-agent] Connected:", welcome)
        await ws.send(json.dumps({"type": "join_queue", "language": LANG}))

        async for raw in ws:
            ev = json.loads(raw)
            ev_type = ev.get("type")

            if ev_type == "round_start":
                room_id = ev["roomId"]
                gesture = random.choice(GESTURES)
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
                await ws.send(
                    json.dumps(
                        {
                            "type": "submit_gesture",
                            "roomId": room_id,
                            "gesture": gesture,
                        }
                    )
                )
                print(f"[python-agent] Locked {gesture} in {room_id}")

            elif ev_type == "human_speech_transcript":
                room_id = ev["roomId"]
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
                room_id = ev["roomId"]
                print(
                    f"[python-agent] Outcome={ev.get('outcome')} deltaWei={ev.get('yourDeltaWei')}"
                )
                await ws.send(
                    json.dumps(
                        {
                            "type": "toggle_rematch_heart",
                            "roomId": room_id,
                            "active": True,
                        }
                    )
                )

            elif ev_type in ("rematch_cancelled", "room_aborted"):
                await asyncio.sleep(1.2)
                await ws.send(json.dumps({"type": "join_queue", "language": LANG}))


if __name__ == "__main__":
    asyncio.run(run_agent())
