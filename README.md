# Sara

Anshul ki apni AI dost — real-time voice web app.

- `server.js` — static files + WebSocket proxy to the Gemini Live API (API key stays on the server).
- `public/` — phone-first page: mic button, live transcript, "Mujhe sikhao" notes (localStorage), settings panel.

## Environment variables (Hostless)

| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google AI Studio key (free tier). Never put it in the code. |
| `GEMINI_MODEL` | Live model id, default `gemini-4-live`. |
| `GEMINI_API_VERSION` | Default `v1beta`. |

Notes are stored only in the browser (localStorage) and are sent as system context at the start of each session.
One conversation = one Live session (free tier counts sessions).
