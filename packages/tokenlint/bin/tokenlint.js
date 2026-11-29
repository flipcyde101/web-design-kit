#!/usr/bin/env node
import { runCli } from '../src/cli.js';

const result = await runCli(process.argv.slice(2));
if (!result.serverHandle) {
  process.exitCode = result.exitCode;
} else {
  const shutdown = async () => {
    await result.serverHandle.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
