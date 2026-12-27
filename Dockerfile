FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build:server && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
# ca-certificates: the gateway verifies the account service's certificate, and
# this base image ships none.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 util-linux && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chmod=0444 /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --chmod=0444 gateway.py ./
# No --chmod: the build would give it to the new folder too, and node could not open it.
COPY dashboard/goblin-dashboard.html ./dashboard/
ENV NODE_ENV=production \
    WORKSHOP_PRODUCT=shoppin \
    WORKSHOP_READ_TOOLS=get_item,list_items,shoppin_show_dashboard,shoppin_show_history \
    WORKSHOP_COMMAND="node /app/dist/presentation/mcp/workshop.js"
# Railway mounts the persistent volume at runtime.
CMD ["sh", "-ec", "mkdir -p /data && chown node:node /data && exec setpriv --reuid=node --regid=node --init-groups python3 /app/gateway.py"]
