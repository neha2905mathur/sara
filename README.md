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

## Opensky bridge (OpenAI-compatible)

- `POST /v1/chat/completions` aur `GET /v1/models`, `Authorization: Bearer <key>`.
- Peeche Gemini free tier (`gemini-3.5-flash-lite`, fallback `gemini-3.1-flash-lite`) chalta hai; persona `openai.js` me hai.
- Key `GEMINI_API_KEY` se derive hoti hai (`HMAC(key,'sara-openai|<epoch>')` ka pehla 40 hex) — koi naya env var nahi chahiye,
  kyunki Hostless ka env PATCH poora variable list replace karta hai. Rotate karna ho to `openai.js` me `KEY_EPOCH` badlo.
- Text, image (data: URL), tool/function calling aur SSE streaming support hai. Rate limit: 40 req/min, 400 req/day.

## PWA (phone par icon)

- `public/manifest.webmanifest` + `public/sw.js` + `icon-192/512/180` + `icon-maskable-512`.
- Service worker sirf static files cache karta hai; navigation aur `/api/*`, `/v1/*` hamesha network se jaate hain,
  isliye PIN gate bypass nahi hota.
- Install: Chrome me site kholo -> menu -> "Install app" / "Add to Home screen".

## Chehra (avatar)

- 3D Ready Player Me avatar hata diya (glb + three.js vendor bhi). Ab `public/sara-face.webp` (1024) ek hi image hai.
- `public/avatar.js` `window.SaraAvatar` deta hai: `setSpeaking` (bolte waqt halka pulse + glow), `setListening`
  (sunte waqt dheemi saans), `setAmplitude` (aawaz ke level se glow), `setEmotion` (mood tint). Sab CSS me hai.
- Icons `icon-192/512`, `icon-maskable-512`, `icon-180` usi image se bane hain (feathered background, maskable me safe margin).

## Live ephemeral token (APK/desktop client ke liye)

- `POST /v1/live-token` (GET bhi) - Bearer key wahi jo `/v1/chat/completions` par hai.
- Body (sab optional): `{"model":"gemini-4-live","uses":1,"expire_seconds":1800,"new_session_seconds":60,"lock":false}`
- Response: `{token, model, expiresAt, newSessionExpiresAt, uses, wsUrl, authParam, note, authHeader, apiVersion}`.
- Client connect: `wss://.../v1beta/GenerativeService/BidiGenerateContentConstrained?access_token=<token>`
  **Constrained** hi chalta hai - normal `BidiGenerateContent` par 1008 "Permission denied on the service" aata hai.
- `lock: true` se setup token ke andar fix ho jata hai (`bidiGenerateContentSetup`), system instruction bhi server par reh sakti hai.

## Device pairing (APK ke liye, master key ke bina)

- Web app (gate cookie) -> `POST /api/device/pair/start` -> 6-digit code (5 min, single use).
- APK -> `POST /v1/device/pair {"code":"123456"}` -> `{deviceKey:"<id>.<hmac>"}` (stateless, deploy ke baad bhi chalta hai).
- APK -> `POST /v1/live-token` with `Authorization: Bearer <deviceKey>` -> ephemeral token.
- Rate limit: 5 galat/nakam koshish / 15 min per IP; codes 5 min TTL, ek baar.
- Revoke sab device keys: `device-pair.js` me sign string ka epoch badlo (deploy).
- PIN server par store nahi hota (design), isliye PIN ko server-side verify nahi kiya ja sakta.
