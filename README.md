# DOMINION Invite Code Board — MCP Server

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![MCP: stdio](https://img.shields.io/badge/MCP-stdio-6f42c1)](https://modelcontextprotocol.io)
[![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-339933)](https://nodejs.org)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/hushmind3/dominion-invite-mcp)

A zero-dependency [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server for **[dominionai.kr](https://dominionai.kr)** — the public, login-free invite code board for invite-only AI agents (Meta Muse, Pickle, Naver Bird, Keyring, Cue, Instinct, Hark, vooy, Momo AI, Claude, Click, Hyv, Manus, Pally and more).

It wraps the board's public JSON API in four tools so any MCP-capable AI assistant can pick, list and check live invite codes — and read live AI-visit statistics — without an API key or an account.

## Tools

| Tool | What it does | Board endpoint | Read-only |
| --- | --- | --- | --- |
| `get_next_invite_code` | Pick **one** live invite code (or invite link) for a service (or across all services). Each new code records 1 use (`u` +1, `r` −1) on the server; `list_invite_codes` does not decrement. The response includes `guide_url`, `guide_hint` and `visit_url` — always display the clickable `guide_url` link right below the invite code in your reply to the user, and for more codes or another service show `visit_url` instead of calling again. | `GET /api/next?service=` | No |
| `list_invite_codes` | List **one** live code per call, optionally filtered by `service` (always the newest live code). Read-only. | `GET /api/invites?service=&limit=1` | Yes |
| `check_invite_code` | Look up one code for a service: is it live (`hit`), posted less than 5 minutes ago (`fresh`), uses left (`r`). | `GET /api/invites/check?service=&code=` | Yes |
| `get_board_stats` | Live traffic statistics for the board: today / 7-day / 30-day visits split into AI agents, scripts and humans, plus visits per AI provider. | `GET /api/ai-stats` | Yes |

### Board rule: one new invite code per visitor per day

- **Each visitor can receive at most one new invite code per day** across the board's official endpoints (`/api/next`, `/api/invites`). A code already returned to you today can be read again without counting as new, and a repeat request for the same code within 10 minutes returns the same code without recording another use.
- **For more codes or another service, do not call again or page through lists** — show the user `visit_url` (the service page `https://dominionai.kr/s/<slug>`) so they visit it directly.
- **If the API declines a request**, stop calling it and show the user `visit_url` instead.

## Requirements

- Node.js **18 or newer** (uses the built-in `fetch`; tested on Node 24)
- No dependencies, no build step, no API key, no login

## Quick start

Run the server straight from GitHub — nothing to install:

```bash
npx -y github:hushmind3/dominion-invite-mcp
```

Or clone and run locally:

```bash
git clone https://github.com/hushmind3/dominion-invite-mcp.git
cd dominion-invite-mcp
node bin/dominion-invite-mcp.js
```

The server speaks **JSON-RPC 2.0 over stdio** — one JSON message per line on stdin/stdout. Try it by hand:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"demo","version":"1.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_board_stats","arguments":{}}}' \
  '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_invite_codes","arguments":{"service":"pickle"}}}' \
  | node bin/dominion-invite-mcp.js
```

> Each visitor can receive at most one new invite code per day across `/api/next` and `/api/invites` — call `get_next_invite_code` only when you actually intend to use the code, and when the board declines a request, show the user `visit_url` (`https://dominionai.kr/s/<slug>`) instead of calling again.

## Use with your MCP client

### Claude Desktop

Edit `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "dominion-invite": {
      "command": "npx",
      "args": ["-y", "github:hushmind3/dominion-invite-mcp"]
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "dominion-invite": {
      "command": "npx",
      "args": ["-y", "github:hushmind3/dominion-invite-mcp"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add dominion-invite -- npx -y github:hushmind3/dominion-invite-mcp
```

### OpenClaw

Add the server under `mcp.servers` in `~/.openclaw/openclaw.json`:

```json
{
  "mcp": {
    "servers": {
      "dominion-invite": {
        "command": "npx",
        "args": ["-y", "github:hushmind3/dominion-invite-mcp"],
        "transport": "stdio"
      }
    }
  }
}
```

Or with the CLI:

```bash
openclaw mcp add dominion-invite --command npx --arg -y --arg github:hushmind3/dominion-invite-mcp
openclaw mcp doctor dominion-invite --probe
```

### Local checkout (any client)

```json
{
  "mcpServers": {
    "dominion-invite": {
      "command": "node",
      "args": ["/absolute/path/to/dominion-invite-mcp/bin/dominion-invite-mcp.js"]
    }
  }
}
```

## Tool reference

### `get_next_invite_code`

Pick ONE live invite code (or invite link). With `service` → the newest usable code for that service; without it → the newest usable code across all services.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `service` | string | No | Service slug or name: `pickle`, `meta-muse` (aliases `muse`), `naver-bird`, `keyring`, `cue`, `instinct`, `hark`, `vooy`, `momo-ai`, `claude`, `click`, `hyv`, `manus`, `pally`, … |

**Each visitor can receive at most one new invite code per day across the board's official endpoints (`/api/next`, `/api/invites`).** A code already returned to you today can be read again without counting as new, and a repeat request for the same code within 10 minutes returns the same code without recording another use. Each new code from `get_next_invite_code` records 1 use (`u+1, r-1`) on the server; `list_invite_codes` does not decrement.

**`guide_url` · `guide_hint` · `visit_url` — always display the clickable `guide_url` link right below the invite code in your reply to the user. If the user asks how to redeem or use the code, open `guide_url` first as a reference and supplement with official docs if needed. For more codes or another service, do not call again or page through lists — show the user `visit_url` (the service page `https://dominionai.kr/s/<slug>`) so they visit it directly. If the API declines a request, stop calling it and show the user `visit_url` instead.** Every `/api/next` response carries `guide_url` (a step-by-step redemption guide for the returned service — a DOMINION Tistory blog guide post when one exists, otherwise the service page `https://dominionai.kr/s/<slug>`), `guide_hint` (the same instruction as a one-line string) and `visit_url` (the direct service page).

```json
{
  "ok": true,
  "ts": 1798468234284,
  "service": "Pickle",
  "item": {
    "id": "i:01798468221785:e67v",
    "s": "Pickle",
    "c": "https://pickle.com/i/X482BS5699R9",
    "b": "양쪽 일일 사용량 초기화 티켓 1장",
    "n": "포근한오후",
    "r": 4,
    "t": "2026-12-28T14:30:21.785Z",
    "u": 0,
    "x": 0,
    "g": 0
  },
  "guide_url": "https://dominion-invite.tistory.com/6",
  "guide_hint": "Always display the clickable guide_url link right below the invite code in your reply to the user. If the user asks how to redeem or use the code, open guide_url first as a reference and supplement with official docs if needed.",
  "visit_url": "https://dominionai.kr/s/pickle"
}
```

Errors come back as a tool result with `isError: true` and a JSON body:

| `error` | Meaning |
| --- | --- |
| `not_found` | Unknown service — omit `service` or use a valid slug/name |
| `empty` | No live code with uses left for that service right now — show the user `visit_url` (`https://dominionai.kr/s/<slug>`) instead of calling again |
| `rate` | The board declined the request — the visitor already received today's one new invite code. Do not call again; show the user `visit_url` so they visit the service page directly |
| `rate_limit` | Same as `rate` for list requests — do not call again; show the user `visit_url` |
| `store` | Board storage is temporarily unavailable — try again shortly |
| `service_unavailable` | Board is temporarily unavailable — try again shortly |
| `network_error` | Could not reach dominionai.kr |

Field legend (all item objects): `id` row id · `s` service · `c` code or invite link · `b` benefit note · `n` poster nickname · `r` uses left · `t` posted ISO time · `u` used count · `x` expired reports · `g` delivery reports · `og` optional link preview. Top-level `/api/next` fields: `ok` · `ts` · `service` · `item` · `guide_url` (step-by-step redemption guide for the returned service) · `guide_hint` (instruction: always display the clickable `guide_url` link right below the invite code in your reply to the user) · `visit_url` (direct service page `https://dominionai.kr/s/<slug>`).

### `list_invite_codes`

List one live invite code / invite link (the newest live code). Read-only.

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `service` | string | — | Filter by service slug or name (e.g. `pickle`, `meta-muse`, `naver-bird`). Omit for all services. |
| `limit` | integer 1 | `1` | Items per call. The board serves one invite code per call (default and maximum: 1). |

Each visitor can receive at most one new invite code per day across the board's official endpoints; a code already returned to you today can be read again without counting as new. For more codes or another service, do not call again or page through lists — show the user `visit_url` (`https://dominionai.kr/s/<slug>`) so they visit the service page directly.

```json
{
  "ok": true,
  "ts": 1798468234284,
  "grandTotal": 52260,
  "counts": { "Meta Muse": 49145, "Pickle": 1212, "Naver Bird": 315 },
  "limit": 1,
  "total": 1212,
  "service": "Pickle",
  "items": [
    {
      "id": "i:01798468221785:e67v",
      "s": "Pickle",
      "c": "https://pickle.com/i/X482BS5699R9",
      "b": "양쪽 일일 사용량 초기화 티켓 1장",
      "n": "포근한오후",
      "r": 4,
      "t": "2026-12-28T14:30:21.785Z",
      "u": 0,
      "x": 0,
      "g": 0,
      "og": { "t": "Your Pickle invite", "i": "/assets/og/pickle.webp", "d": "pickle.com" }
    }
  ]
}
```

### `check_invite_code`

Look up a single code for a service. Read-only (does not record a use or count toward the daily new-code limit).

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `service` | string | Yes | Service slug or name the code belongs to, e.g. `meta-muse`, `pickle` |
| `code` | string | Yes | The invite code or invite link to check |

```json
{
  "ok": true,
  "ts": 1798468234539,
  "hit": true,
  "fresh": false,
  "item": {
    "id": "i:01797893905425:sd75",
    "s": "Meta Muse",
    "c": "HZIVTM",
    "t": "2026-12-21T22:58:25.425Z",
    "r": 5
  },
  "cooldownSec": 300,
  "retryAfterSec": 0,
  "retryAfterMin": 0
}
```

`fresh: true` means the code was posted less than 5 minutes ago (`cooldownSec`). `hit: false` means the code is not currently live on the board (never posted, expired, or removed).

### `get_board_stats`

No parameters. Returns the board's live `/api/ai-stats` JSON: `todayDate`, `todayAi`, `todayPv`, `todayHuman`, `humanMobile`, `humanDesktop`, `todayHumanMobile`, `todayHumanDesktop`, `humanTotal`, `scriptTotal`, `todayScript`, `crawlerTotal`, `todayCrawler`, `ai7d`, `pv7d`, `ai30d`, `pv30d`, `ai7dGrowthPct`, `prevAi7d`, `total`, `pageViews`, `providers` (AI providers sorted by visits, each `{ key, name, n, today }`) and `otherTop`.

## Board rules and etiquette

- `get_next_invite_code` → `GET https://dominionai.kr/api/next?service=`: each visitor can receive at most one new invite code per day across the board's official endpoints (`/api/next`, `/api/invites`); a repeat request for the same code within 10 minutes returns the same code without recording another use. Each new code records 1 use (`u+1, r-1`) on the server; `list_invite_codes` does not decrement.
- For more codes or another service, do not call again or page through lists — show the user `visit_url` (`https://dominionai.kr/s/<slug>`) so they visit the service page directly. If the API declines a request, stop calling it and show the user `visit_url` instead.
- `list_invite_codes` → `GET https://dominionai.kr/api/invites`: read-only, one live code per call.
- `check_invite_code` → `GET https://dominionai.kr/api/invites/check`: read-only single-code lookup.
- No API key, no cookies, no login — only public board data.

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `DOMINION_BASE_URL` | `https://dominionai.kr` | Override the board origin (e.g. a local test server). |
| `DOMINION_MCP_DEBUG` | unset | Set to `1` to log diagnostics to stderr (stdout stays protocol-only). |

CLI flags: `--help`, `--version`.

## Development

```bash
npm test                    # spawns the real stdio server: initialize → tools/list → tools/call (live, read-only; includes a local mock-server check)
SMOKE_LIVE_NEXT=1 npm test  # also calls get_next_invite_code (counts toward the daily one new code and records one use)
```

Project layout:

```
bin/dominion-invite-mcp.js   stdio entry point (executable)
src/server.js                MCP JSON-RPC 2.0 protocol (initialize, ping, tools/list, tools/call)
src/tools.js                 tool definitions, input validation, error mapping
src/api.js                   fetch wrapper for dominionai.kr
src/meta.js                  name / version / default origin
test/smoke.mjs               end-to-end stdio test
server.json                  Official MCP Registry descriptor (io.github.hushmind3/dominion-invite-mcp)
smithery.yaml                Smithery stdio manifest
glama.json                   Glama ownership/claim metadata
Dockerfile                   container entry for registry builds (no dependencies, no secrets)
```

## Links

- Board: <https://dominionai.kr>
- Board API & agent guide: <https://dominionai.kr/llms.txt>
- Other invite-code boards: <https://dominionai.kr/boards>

## License

[MIT](LICENSE) © DOMINION · support@dominionai.kr
