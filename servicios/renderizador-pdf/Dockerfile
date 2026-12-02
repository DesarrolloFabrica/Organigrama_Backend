# Renderizador PDF de Organigrama · servicio interno independiente.
#
# Convierte el modelo del documento (ya autorizado y auditado por el backend)
# en un PDF. No tiene base de datos, credenciales, secretos ni almacenamiento.
# Ver README.md y docs/PDF-RENDERIZADOR-INDEPENDIENTE.md del repositorio.
#
# Construcción y prueba local:
#   docker build -t organigrama-renderizador-pdf:local servicios/renderizador-pdf
#   (ejecución endurecida: ver README.md §Ejecución local en Docker)

# --- Compilación (TypeScript → dist) ---
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
RUN npx tsc -p tsconfig.json && npm prune --omit=dev

# --- Ejecución ---
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Motor: chromium-headless-shell de Alpine (Blink sin interfaz gráfica), usado
# por playwright-core, que NO descarga navegadores. Las fuentes del documento
# van incrustadas en el HTML; font-dejavu es solo el respaldo para caracteres
# fuera de esos subconjuntos.
# - PDF_CHROMIUM_NO_SANDBOX: Cloud Run (gVisor) no permite los namespaces del
#   sandbox de Chromium. Los controles que lo sustituyen están en
#   README.md §Seguridad (usuario sin privilegios, contexto sin red, CSP,
#   contrato estricto, límites y contenedor sin credenciales).
# - tini como PID 1: Node no recoge procesos huérfanos; sin un init, cada
#   cierre de Chromium deja zombis y SIGTERM no detiene el contenedor.
RUN apk add --no-cache chromium-headless-shell font-dejavu tini \
 && chromium-headless-shell --version
ENV PDF_CHROMIUM_PATH=/usr/bin/chromium-headless-shell \
    PDF_CHROMIUM_NO_SANDBOX=true \
    HOME=/tmp \
    TMPDIR=/tmp

# Código y plantilla de solo lectura para el proceso (propiedad de root);
# el usuario `node` solo puede escribir en /tmp (tmpfs en ejecución endurecida).
COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist/src ./dist/src
COPY plantilla ./plantilla
USER node

EXPOSE 8080
HEALTHCHECK NONE
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/src/servidor.js"]
