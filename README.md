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

## PIN gate aur setup link

- `SARA_SETUP_TOKEN` — one-time setup token (env). `SARA_SETUP_EXPIRES` — uska ISO expiry.
- Setup link: `/setup.html?t=<token>`. Anshul khud 6+ digit PIN banata hai; PIN server pe store nahi hota
  (browser PBKDF2 verifier + HttpOnly cookie, server HMAC se verify karta hai). Rate limit: 10 galat koshish / 10 min.
- `setupUsed` process memory me hai, isliye restart par reset ho jata hai — isi wajah se token rotate karna padta hai.

### Setup link rotate kaise karo

1. `server.js` me `SETUP_EPOCH` badlo: `'r0'` -> `'r1'` -> `'r2'` ... (ya test ke liye `SARA_SETUP_EPOCH` env).
2. Deploy karo. Naya token = `HMAC-SHA256(SARA_SETUP_TOKEN, 'sara-setup|<epoch>')` ke pehle 32 hex.
   Nikalne ke liye: `node tools/setup-token.js <epoch>`.
3. Purana link turant 401 deta hai. `SARA_SECRET` wahi rehta hai, isliye phone ka PIN session bacha rehta hai
   (deploy ke baad bhi wahi cookie chalti hai).
