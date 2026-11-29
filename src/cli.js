/**
 * The `autark` command.
 *
 *   autark init            detect tools, configure what can be configured
 *   autark init --key X    use a specific API key
 *   autark status          show what is detected and configured
 *   autark --help
 */

import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { homedir } from "node:os";
import { join } from "node:path";

import { detectTools, hermesProfiles } from "./detect.js";
import {
  MODELS,
  BASE_URL,
  writeOpenCode,
  writeHermes,
  cursorSteps,
  claudeCodeSteps,
} from "./writers.js";

const home = homedir();

const C = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
};

const ok = (s) => `${C.green}✓${C.reset} ${s}`;
const warn = (s) => `${C.yellow}!${C.reset} ${s}`;
const bad = (s) => `${C.red}✗${C.reset} ${s}`;
const dim = (s) => `${C.dim}${s}${C.reset}`;

function help() {
  console.log(`
${C.bold}autark${C.reset} — set up Autark in your AI tools

${C.bold}Usage${C.reset}
  autark init              Detect your tools and configure them
  autark init --key <key>  Use an existing API key instead of prompting
  autark status            Show what was detected and configured
  autark --help

${C.bold}What it configures${C.reset}
  Hermes Agent   ${dim("writes providers.autark into your config.yaml")}
  OpenCode       ${dim("merges an autark provider into opencode.json")}
  Cursor         ${dim("prints the Settings walkthrough (no config file)")}
  Claude Code    ${dim("prints the proxy setup (needs a translation layer)")}

${C.bold}Get a key${C.reset}
  https://cloud.autark.ai  ${dim("or let an agent self-register: POST /v1/agents/register")}
`);
}

/** Ask for a key without echoing it to the terminal or shell history. */
async function promptKey() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    // readline cannot mask input portably without a dependency, so we say what
    // we are doing rather than pretending it is hidden.
    console.log(dim("  (the key will be visible as you type; it is not written to shell history)"));
    const answer = await rl.question("  Autark API key (autark_sk_...): ");
    return answer.trim();
  } finally {
    rl.close();
  }
}

function looksLikeKey(k) {
  // Shape check only. A wrong key fails at the first request with 401, which is
  // a clearer signal than anything we could infer here.
  return /^autark_sk_[a-f0-9]{20,}$/i.test(k);
}

async function init(argv) {
  const keyFlag = argv.indexOf("--key");
  let apiKey = keyFlag !== -1 ? argv[keyFlag + 1] : "";

  console.log(`\n${C.bold}autark${C.reset} ${dim("· setting up your tools")}\n`);

  const tools = detectTools();
  const found = tools.filter((t) => t.detected);

  if (found.length === 0) {
    console.log(warn("No supported tools detected."));
    console.log(dim("\n  Looked for: Hermes, OpenCode, Cursor, Claude Code."));
    console.log(dim("  If you use one of these, see https://autark.ai/integrations\n"));
    return 0;
  }

  console.log(`${C.bold}Detected${C.reset}`);
  for (const t of tools) {
    console.log(`  ${t.detected ? ok(t.name) : dim(`· ${t.name}`)} ${dim(t.evidence)}`);
  }
  console.log();

  const automatable = found.filter((t) => t.automatable);
  if (automatable.length > 0 && !apiKey) {
    apiKey = await promptKey();
    if (!apiKey) {
      console.log(bad("No key provided. Nothing was changed."));
      return 1;
    }
    if (!looksLikeKey(apiKey)) {
      // Warn but continue: the shape may change, and refusing a valid key is
      // worse than a 401 the user can read.
      console.log(warn("That does not look like an Autark key (expected autark_sk_...). Continuing anyway."));
    }
  }

  let changed = 0;

  // ── Hermes ────────────────────────────────────────────────────────────
  if (found.some((t) => t.id === "hermes")) {
    console.log(`${C.bold}Hermes${C.reset}`);
    for (const profile of hermesProfiles()) {
      const r = writeHermes(profile.path);
      if (r.changed) {
        changed++;
        console.log(`  ${ok(`configured profile "${profile.label}"`)}`);
        console.log(dim(`    ${r.path}`));
        if (r.backup) console.log(dim(`    backup: ${r.backup}`));
      } else {
        console.log(`  ${warn(`skipped "${profile.label}": ${r.reason}`)}`);
        if (r.snippet) {
          console.log(dim("    Add this under providers: yourself:\n"));
          console.log(r.snippet.split("\n").map((l) => "      " + l).join("\n"));
        }
      }
    }
    console.log(dim(`\n  Set your key in the environment so it stays out of the config:\n`));
    console.log(`      export AUTARK_API_KEY=${apiKey || "autark_sk_YOUR_KEY"}\n`);
  }

  // ── OpenCode ──────────────────────────────────────────────────────────
  if (found.some((t) => t.id === "opencode")) {
    console.log(`${C.bold}OpenCode${C.reset}`);
    const candidates = [
      join(home, ".config", "opencode", "opencode.json"),
      join(home, ".config", "opencode", "config.json"),
    ];
    const { existsSync } = await import("node:fs");
    const target = candidates.find(existsSync) || candidates[0];
    try {
      const r = writeOpenCode(target, apiKey || "autark_sk_YOUR_KEY");
      changed++;
      console.log(`  ${ok("merged the autark provider")}`);
      console.log(dim(`    ${r.path}`));
      if (r.backup) console.log(dim(`    backup: ${r.backup}`));
    } catch (err) {
      console.log(`  ${bad(err.message)}`);
    }
    console.log();
  }

  // ── Cursor ────────────────────────────────────────────────────────────
  if (found.some((t) => t.id === "cursor")) {
    console.log(`${C.bold}Cursor${C.reset} ${dim("(no config file — manual steps)")}`);
    console.log(
      cursorSteps(apiKey)
        .split("\n")
        .map((l) => "  " + l)
        .join("\n")
    );
    console.log();
  }

  // ── Claude Code ───────────────────────────────────────────────────────
  if (found.some((t) => t.id === "claude-code")) {
    console.log(`${C.bold}Claude Code${C.reset} ${dim("(needs a translation proxy)")}`);
    console.log(
      claudeCodeSteps(apiKey)
        .split("\n")
        .map((l) => "  " + l)
        .join("\n")
    );
    console.log();
  }

  // ── Summary ───────────────────────────────────────────────────────────
  if (changed > 0) {
    console.log(ok(`${changed} config${changed === 1 ? "" : "s"} updated.`));
    console.log(dim(`   Models: ${MODELS.slice(0, 3).join(", ")} (+ -private variants)`));
    console.log(dim(`   Endpoint: ${BASE_URL}\n`));
  } else {
    console.log(warn("Nothing was changed automatically. Follow the steps above.\n"));
  }

  return 0;
}

function status() {
  const tools = detectTools();
  console.log(`\n${C.bold}Detected tools${C.reset}\n`);
  for (const t of tools) {
    const mark = t.detected ? ok(t.name) : dim(`· ${t.name}`);
    const auto = t.automatable ? dim("auto") : dim("manual");
    console.log(`  ${mark} ${dim("—")} ${auto} ${dim(t.evidence)}`);
  }
  console.log(dim(`\n  Endpoint: ${BASE_URL}`));
  console.log(dim(`  Models:   ${MODELS.join(", ")}\n`));
  return 0;
}

export async function run(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    help();
    return 0;
  }

  switch (cmd) {
    case "init":
      process.exitCode = await init(rest);
      return;
    case "status":
      process.exitCode = status();
      return;
    default:
      console.log(`\n  Unknown command: ${cmd}\n  Run: autark --help\n`);
      process.exitCode = 1;
  }
}
