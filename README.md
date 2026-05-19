# ArticleX Microservices Blogging Platform

ArticleX is a full-stack blogging platform built with:

- **Frontend**: Next.js App Router + TypeScript + Tailwind CSS
- **Backend**: Node.js TypeScript microservices (auth, user, post, interaction, feed, notification)
- **Data/Event Layer**: PostgreSQL + Prisma, Redis, RabbitMQ
- **Gateway**: Nginx reverse proxy

## Services

- `auth-service` (port 4001)
- `user-service` (port 4002)
- `post-service` (port 4003)
- `interaction-service` (port 4004)
- `feed-service` (port 4005)
- `notification-service` (port 4006)
- `frontend` (port 3000, behind gateway)
- `gateway` (port 8080)

## Local Development (without Docker)

1. Install dependencies:

```bash
pnpm install
```

2. Generate Prisma client:

```bash
pnpm db:generate
```

3. Run frontend:

```bash
pnpm dev:frontend
```

4. Run microservices in parallel (new terminal):

```bash
pnpm dev:services
```

## Docker Compose Stack

1. Copy env template (pick one):

```bash
# macOS / Linux
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

2. Start full stack:

```bash
pnpm docker:up
```

3. Open the app:

- `http://localhost:8080`

4. Stop and clean volumes:

```bash
pnpm docker:down
```

## Notes

- `docker-compose.yml` includes a one-off `db-migrate` service that runs Prisma schema deployment before app services boot.
- API calls from the frontend go through the Nginx gateway under `/api/*`.
- Default local gateway URL is `http://localhost:8080`.
