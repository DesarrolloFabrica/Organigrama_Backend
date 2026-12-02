# Imagen de producción para Cloud Run (NestJS + TypeORM)
#
# PRODUCCIÓN: no construir a mano. El único procedimiento autorizado es
# `cloudbuild.production.yaml` (vía scripts/release/desplegar-backend-produccion.ps1),
# que descarga las fotografías manuales del bucket privado y las verifica.
# Ver docs/FOTOS-MANUALES.md.
#
# Una construcción sin las fotografías del inventario FALLA (modo required).
# Pruebas locales con datos sintéticos, sin fotos reales:
#   docker build --build-arg PROFILE_PHOTOS_MODE=synthetic -t organigrama-backend:local .
#   docker run --rm -p 8080:8080 --env-file .env -e PORT=8080 organigrama-backend:local

FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src

RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build && npm prune --omit=dev

# --- Runtime ---
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Motor del exportador PDF (src/org-chart/pdf-export): chromium-headless-shell
# de Alpine (el mismo motor Blink sin interfaz gráfica; ~157 MB menos que el
# paquete `chromium` completo), usado por playwright-core, que NO descarga
# navegadores. Las fuentes del documento van incrustadas en el HTML;
# font-dejavu es solo el respaldo para caracteres fuera de esos subconjuntos.
# Peso: +~755 MB sin comprimir (Mesa/LLVM, GTK y FFmpeg son dependencias
# obligatorias del paquete de Alpine). Ver docs/EXPORTADOR-PDF.md §Imagen.
# - PDF_CHROMIUM_NO_SANDBOX: Cloud Run no permite los namespaces del sandbox de
#   Chromium; el contenido es propio, sin red (contexto offline, peticiones
#   abortadas y CSP sin conexiones). Ver docs/EXPORTADOR-PDF.md §Seguridad.
# - tini como PID 1: Node no recoge procesos huérfanos. Sin un init, cada
#   cierre o reinicio de Chromium deja procesos zombi (medido: 2 por ciclo) y
#   SIGTERM no detiene el contenedor (Docker lo mata a los 15 s).
RUN apk add --no-cache chromium-headless-shell font-dejavu tini \
 && chromium-headless-shell --version
ENV PDF_CHROMIUM_PATH=/usr/bin/chromium-headless-shell \
    PDF_CHROMIUM_NO_SANDBOX=true

# Usuario no root (la imagen oficial node ya incluye el usuario `node`)
RUN chown node:node /app
USER node

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node public ./public

# Fotografías manuales (release assets fuera de Git): se comprueban dentro de la
# imagen final contra el inventario versionado (id, archivo y SHA256). Si falta
# alguna, difiere o sobra, la construcción se detiene aquí.
ARG PROFILE_PHOTOS_MODE=required
COPY --chown=node:node release-assets ./release-assets
RUN node release-assets/verify-profile-photos.cjs --mode "$PROFILE_PHOTOS_MODE" --dir /app/public/profile-photos
ENV PROFILE_PHOTOS_MODE=$PROFILE_PHOTOS_MODE
LABEL org.organigrama.profile-photos-mode=$PROFILE_PHOTOS_MODE

# Cloud Run inyecta PORT (suele ser 8080). main.ts escucha en 0.0.0.0:PORT
EXPOSE 8080

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
