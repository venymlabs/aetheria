# Aetheria — self-hosted, non-custodial Solana trading agent.
# Long-running bot (no exposed port). Mount your .aetheria volume and pass the
# vault passphrase so it can unlock the on-machine keystore non-interactively.
#
#   docker build -t aetheria .
#   docker run -it --rm \
#     -v $PWD/.aetheria:/app/.aetheria \
#     -e AETHERIA_VAULT_PASSPHRASE=... \
#     aetheria
#
# Run `aetheria setup` once on the host (or interactively) to create the keystore
# before starting the container.
FROM node:22-slim

# build toolchain for better-sqlite3's native binding
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.11.0 --activate

WORKDIR /app
COPY . .

ENV AETHERIA_HOME=/app/.aetheria
RUN pnpm install --frozen-lockfile

CMD ["pnpm", "aetheria", "start"]
