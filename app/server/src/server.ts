import type { Server } from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { redisClient } from './lib/redis.js';

let server: Server | null = null;

async function connectDependencies(): Promise<void> {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;

  if (env.REDIS_ENABLED && !redisClient.isOpen) {
    try {
      await redisClient.connect();
    } catch (err) {
      console.warn('[redis] Initial connection failed; continuing with graceful degradation:', err);
    }
  }
}

async function shutdown(signal: string): Promise<void> {
  console.log(`[server] Received ${signal}, shutting down...`);
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (redisClient.isOpen) {
    await redisClient.quit().catch(() => undefined);
  }
  await prisma.$disconnect();
  process.exit(0);
}

async function main(): Promise<void> {
  await connectDependencies();
  server = app.listen(env.PORT, () => {
    console.log(`[server] Listening on http://localhost:${env.PORT} (docs: /api-docs)`);
  });

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main().catch(async (err) => {
  console.error('[server] Fatal startup error:', err);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
