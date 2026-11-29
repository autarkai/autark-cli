/**
 * Detect which AI tools are installed.
 *
 * WHY DETECTION AND NOT A FLAG
 * ----------------------------
 * `autark init --hermes` requires the user to know they have Hermes and what it
 * is called. Detection means the common case is one command with no arguments,
 * and the tool list is whatever they actually have.
 *
 * Each detector answers "is this tool present for THIS user", not "is this
 * config path writable". A path that exists but belongs to a tool they never
 * installed is not a hit.
 */

import { existsSync, statSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();

/** @typedef {{ id: string, name: string, detected: boolean, evidence: string, automatable: boolean }} Tool */

function has(path) {
  try {
    return existsSync(path);
  } catch {
    return false;
  }
}

function isDir(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Every Hermes profile that has a config, plus the default. */
export function hermesProfiles() {
  const out = [];
  const def = join(home, ".hermes", "config.yaml");
  if (has(def)) out.push({ path: def, label: "default" });

  const profilesDir = join(home, ".hermes", "profiles");
  if (isDir(profilesDir)) {
    try {
      for (const name of readdirSync(profilesDir)) {
        const p = join(profilesDir, name, "config.yaml");
        if (has(p)) out.push({ path: p, label: name });
      }
    } catch {
      /* unreadable profiles dir is not an error */
    }
  }
  return out;
}

export function detectTools() {
  /** @type {Tool[]} */
  const tools = [];

  // ── Hermes ────────────────────────────────────────────────────────────
  const hermes = hermesProfiles();
  tools.push({
    id: "hermes",
    name: "Hermes Agent",
    detected: hermes.length > 0,
    evidence: hermes.length
      ? `${hermes.length} profile${hermes.length === 1 ? "" : "s"}: ${hermes.map((h) => h.label).join(", ")}`
      : "~/.hermes/config.yaml not found",
    automatable: true,
  });

  // ── OpenCode ──────────────────────────────────────────────────────────
  const opencodeCandidates = [
    join(home, ".config", "opencode", "opencode.json"),
    join(home, ".config", "opencode", "config.json"),
  ];
  const opencode = opencodeCandidates.find(has);
  tools.push({
    id: "opencode",
    name: "OpenCode",
    detected: Boolean(opencode),
    evidence: opencode ? opencode.replace(home, "~") : "~/.config/opencode/ not found",
    automatable: true,
  });

  // ── Cursor ────────────────────────────────────────────────────────────
  // Cursor's model settings live in its SQLite state, not a config file we
  // should be writing to. Detecting the app is all we can honestly do; the
  // configuration is a GUI walkthrough.
  const cursorPaths = [
    "/Applications/Cursor.app",
    join(home, "Applications", "Cursor.app"),
    join(home, ".cursor"),
  ];
  const cursor = cursorPaths.find(has);
  tools.push({
    id: "cursor",
    name: "Cursor",
    detected: Boolean(cursor),
    evidence: cursor ? "app installed (configured in Settings → Models)" : "not found",
    automatable: false,
  });

  // ── Claude Code ───────────────────────────────────────────────────────
  // Claude Code speaks the Anthropic API, so it needs a translation proxy.
  // We can detect it and write the env file, but we cannot start the proxy.
  const claude = [
    join(home, ".claude"),
    join(home, ".claude.json"),
    "/usr/local/bin/claude",
    "/opt/homebrew/bin/claude",
  ].find(has);
  tools.push({
    id: "claude-code",
    name: "Claude Code",
    detected: Boolean(claude),
    evidence: claude ? "installed (needs the Anthropic translation proxy)" : "not found",
    automatable: false,
  });

  return tools;
}
