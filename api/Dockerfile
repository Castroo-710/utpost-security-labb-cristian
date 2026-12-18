# Utpost API. Byggs från repots ROT (context: . i compose.yaml, eller `docker build -f api/Dockerfile .`)
# eftersom api/ beror på workspace-paketet shared/ och lockfilen ligger i roten.
FROM node:22-alpine

# v.46 (Trivy image): säkerhetsfixar i Alpine-paketen som kommit efter att basimagen byggdes.
RUN apk upgrade --no-cache

WORKDIR /app

# Först bara paketfilerna. Det här lagret ändras sällan, så npm ci cachas mellan byggen
# och körs bara om när beroendena ändrats – inte varje gång en rad kod ändras.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
RUN npm ci --workspace=api --omit=dev \
  # v.46 (Trivy image): npm behövs bara för installationen ovan. Den npm som följer med node-imagen
  # hade 35 kända sårbarheter (tar, cross-spawn …). Appen startas med node, så npm tas bort ur imagen.
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
     /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# Sedan koden. Ändras ofta, ligger därför sist.
COPY shared/ shared/
COPY api/ api/

WORKDIR /app/api
EXPOSE 4000

# M6: commiten imagen byggdes från. Pipelinen skickar in den (build-args), lokalt blir det "dev".
# Syns i /api/health som `sha` – det är så deploysteget vet att molnet kör rätt version.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

# Node 22.18+ kör routes/guides.ts direkt – inget byggsteg behövs.
# boot.js: väntar på databasen och seedar om SEED_ON_START=1 (staging i molnet), startar sedan index.js.
# v.46 (Trivy AVD-DS-0002): kör inte som root. Användaren node finns i node-imagen. Koden ägs av
# root och är bara läsbar för node, så en angripare som tar sig in i processen kan inte skriva om den.
USER node

CMD ["node", "src/boot.js"]
