# Säkerhet – Utpost

Listan följer OWASP Top 10 (2025). Varje lagat hål har ett test som var rött före fixen.

**Datum:** 2026-12-18
**Hotbilden i en mening:** Användarnas konton, turer och bilder och redaktionens guider är värda att skydda, och angriparen är oftast ett skript som provar öppna endpoints, kända sårbarheter i beroenden och felkonfigurerade headers, inte en person.

## Autentiseringen (M8)

- **Lösenord:** lagras som scrypt-hash med salt (N = 2^17, r = 8, p = 1) i `api/src/lib/password.js`. Seeden hashar `hemligt123` en gång. Klartext finns aldrig i databasen eller i ett svar (testet *lösenordet i databasen är hashat, inte klartext*).
- **Token:** JWT med `id`, `email` och `role`, HS256, giltig i **1 timme** (`api/src/lib/auth.js`). `jwt.verify` godtar bara HS256, så en token med `alg: none` går inte igenom. Klienten håller token i minnet (`client/src/lib/token.ts`), inte i `localStorage`. En omladdning loggar ut, se *Kända brister*.
- **Skyddade routes:** kontrollen sitter i API:et (`requireUser`, `requireRole`), aldrig bara i klientens router.

| Anrop | Kräver |
|---|---|
| `POST /api/tours`, `POST /api/photos` | inloggad (401 utan token) |
| `DELETE /api/tours/:id`, `PATCH /api/tours/:id` | inloggad + äger turen eller är redaktör (403), kontrollerat mot raden i databasen |
| `PUT /api/guides/:id` | rollen editor (401 / 403) |
| `GET /api/users` | rollen editor (401 / 403) |
| `POST /api/auth/register` | öppen, men skapar **alltid** en member |

## OWASP Top 10 – genomgång

| # | Risk | Gäller oss? | Vad vi hittade (fil, endpoint) | Vad vi gjorde (PR) | Kontroll |
|---|---|---|---|---|---|
| A01 | Broken Access Control | **ja** | `PUT /api/guides/:id` tog emot vad som helst från vem som helst (`routes/guides.ts`). `PATCH /api/tours/:id` saknade ägarkontroll (`routes/tours.js`). `register` lät vem som helst välja `role: 'editor'` (`lib/schemas.js`). `GET /api/users` listade allas e-post och roller utan token (`routes/users.js`) | [PR #1](https://github.com/Castroo-710/utpost-security-labb-cristian/pull/1): `requireUser`, `requireRole('editor')`, `validate(guideUpdateSchema)`, `idParam` och 404 på guides; ägarkontroll mot raden på PATCH; `role` bort ur schemat; användarlistan bara för redaktörer | `PUT /api/guides/:id utan token ger 401…`, `…som medlem ger 403…`, `…som redaktör: ogiltig body ger 400…`, `PATCH /api/tours/:id: en medlem kan inte byta titel på någon annans tur (403)`, `registrering kan inte ge sig själv rollen editor`, `GET /api/users kräver redaktör…`. Alla röda i [körningen före fixen](https://github.com/Castroo-710/utpost-security-labb-cristian/actions/runs/50303562336) |
| A02 | Security Misconfiguration | **ja** | `app.use(cors())` svarade `Access-Control-Allow-Origin: *` (`app.js`). 500-svaret skickade med `err.stack` (`app.js`). Inga säkerhetsheadrar i nginx, och nginx skrev ut sin version. Imagerna körde som root | PR #1: `cors` bort (klienten når API:et från samma origin via nginx och Vite-proxyn), ingen stack i svaret. [PR #2](https://github.com/Castroo-710/utpost-security-labb-cristian/pull/2): headrarna (se nedan), `server_tokens off`, `USER node` | `en request från en annan origin får ingen access-control-allow-origin`, `ett 500-svar innehåller ingen stack trace` (röda före). ZAP-reglerna 10038, 10021, 10020, 10036, 10098 och 90004 är FAIL i `.zap/rules.tsv` |
| A03 | Software Supply Chain Failures | **ja** | `npm audit`: 10 sårbarheter i det som körs i produktion (3 critical: vite, mongodb, proxy-addr). Trivy: 80 i klientens image (`nginx:1.27-alpine`) och 35 i npm i api-imagen | PR #2: `npm audit fix`, `drizzle-orm` 0.36 → 0.45, `mongodb` 6 → 7, `nginx:1.30-alpine` + `apk upgrade`, npm bort ur api-imagen | Jobbet *Säkerhet*: `npm audit`, Trivy repo och imagerna. [PR #3](https://github.com/Castroo-710/utpost-security-labb-cristian/pull/3) visar det rött med en gammal `express` |
| A04 | Cryptographic Failures | delvis | Lösenorden var klartext i mallen före M8 | scrypt-hash (M8-demon, `lib/password.js`) | `lösenordet i databasen är hashat, inte klartext` |
| A05 | Injection | ja (lagat i M8) | Sökningen klistrade in sökordet i SQL-strängen (`routes/guides.ts`) | Parameter `$1` (M8-demon) | `ett citattecken i sökordet ger 200 och en tom lista, inte 500`. Alla frågor i API:et är parametriserade |
| A06 | Insecure Design | delvis | Inloggningen har ingen broms mot gissning | Inget än, se *Kända brister* | – |
| A07 | Authentication Failures | ja (lagat i M8) | Inloggningen skickade hela raden med `password_hash`, och fel e-post och fel lösenord gav olika svar | Publik användare i svaret, samma svar och ungefär samma tid (M8-demon) | `svaret på en lyckad inloggning … aldrig password_hash`, `fel lösenord och okänd e-post ger samma svar` |
| A08 | Software or Data Integrity Failures | delvis | – | `npm ci` från lockfilen i CI och i imagerna, imagerna taggas med commitens sha | Actions är låsta på tagg (`@v4`), inte på sha, se *Kända brister* |
| A09 | Security Logging & Alerting Failures | ja, inte åtgärdat | Misslyckade inloggningar och 403 loggas inte | Inget än. 500-fel loggas med metod och adress (`app.js`) | – |
| A10 | Mishandling of Exceptional Conditions | ja (lagat i M8) | Ohanterade fel gav inget svar alls (`unhandledRejection` svaldes) | Felhanteraren sist i `app.js`: 400 / 413 / 500, `wrap()` runt varje async-route | `trasig JSON ger 400…`, `ett id som inte är ett tal ger 400…`, `en bild med orimliga mått stoppas med 400…` |

## Validering av indata

Varje body, query och id valideras **på servern före routen** med ett Zod-schema i `api/src/lib/schemas.js` via `validate(schema)` (`lib/validate.js`): `loginSchema`, `registerSchema`, `createTourSchema`, `updateTourSchema`, `photoUploadSchema`, `guideUpdateSchema` (ny i v.46), `searchSchema` (query) och `idParam`. Ogiltig indata ger `400 { "error": "ogiltig indata", "issues": [{ "path", "message" }] }`. Okända fält tas bort, så `role` i en registrering ignoreras. `express.json` tar högst 1 MB.

## Headers vi sätter (nginx)

`client/security-headers.conf`, inkluderad i **varje** location i `client/nginx.conf.template` (`/`, `/assets/`, `/api/`, `/graphql`). Nginx ärver inte `add_header` in i en location som har egna `add_header`, som `/assets/`, så en header på servernivå hade saknats där.

```
$ curl -sI localhost:3001/api/health
HTTP/1.1 200 OK
Server: nginx
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
Cross-Origin-Resource-Policy: same-origin
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Samma headrar på `/` och `/assets/…`. `Server: nginx` utan version (`server_tokens off`). Den byggda klienten har inga inline-skript eller inline-stilar, så CSP:n kan vara `'self'` rakt igenom.

## Skanning i pipelinen

Jobbet **Säkerhet** i `.github/workflows/ci.yml` kör på varje PR och push, med de billigaste stegen först. Rött i något steg = rött jobb, och då nekas merge (required check). Detaljer och tider finns i `docs/pipeline.md`.

| Steg | Hittar | Gör jobbet rött när |
|---|---|---|
| `npm audit --omit=dev --audit-level=high` | kända sårbarheter i beroendena som körs i produktion | high eller critical |
| Trivy fs | sårbarheter i lockfilerna, hemligheter i filerna, felkonfigurerade Dockerfiles | HIGH eller CRITICAL med fix, som inte står i `.trivyignore.yaml` |
| Trivy image (`utpost-api`, `utpost-client`) | sårbarheter i Alpine-paketen och allt som ligger i imagen, även sådant som inte står i vår lockfil (npm i node-imagen) | samma |
| ZAP baseline mot `http://localhost:3001` | det som bara syns i den körande appen: saknade headrar, CORS, versionsläckor | en FAIL-regel i `.zap/rules.tsv` |

**Undantagen:** `.trivyignore.yaml` har ett undantag: AVD-DS-0002 (kör som root), **bara för `client/Dockerfile`**. Där behöver nginx starta som root för att binda port 80 och köra envsubst, och arbetsprocesserna kör som `nginx`. YAML-formatet gör att undantaget gäller en fil, så Trivy säger fortfarande nej om någon tar bort `USER node` ur `api/Dockerfile`. `.zap/rules.tsv` har en motivering på varje rad.

## Kända brister (medvetet kvar)

- **En omladdning loggar ut.** Token ligger bara i minnet. Refresh-token i en httpOnly-cookie är inte byggt.
- **Ingen broms på inloggningen** (A06, A07). Ett skript kan gissa lösenord i den takt scrypt tillåter (ca 200 ms per försök).
- **Säkerhetshändelser loggas inte** (A09): misslyckade inloggningar, 401 och 403 syns inte någonstans.
- **GraphiQL fungerar inte genom nginx.** CSP:n blockerar skripten från unpkg och yogas inline-skript. GraphiQL nås direkt mot API:et med `npm run dev:api` på `:4000`. I produktion borde GraphiQL vara avstängt.
- **Klientens nginx kör huvudprocessen som root** (Trivy-undantaget ovan). Före produktion: `nginxinc/nginx-unprivileged` på port 8080.
- **Actions är låsta på tagg, inte på commit-sha** (A08). En flyttad tagg hos `aquasecurity/trivy-action` eller `zaproxy/action-baseline` körs i vår pipeline utan att vi märker det.
- **`guideId` utan övre gräns** i `createTourSchema`. Ett för stort värde ger ett internt fel (500, utan detaljer) i stället för 400. Testet för felsvaret använder just det.
