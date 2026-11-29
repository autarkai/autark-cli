#!/usr/bin/env node

/**
 * `autark` — set up Autark in the AI tools you already have.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every integration Autark documents is a manual edit: eight lines of YAML in
 * the right Hermes profile, a JSON block in the right OpenCode config, a
 * seven-step GUI walkthrough in Cursor. Each step is a place to get it wrong,
 * and every mistake looks like "Autark is broken" rather than "the config is
 * in the wrong file".
 *
 * This turns the parts that CAN be automated into one command, and the parts
 * that cannot into precise, tool-specific instructions.
 */

import { run } from "../src/cli.js";

run(process.argv.slice(2)).catch((err) => {
  // A stack trace is not a user-facing error. Say what broke and exit non-zero.
  console.error(`\n  autark: ${err.message}\n`);
  process.exit(1);
});
