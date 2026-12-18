# Pipeline – Utpost

*Exempelifyllt facit (M1, utbyggt t.o.m. M7). Tider är från en riktig körning på mallrepot – teamen fyller i sina egna.*

## Flödet

```mermaid
flowchart LR
  B[branch + commit] --> PR[pull request mot main]
  PR --> Q[Kvalitet<br/>npm ci · lint · format:check · typecheck · test]
  PR --> BU[Bygg<br/>npm ci · build → artefakt]
  PR --> I[Integration<br/>postgres + mongo som services · seed · migrate:logs · test:api]
  Q --> IM[Image<br/>bygger api + client · publicerar i GHCR på main]
  BU --> IM
  Q --> S{status checks<br/>gröna?}
  BU --> S
  I --> S
  IM --> S
  S -->|ja| M[merge – knappen är grön]
  S -->|nej| F[fixa, pusha igen<br/>körningen startar om]
  M --> MAIN[main är alltid byggbar]
  MAIN --> D[Deploy → Azure staging<br/>OIDC-inloggning · byt image till sha · vänta på /api/health · röktest]
  D --> ST[staging kör den mergade committen]
  MAIN --> DF[Deploy → Azure Functions<br/>npm ci --omit=dev i functions/ · OIDC-inloggning · functions-action · röktest process-image]
  DF --> FN[funktionen kör den mergade committen]
```

## Vad som körs, och varför

| Steg | Kommando | Fångar | Tar |
|---|---|---|---|
| Lint | `npm run lint` (ESLint på `client/`) | oanvända variabler, fel i Vue-templates, `no-undef` | ~4 s |
| Format | `npm run format:check` (Prettier, bara kontroll) | filer som inte kördes genom Prettier – ändrar inget i CI, det gör man lokalt | ~2 s |
| Test | `npm test` (`vitest run`) | ett röktest på guidevyn den här veckan (M1) – riktiga tester i M2 | ~3 s |
| Bygg | `npm run build` (`vite build` av `client/`) | importfel, trasiga templates, allt som bara syns vid bygge | ~2 s |
| Typkontroll (M2, M5) | `npm run typecheck` (codegen + `vue-tsc` + `tsc`) | ett fält som tagits bort ur schemat men används i en vy – kedjan schema → fråga → vy | ~10 s |
| Integration (M5) | `npm run test:api` mot Postgres och Mongo som *services* | resolvers som inte stämmer med databasen, N+1 som kommit tillbaka, mutationer utan inloggningskrav – det klientens mockade tester aldrig ser | ~40 s inkl. start av databaserna |
| Deploy (M6) | `az containerapp update … --image …:sha-…` ×2 (api, client – två revisioner per deploy), vänta på `sha` i `/api/health` och på sista revisionen, röktest `/graphql` | en image som inte startar, en nginx-mall som inte renderas, en app som inte kommer upp – innan någon användare ser det | ______ (bara på `main`; väcks appen från noll tillkommer ~1 min) |
| Deploy → Azure Functions (M7) | `npm ci --omit=dev` i `functions/`, `Azure/functions-action@v1` (paketet `functions/` till function-appen), röktest: `POST /api/process-image` med nyckeln hämtad i jobbet | en funktion som inte startar i Azure, ett paket utan `node_modules`, fel app-namn – innan en uppladdning i staging får 502 | ______ (bara på `main`; röktestet är en kallstart) |
| Image (M4) | `docker/build-push-action` på `api/Dockerfile` och `client/Dockerfile` | en Dockerfile som inte går att bygga; på `main` publiceras imagerna med `sha-`tagg | ~1,5 min |

`npm ci` dominerar – den installerar alla workspaces (`shared`, `api`, `client`). React-klienten `web/` och dess beroenden togs bort i M6.

## Säkerhet (M8)

Jobbet **Säkerhet** kör på varje PR och push, parallellt med de andra jobben. Stegen är ordnade med det billigaste först, så att ett fynd i `npm audit` stoppar jobbet innan imagerna byggs.

```mermaid
flowchart LR
  A[npm audit<br/>beroenden] --> T1[Trivy fs<br/>lockfiler · hemligheter · Dockerfiles]
  T1 --> C[docker compose up<br/>--build --wait]
  C --> T2[Trivy image<br/>utpost-api · utpost-client]
  T2 --> Z[ZAP baseline<br/>mot localhost:3001]
```

| Steg | Tid (PR #2) | Rött när |
|---|---|---|
| `npm ci` | 6 s | – |
| `npm audit --omit=dev --audit-level=high` | <1 s | high eller critical i det som körs i produktion |
| Trivy fs (`vuln,secret,misconfig`) | 13 s | HIGH/CRITICAL med fix, utom det som står i `.trivyignore.yaml` |
| `docker compose up -d --build --wait` | 38 s | – (appen måste starta och bli healthy) |
| Trivy image `utpost-api` och `utpost-client` | 5 s + 4 s | samma som Trivy fs |
| ZAP baseline | 56 s | en FAIL-regel i `.zap/rules.tsv` (`-I`: övriga varningar syns men stoppar inte) |

Hela jobbet tog **2 min 26 s på PR #2**. Det är det långsammaste jobbet, men det körs parallellt.

**Bevis:** [PR #3](https://github.com/Castroo-710/utpost-security-labb-cristian/pull/3) bytte till `express` 4.17.1. Säkerhet blev rött redan i `npm audit`, resten av stegen hoppades över, merge blockerades, och PR:en stängdes utan merge.

**Undantag:** `.trivyignore.yaml` (YAML så att undantaget gäller en enda fil) och `.zap/rules.tsv`. Båda har en motivering per rad, se `docs/security.md`.

## Branch protection (ruleset på `main`)

- Kräver PR – ingen pushar direkt till `main`
- Kräver status checks **Kvalitet**, **Bygg**, **Integration**, **Image** och **Säkerhet** gröna innan merge
- 0 godkännare i det här labbrepot (jag gör labben ensam), minst 1 i teamrepot
- Kräver att branchen är uppdaterad mot `main` före merge (annars testas en kod som aldrig kommer att finnas)
- Gäller även admins
- *Deploy → Azure Functions* (M7) är inte heller en status check. **Två deployjobb, oberoende av varandra** – API:et läser funktionens adress ur miljön (`IMAGE_FUNCTION_URL`), så ordningen spelar ingen roll, och det ena kan vara rött utan att det andra är det.
- *Deploy → Azure staging* är **inte** en status check: den körs efter merge, på `main`. Blir den röd är `main` ändå korrekt – det är staging som inte uppdaterades. Rätta och merga igen, eller rulla tillbaka med `az containerapp update … --image <förra sha-taggen>` (varje image i GHCR har sin sha-tagg kvar).

## Vanliga fel vi sett

- **Grönt lokalt, rött i CI:** `npm run lint` lokalt är samma kommando som i CI. Kör det innan du pushar. Skillnaden brukar vara en fil som inte är sparad, eller `--fix` lokalt som gömde felet.
- **`format:check` rött:** kör `npm run format --workspace=client` och committa. CI ska aldrig ändra kod, bara säga nej.
- **Status check heter fel i rulesetet:** namnet är jobbets `name:` (Kvalitet, Bygg, Integration, Image) – inte filnamnet.
- **Integration rött men testerna gröna lokalt:** databasen i jobbet är tom tills `npm run seed` körts, och `Tour.logs` läser Mongo – `npm run migrate:logs` måste också ha körts. Portarna är `5432`/`27017` på `localhost` i jobbet, inte `5433` som i compose.
- **Deploy rött med *AADSTS700213 No matching federated identity record*:** subjectet stämmer inte. Felmeddelandet skriver ut det subject GitHub skickade – skapa en federerad identitet till med exakt det värdet (`az ad app federated-credential create`, nytt `name`). Jobbet måste också ha `environment: azure-staging`.
- **Deploy rött på *Vänta tills staging kör den här committen*:** appen startar från noll (fyra containrar + seed, ~1 min) – 30 försök à 10 s brukar räcka. Står `sha` kvar på det gamla värdet efter fem minuter: revisionen startade inte. `az containerapp logs show --name utpost-staging --resource-group utpost-rg --container api --tail 50`.
- **Deploy rött på röktestet men väntan grön:** `/api/health` svarar genom nginx (så `API_UPSTREAM` är rätt), men GraphQL ger ingen data – databasen är tom (`SEED_ON_START` saknas eller seeden misslyckades: `az containerapp logs show … --container api`). Är det väntan som är röd med `502`/inget svar är det nginx som inte når api: `API_UPSTREAM` ska vara `localhost:4000` i Azure.
- **Deploy rött på *revision already exists*:** jobbet kördes om (Re-run) och revisionssuffixet `sha-<7>` är redan använt. Suffixet är commitens sha, så vägen framåt är en ny commit – inte Re-run.
- Loggkommandona nedan har mallens namn (`utpost-staging`, `utpost-rg`) – byt till era.
- **Deploy → Azure Functions rött på röktestet med *Operation timed out*:** första anropet efter en deploy är en kallstart (appen startar om från det nya paketet). `--max-time 60` brukar räcka; kör om jobbet en gång innan du letar fel. Svarar den fortfarande inte: portalen → function-appen → *Log stream*, eller *Diagnose and solve problems* → *Flex Consumption Deployment*.
- **Röktestet ger 401:** fel eller ingen nyckel – jobbet hämtar den med `az functionapp keys list`. Står det *Fick ingen funktionsnyckel*: kontrollera `AZURE_RG` och att identiteten har Contributor på just den resursgruppen.
- **functions-action rött med *Resource … not found* / *app-name*:** variabeln `AZURE_FUNCTION_APP` på miljön `azure-staging` saknas eller har fel namn (`gh variable list --env azure-staging`). Namnet är appens, utan `.azurewebsites.net`.
- **Deployen grön men funktionen svarar 404 eller 500 *Cannot find module '@azure/functions'*:** paketet saknar `node_modules`. `npm ci --omit=dev` måste köras i `functions/` före functions-action, och `functions/` får inte vara en workspace i roten (då hamnar beroendena i rotens `node_modules`). Vill man låta Azure installera i stället: `remote-build: true` och inget `npm ci` – inte båda.
