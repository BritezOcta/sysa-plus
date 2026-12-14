import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import { env } from "../config/env.js";

type MessageHandler = (message: string) => void;

const localBus = new EventEmitter();
localBus.setMaxListeners(0);

let pubClient: Redis | null = null;
let subClient: Redis | null = null;
const subscribedChannels = new Set<string>();
const channelHandlers = new Map<string, Set<MessageHandler>>();

function createRedisClient(url: string, label: string): Redis {
  const client = new Redis(url, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy(times) {
      if (times > 10) return Math.min(times * 1000, 15_000);
      return Math.min(times * 250, 3_000);
    },
  });

  client.on("error", (err) => {
    console.warn(`[redis:${label}] ${err.message}`);
  });

  return client;
}

function getPubClient(): Redis | null {
  if (!env.REDIS_URL) return null;
  if (!pubClient) {
    pubClient = createRedisClient(env.REDIS_URL, "pub");
  }
  return pubClient;
}

function getSubClient(): Redis | null {
  if (!env.REDIS_URL) return null;
  if (!subClient) {
    subClient = createRedisClient(env.REDIS_URL, "sub");
    subClient.on("message", (channel, message) => {
      const handlers = channelHandlers.get(channel);
      if (!handlers) return;
      for (const handler of handlers) {
        try {
          handler(message);
        } catch (err) {
          console.error("[redis:sub] handler error:", err);
        }
      }
    });
  }
  return subClient;
}

export async function publishChannel(channel: string, payload: unknown): Promise<void> {
  const serialized = JSON.stringify(payload);
  const client = getPubClient();
  if (!client) {
    localBus.emit(channel, serialized);
    return;
  }
  try {
    await client.publish(channel, serialized);
  } catch (err) {
    console.warn(`[redis:pub] fallback local en ${channel}:`, err instanceof Error ? err.message : err);
    localBus.emit(channel, serialized);
  }
}

export function subscribeChannel(channel: string, handler: MessageHandler): () => void {
  let handlers = channelHandlers.get(channel);
  if (!handlers) {
    handlers = new Set();
    channelHandlers.set(channel, handlers);
  }
  handlers.add(handler);
  localBus.on(channel, handler);

  const client = getSubClient();
  if (client && !subscribedChannels.has(channel)) {
    subscribedChannels.add(channel);
    void client.subscribe(channel).catch((err) => {
      subscribedChannels.delete(channel);
      console.warn(`[redis:sub] error suscribiendo a ${channel}:`, err instanceof Error ? err.message : err);
    });
  }

  return () => {
    localBus.off(channel, handler);
    const set = channelHandlers.get(channel);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) {
      channelHandlers.delete(channel);
    }
  };
}

export async function closeRedis(): Promise<void> {
  const clients = [pubClient, subClient].filter((c): c is Redis => c !== null);
  pubClient = null;
  subClient = null;
  subscribedChannels.clear();
  await Promise.all(clients.map((c) => c.quit().catch(() => c.disconnect())));
}
