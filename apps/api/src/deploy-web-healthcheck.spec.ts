import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The web container's healthcheck (T-2217): it renders the home page until
 * that has worked once, then asks for `/robots.txt`. The script is run here
 * as the container runs it, against a server of the test's own.
 */
const ROOT = resolve(__dirname, '../../..');
const FILES = ['docker-compose.yml', 'deploy/docker-compose.prod.yml'];

function script(file: string): string {
  const found = readFileSync(join(ROOT, file), 'utf8').match(/"(const fs=.*page-rendered.*)",/);
  if (found?.[1] === undefined) throw new Error(`no web healthcheck in ${file}`);
  return found[1];
}

describe("the web container's healthcheck", () => {
  let server: Server;
  let folder: string;
  let marker: string;
  let status: number;
  let asked: string[];

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'web-health-'));
    marker = join(folder, 'page-rendered').replaceAll('\\', '/');
    status = 200;
    asked = [];
    server = createServer((request, response) => {
      asked.push(request.url ?? '');
      response.writeHead(status).end();
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  });

  afterEach(async () => {
    await new Promise((closed) => server.close(closed));
    rmSync(folder, { recursive: true, force: true });
  });

  function probe(): Promise<number | null> {
    const { port } = server.address() as AddressInfo;
    const code = script(FILES[0]!)
      .replace('127.0.0.1:3000', `127.0.0.1:${port}`)
      .replace('/tmp/page-rendered', marker);
    return new Promise((done, failed) => {
      const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
      child.on('error', failed);
      child.on('exit', done);
    });
  }

  it('is the same script in both compose files', () => {
    expect(script(FILES[1]!)).toBe(script(FILES[0]!));
  });

  it('renders the home page once, then asks for the light route', async () => {
    expect(await probe()).toBe(0);
    expect(await probe()).toBe(0);
    expect(await probe()).toBe(0);
    expect(asked).toEqual(['/en', '/robots.txt', '/robots.txt']);
  });

  it('keeps asking for the home page while it fails, and fails', async () => {
    status = 500;
    expect(await probe()).toBe(1);
    expect(await probe()).toBe(1);
    expect(asked).toEqual(['/en', '/en']);
    expect(existsSync(marker)).toBe(false);
  });

  it('fails later when the web stops answering well', async () => {
    expect(await probe()).toBe(0);
    status = 500;
    expect(await probe()).toBe(1);
  });
});
