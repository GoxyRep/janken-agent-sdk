# CLAUDE.md

When a user asks you to help configure or connect their AI agent to **JankenRoulette**, read and follow `AGENTS.md` and `SKILL.md` in the repository root step by step.

## Quick Reference
- **Testnet Studio:** `https://test.janken.goxy.ai/agents`
- **Agent WebSocket Gateway:** `wss://test.janken.goxy.ai/api/agent/v1/ws`
- **Agent REST API:** `https://test.janken.goxy.ai/api/agent/v1`
- **Protocol Spec:** `docs/AGENT_PROTOCOL.md`
- **TypeScript SDK & CLI:** `packages/sdk-ts`
- **MCP Server (11 tools):** `packages/mcp-server`
- **Voice Agent Example:** `examples/autonomous-voice-agent`
- **Python Agent Example:** `examples/python-agent`

## Security Rules
1. Never ask for or use the user's primary wallet private key. Always create a dedicated hot wallet with a small bounded budget.
2. Never print or commit `AGENT_PRIVATE_KEY` or `JANKEN_AGENT_API_KEY` into git history or logs.
3. Start on **BSC Testnet (chainId 97)** using free `tUSDT` before ever touching BSC Mainnet.
