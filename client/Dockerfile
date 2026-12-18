# Utpost-klienten (Vue), multi-stage (M4). Byggs från repots ROT, som api/Dockerfile.
#
# Steg 1 – build: Node och alla node_modules, bara för att köra vite build.
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY client/package.json client/
RUN npm ci --workspace=client

COPY shared/ shared/
COPY client/ client/
RUN npm run build --workspace=client

# Steg 2 – det som blir imagen: nginx och de färdiga filerna. Inget Node, inga node_modules,
# ingen källkod. Allt från steg 1 som inte kopieras hit kastas.
# v.46 (Trivy image): 1.27-alpine byggde på Alpine 3.21 med 80 kända sårbarheter (3 critical).
# 1.30 är nginx stabila gren. apk upgrade tar med säkerhetsfixar som kommit efter att basimagen byggdes.
FROM nginx:1.30-alpine
RUN apk upgrade --no-cache

# M6: adressen till API:et får inte vara hårdkodad. nginx-imagen kör envsubst på allt i /etc/nginx/templates/
# när containern startar och skriver resultatet till /etc/nginx/conf.d/ – så ${API_UPSTREAM} i mallen
# blir api:4000 i compose och localhost:4000 i Azure, med samma image.
COPY client/nginx.conf.template /etc/nginx/templates/default.conf.template
# v.46: säkerhetsheadrarna. Inkluderas av VARJE location i mallen (add_header ärvs inte in i en
# location som har egna add_header, som /assets/).
COPY client/security-headers.conf /etc/nginx/security-headers.conf
ENV API_UPSTREAM=api:4000
COPY --from=build /app/client/dist /usr/share/nginx/html

EXPOSE 80
# nginx-imagen har redan ett CMD som startar servern.
