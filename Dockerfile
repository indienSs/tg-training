FROM oven/bun:1.5.0 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY src ./src
RUN bun build --compile --aot --trim --outfile=bot src/index.ts

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/bot /app/bot
RUN mkdir -p /app/data && chown -R 1000:1000 /app
USER 1000:1000
CMD ["/app/bot"]
