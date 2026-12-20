FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY bin ./bin
COPY src ./src

ENV NODE_ENV=production

# stdio MCP server: JSON-RPC 2.0 over stdin/stdout, no dependencies, no API key.
ENTRYPOINT ["node", "bin/dominion-invite-mcp.js"]
