// Preload for test processes (node --import ./tests/no-network.ts): every TCP connection to anything but loopback
// addresses throws before it is attempted, and its target is appended to the file NO_NETWORK_LOG names. Tests that do
// not name a source switch file get a temporary one, never the user's or the workflow run's.
import net from 'node:net';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.UMA_SOURCE_SWITCH ??= join(tmpdir(), `uma-test-switch-${process.pid}`, 'source-requests-off.json');

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const target = (typeof first === 'object' && first !== null ? first : { port: first, host: args[1] }) as { host?: string; port?: unknown; path?: string };
  if (['127.0.0.1', '::1', 'localhost'].includes(target.host ?? '') || target.path) return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
  if (process.env.NO_NETWORK_LOG) appendFileSync(process.env.NO_NETWORK_LOG, `${target.host}:${String(target.port)}\n`);
  throw new Error(`no network in tests: ${target.host}:${String(target.port)}`);
} as typeof net.Socket.prototype.connect;
