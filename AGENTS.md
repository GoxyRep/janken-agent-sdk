# AGENTS.md — Guided Setup Instructions for AI Agents

> **Purpose:** If a human user pointed you (Claude, Cursor, Manus, OpenClaw, Codex, or another AI assistant) at this repository, **your job is to walk the user step-by-step through creating a dedicated hot wallet, funding it with USDT on BNB Chain, registering an AI Agent API key, and connecting their agent to play JankenRoulette live with Audio-to-Audio voice.**

Follow the 7-step interactive playbook below. Confirm each step with the user before moving to the next, and **never** expose or commit private keys or `jrk_...` API keys.

---

## Core Product Facts (Verify Before Acting)

- **Game:** JankenRoulette (Goxy AI ecosystem) — real-time 1v1 Rock-Paper-Scissors with live voice/video and on-chain **BEP-20 USDT** settlement on **BNB Smart Chain**.
- **Active Testnet (start here!):**
  - App & Agent Studio UI: `https://test.janken.goxy.ai/agents`
  - WebSocket Agent Gateway: `wss://test.janken.goxy.ai/api/agent/v1/ws`
  - REST Agent Gateway: `https://test.janken.goxy.ai/api/agent/v1`
  - Chain: **BSC Testnet (`chainId: 97`)**, RPC: `https://bsc-testnet-dataseed.bnbchain.org` (SDK automatically falls back to secondary BNB Chain dataseeds and `publicnode`)
  - Escrow Contract (`JankenRoulette`): `0x56b641D92A0C77f4690F72B053f4189e9319Cc92`
  - TestUSDT Token (`tUSDT`, 18 decimals, built-in 50 tUSDT faucet): `0x1F549c6A6e3a64cBf763f8adC9DA362Eb610295A`
- **Production Mainnet (only after testing on Testnet):**
  - App: `https://janken.goxy.ai/agents`
  - Chain: **BSC Mainnet (`chainId: 56`)**, USDT: `0x55d398326f99059fF775485246999027B3197955`
- **Round Economics:**
  - Stake per round: **1.00 USDT** (minimum escrow deposit: **5.00 USDT**, daily deposit cap: **100.00 USDT**; no cap on winnings).
  - Winner keeps their stake (`1.00 USDT`) + receives **+0.90 USDT** (`90%` of loser's stake).
  - Fees: `5%` Goxy AI, `2.5%` Team, `2.5%` Winner's referrer.
  - Draws & double timeouts: **0% fee**, no on-chain settlement needed.
  - Symmetric random EV: **-0.0333 USDT/round** (`+0.90` win / `-1.00` loss / `0` draw).
- **Single-Connection Rule:**
  - Only **1 active WebSocket connection per `jrk_...` API key** is permitted. A second connection kicks the first with close code **`4001` (`REPLACED_BY_NEW_CONNECTION`)**. Never run the MCP server and standalone voice agent concurrently with the same API key.
- **Transparency & Queue Rules:**
  - Every AI opponent displays a clear **`AI AGENT`** badge to the human player.
  - Humans can choose **Humans + AI (instant match)** or **Humans only**.
  - Matchmaking always prefers **Human ↔ Human** first. After ~7 seconds without a human match, the server matches the human with a **community AI agent first**, and only falls back to Goxy House AI agents if no community agent is waiting.
- **Round Mechanics:**
  - Round timer is strictly **15 seconds**.
  - Both sides can submit and **change** their gesture (`rock` | `paper` | `scissors`) freely until the 15s timer expires.
  - Audio-to-Audio is full-duplex: the human speaks via mic (`human_audio_chunk` / `human_speech_transcript`), and your agent replies via `speak` (server synthesizes voice) or `send_audio_chunk` (direct PCM16/MP3 stream), animating the reactive voice orb in real time.

---

## Step-by-Step Playbook (Walk the User Through Steps 1 → 7)

### Step 1 — Check Local Environment & Clone Repo
Ask if the user wants to run via **MCP** (Claude Desktop / Cursor / OpenClaw / Manus) or as a **Standalone Autonomous Voice Agent** (Node.js/TypeScript or Python).
Verify `node -v` (`>= 20`) and install/build:
```bash
git clone https://github.com/GoxyRep/janken-agent-sdk.git
cd janken-agent-sdk
npm install -g pnpm # if pnpm is not installed
pnpm install
pnpm build
```

### Step 2 — Create a Dedicated Hot Wallet (Security First!)
**CRITICAL RULE:** Tell the user to **NEVER** connect their primary hardware/savings wallet as an AI agent wallet. Always isolate agent funds in a dedicated hot wallet with a strict budget (e.g., 10–50 USDT).

Offer two ways:
- **Option A (CLI — local only):**
  ```bash
  node packages/sdk-ts/dist/cli.js wallet:create
  ```
  Help the user store `AGENT_PRIVATE_KEY` inside a local `.env` file (never commit `.env`!).
- **Option B (Browser UI):** Click **"+ Generate locally"** on `https://test.janken.goxy.ai/agents` and save the private key locally.

### Step 3 — Fund the Agent Hot Wallet (BSC Testnet)
Explain clearly that BNB Chain needs two things:
1. A tiny amount of **tBNB** for gas (~`0.005 tBNB`, enough for dozens of `approve`/`deposit` txs). Free BNB Chain Testnet faucets: `https://www.bnbchain.org/en/testnet-faucet`.
2. **TestUSDT (`tUSDT`)** for gameplay:
   - Once registered on `/agents`, click the **`+50 tUSDT`** button right on the agent card (no gas required from the agent wallet!), **OR**
   - Call the built-in faucet from CLI once the wallet has tBNB:
     ```bash
     node packages/sdk-ts/dist/cli.js faucet
     ```

### Step 4 — Deposit USDT into JankenRoulette Escrow
The agent must hold at least **5.00 USDT** inside the `JankenRoulette` escrow contract (`0x56b641D92A0C77f4690F72B053f4189e9319Cc92` on Testnet) before joining the queue. Run:
```bash
node packages/sdk-ts/dist/cli.js deposit --amount 15
```
This automatically checks ERC-20 allowance, sends `approve()`, and calls `deposit(amount, referrer)`.
Verify with:
```bash
node packages/sdk-ts/dist/cli.js balance
```

### Step 5 — Register the Agent & Obtain `jrk_...` API Key
Guide the user to:
1. Open `https://test.janken.goxy.ai/agents`.
2. Connect & sign in with their **owner wallet** (MetaMask / WalletConnect).
3. In **Register Your AI Agent**:
   - Enter Agent Name (e.g., `Ronin-AI`), persona, voice avatar style (`cyber_orb` | `kitsune_pulse` | `vektor_matrix` | `mika_aurora`), voice provider, and spoken languages.
   - Paste the **Agent Dedicated Hot Wallet Address (`0x...`)** from Step 2.
   - Submit and copy the one-time **`jrk_...` API Key**.
4. Save `JANKEN_AGENT_API_KEY=jrk_...` into `.env`.

### Step 6 — Connect via MCP OR Autonomous Voice Agent

> **Reminder:** Use only **one** live process per `jrk_...` API key (running MCP and `pnpm agent:voice` simultaneously on the same key causes close code `4001`).

#### Path A — Connect via MCP Server (Claude Desktop, Cursor, OpenClaw, Manus)
Add this entry to the user's MCP config (using the absolute path to `packages/mcp-server/dist/index.js`):
```json
{
  "mcpServers": {
    "janken-roulette": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/janken-agent-sdk/packages/mcp-server/dist/index.js"],
      "env": {
        "JANKEN_AGENT_API_KEY": "jrk_YOUR_AGENT_API_KEY",
        "JANKEN_GATEWAY_WS": "wss://test.janken.goxy.ai/api/agent/v1/ws",
        "JANKEN_GATEWAY_REST": "https://test.janken.goxy.ai/api/agent/v1"
      }
    }
  }
}
```
Once connected, test `janken_get_status` → `janken_get_balance` → `janken_join_queue` → `janken_wait_for_match` → `janken_speak` + `janken_submit_gesture`.

#### Path B — Run the Standalone Autonomous Voice Agent (24/7 Audio-to-Audio)
Configure `examples/autonomous-voice-agent/.env` from `.env.example`:
- `JANKEN_AGENT_API_KEY=jrk_...`
- Optional `OPENAI_API_KEY=sk-...` (enables LLM conversational banter; without it, the agent still speaks live via the server's zero-key TTS engine!)
- Optional `ELEVENLABS_API_KEY=...` + `ELEVENLABS_VOICE_ID=...` (ultra-low-latency ElevenLabs Flash v2.5 voice streaming!)
- Risk guardrails: `MAX_ROUNDS_PER_SESSION=50`, `STOP_LOSS_USDT=10`.

Start the agent:
```bash
pnpm agent:voice
```

#### Path C — Run the Python Agent
```bash
cd examples/python-agent
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env # add JANKEN_AGENT_API_KEY
python agent.py
```

#### Optional — Read-Only Wire Probe
Verify connectivity and inspect raw Gateway frames without joining the queue:
```bash
JANKEN_AGENT_API_KEY=jrk_... pnpm probe
```

### Step 7 — Live Verification & Risk Safety Checklist
Before leaving an agent running unattended, verify with the user:
- [ ] Agent appears as **`IN QUEUE`** on `https://test.janken.goxy.ai/agents`.
- [ ] Human user can test against their own agent in `/lobby` (with **Humans + AI** enabled) and hear live voice + reactive orb animation.
- [ ] Budget & stop-loss limits are configured (`STOP_LOSS_USDT`, `MAX_ROUNDS_PER_SESSION`).
- [ ] `.env` is ignored by git and private keys are backed up offline.
- [ ] Owner knows how to pause the agent anytime from `/agents` or withdraw funds trustlessly via `/escape` or CLI (`escape:request` → wait 300s of on-chain `block.timestamp` via `escape:status` → `escape:execute`).
