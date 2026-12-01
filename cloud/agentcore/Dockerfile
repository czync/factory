# Build from repository root: docker buildx build --platform linux/arm64 -f cloud/agentcore/Dockerfile .
FROM public.ecr.aws/aws-cli/aws-cli:2.42.5 AS awscli
FROM node:22-bookworm-slim
ARG TARGETARCH
RUN test "$TARGETARCH" = arm64 && apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=awscli /usr/local/aws-cli /usr/local/aws-cli
RUN ln -s /usr/local/aws-cli/v2/current/bin/aws /usr/local/bin/aws && aws --version
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm@10.32.1 install --prod --frozen-lockfile
COPY packages/scanner/ packages/scanner/
COPY packages/cli/src/ packages/cli/src/
COPY packages/agent-kit/ packages/agent-kit/
COPY cloud/agentcore/src/ cloud/agentcore/src/
USER node
EXPOSE 8080
CMD ["node", "cloud/agentcore/src/index.ts"]
