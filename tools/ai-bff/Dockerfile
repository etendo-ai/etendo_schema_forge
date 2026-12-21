# --- Flag `support-code-index`: the local code index the support agent reads (scripts/build-code-index.sh) ---
# Built here, at image build time, from the product repositories at the deployed commit: shallow (one commit),
# blob-less and sparse, so only the trees the index rules use are downloaded. Every argument is optional: a
# source without its URL is left out, and with none the stage produces an empty directory, the BFF finds no
# index manifest in it and keeps using GitHub code search (the image builds and runs exactly as before).
#
#   docker build tools/ai-bff \
#     --build-arg CODE_INDEX_CORE_URL=https://github.com/etendo-ai/etendo_core.git --build-arg CODE_INDEX_CORE_REF=<commit> \
#     --build-arg CODE_INDEX_GO_URL=https://github.com/etendo-ai/com.etendoerp.go.git --build-arg CODE_INDEX_GO_REF=<commit>
#
# Only public repositories over https: the URLs are visible in the image history, so never put a token in them
# (a private source, like schema_forge, is indexed from a local checkout with build-code-index.sh instead).
FROM node:22-alpine AS code-index
RUN apk add --no-cache git
ARG CODE_INDEX_CORE_URL=
ARG CODE_INDEX_CORE_REF=HEAD
ARG CODE_INDEX_GO_URL=
ARG CODE_INDEX_GO_REF=HEAD
ARG CODE_INDEX_SCHEMA_FORGE_URL=
ARG CODE_INDEX_SCHEMA_FORGE_REF=HEAD
COPY scripts /scripts
RUN CORE_URL="$CODE_INDEX_CORE_URL" CORE_REF="$CODE_INDEX_CORE_REF" \
    GO_URL="$CODE_INDEX_GO_URL" GO_REF="$CODE_INDEX_GO_REF" \
    SCHEMA_FORGE_URL="$CODE_INDEX_SCHEMA_FORGE_URL" SCHEMA_FORGE_REF="$CODE_INDEX_SCHEMA_FORGE_REF" \
    sh /scripts/build-code-index.sh /out

FROM node:22-alpine

# ripgrep searches the code index (flag `support-code-index`): the Alpine package (musl build, signed, ~2 MB) rather
# than the @vscode/ripgrep npm package, which downloads its binary from GitHub in a postinstall step.
RUN apk add --no-cache ripgrep

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY --from=code-index /out /app/code-index

ENV BFF_PORT=3400
# The index is used only when it holds the manifest the builder writes last; an empty directory means "no index".
ENV AI_BFF_CODE_INDEX_DIR=/app/code-index
EXPOSE 3400

CMD ["node", "src/server.js"]
