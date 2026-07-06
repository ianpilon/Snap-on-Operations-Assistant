# Snap-on Operations Assistant

![Snap-on Operations Assistant dashboard](docs/screenshot.png)

A hands-free voice co-pilot for a Snap-on Tools franchisee (mobile tool-truck owner-operator). The operator talks to it while driving the route or walking into a shop. It answers three things about the operator's **own** business, out loud:

- **Truck inventory** — is a tool on the truck, how many, price, warranty, or does it need a PDC/DC order.
- **Customer account briefing** — a pre-stop briefing: balance, weekly payment, how far past due, open orders, warranty items ready to hand off, last-visit context.
- **Program policy** — revolving accounts and collections, warranty and returns, ordering and settlement, Snap-on Credit financing.

It speaks to the operator, never to the operator's customers. It is not a repair/diagnostic-information line.

Built as a remix of the RTL Voice Business Assistant. Same architecture, Snap-on domain.

## Architecture

```
Operator → Vapi (voice + STT/TTS + GPT-4 function calling) → Express server → JSON / markdown data
```

- **Backend:** single Node/Express server, `mcp-servers/unified-server.js`. Also serves the dashboard `index.html` same-origin.
- **Data:** flat files in `mcp-servers/` — no database.

### Backend endpoints

| Endpoint | Purpose |
|---|---|
| `POST /lookup-tool` | Tool inventory lookup by stock number or name. |
| `POST /search-customers` | Customer account / pre-stop briefing by shop or contact name. |
| `POST /search-policies` | Keyword-scored search over program policy markdown. |
| `GET /health` | Counts of tools, customers, and policy chunks loaded. |
| `GET /data/tools` \| `/data/customers` \| `/data/policies` | Read-only views for the UI. |
| `POST /reload` | Reload all data without restarting. |

### Data sources

- `mcp-servers/inventory-context/inventory-database.json` — truck inventory (CAD).
- `mcp-servers/customer-context/customer-database.json` — route customer accounts.
- `mcp-servers/policy-rag/` — 4 program-policy markdown files, chunked at load.

## Run locally

```bash
npm install
npm start          # listens on PORT (default 3001)
```

Open the printed URL. The dashboard and the voice tools both hit the same backend.

## Voice (Vapi)

`configure-complete-system.js` PATCHes a Vapi assistant with the system prompt and the three tools:

```bash
VAPI_ASSISTANT_ID=<id> VAPI_API_KEY=<key> node configure-complete-system.js https://snap-on-ops.voiceclaw.ca
```

## Deployment

Self-hosted on the mini home server, live at `https://snap-on-ops.voiceclaw.ca` (Cloudflare tunnel, launchd service). Private by design — data never leaves the box.
