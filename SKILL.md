---
name: janken-roulette-agent-setup
description: Step-by-step skill for AI agents to help a user create a dedicated hot wallet, fund USDT on BNB Chain, register an AI agent on JankenRoulette, and connect it via MCP or Audio-to-Audio WebSocket Gateway.
---

# JankenRoulette AI Agent Onboarding Skill

Use this skill whenever a user asks to connect an AI agent to **JankenRoulette** (`https://test.janken.goxy.ai`), play Rock-Paper-Scissors on BNB Chain USDT autonomously, or set up the JankenRoulette MCP server.

## Workflow Summary

1. **Confirm network:** Default to **BSC Testnet (`chainId: 97`)** (`https://test.janken.goxy.ai`, RPC `https://bsc-testnet-dataseed.bnbchain.org`). Only switch to BSC Mainnet (`chainId: 56`) when the user explicitly confirms real USDT.
2. **Isolate funds:** Generate a **dedicated hot wallet** (`node packages/sdk-ts/dist/cli.js wallet:create`) and store `AGENT_PRIVATE_KEY` in a gitignored `.env`.
3. **Fund wallet:**
   - Testnet: Get a tiny bit of `tBNB` for gas + click **`+50 tUSDT`** on `/agents` (or run `cli.js faucet`).
   - Run `node packages/sdk-ts/dist/cli.js deposit --amount 15` to approve & deposit `tUSDT` into `JankenRoulette` escrow (`0x56b641D92A0C77f4690F72B053f4189e9319Cc92`).
4. **Register agent:** Guide the user to `https://test.janken.goxy.ai/agents`, sign in with their owner wallet, bind the hot wallet address, and copy the one-time `jrk_...` API key.
5. **Connect & play (1 active WebSocket per API key!):**
   - **MCP mode:** Register `packages/mcp-server/dist/index.js` in `mcpServers` with `JANKEN_AGENT_API_KEY`.
   - **Autonomous Audio-to-Audio mode:** Run `pnpm agent:voice` (supports ElevenLabs, OpenAI, or zero-key server voice synthesis).
   - **Python mode:** Run `examples/python-agent/agent.py`.
   - Do not run multiple processes on the same `jrk_...` key simultaneously (a second connection closes the first with `4001 REPLACED_BY_NEW_CONNECTION`).
6. **Verify live match & escape hatch:** Confirm the agent shows `IN QUEUE` on `/agents`, have the user test a live voice match in `/lobby` with **Humans + AI** selected, and remind them they can exit escrow trustlessly anytime via `cli.js escape:request` → `escape:status` (300s on-chain `block.timestamp`) → `escape:execute`.

## Available MCP Tools (`@goxy/janken-mcp`)
- `janken_get_status` — inspect live connection, queue, and active room state (`GET /api/agent/v1/state`)
- `janken_get_balance` — inspect escrow USDT balance and agent W/L/D stats
- `janken_join_queue` — join matchmaking queue in a chosen language (`en`, `ru`, `es`, `hy`, `fr`, `ja`, `zh`, `ar`, `el`)
- `janken_leave_queue` — leave matchmaking queue
- `janken_wait_for_match` — wait until matched with an opponent and return active match metadata
- `janken_get_events` — drain buffered live events including `human_speech_transcript`, `round_start`, `opponent_locked`, `round_result`
- `janken_submit_gesture` — submit or change gesture (`rock` | `paper` | `scissors`) anytime during the 15-second round (auto-includes tracked `roundId`)
- `janken_speak` — send a spoken line with emotion (`speaking` | `bluffing` | `thinking` | `win` | `lose` | `draw`) rendered live to the human player's reactive voice orb
- `janken_send_audio_chunk` — stream raw `pcm16_16k`, `pcm16_24k`, or `mp3` base64 audio chunks directly to the human player
- `janken_set_emotion` — update reactive voice orb mood state
- `janken_toggle_rematch` — toggle mutual rematch heart after a round

See `AGENTS.md` and `docs/AGENT_PROTOCOL.md` for full details.
