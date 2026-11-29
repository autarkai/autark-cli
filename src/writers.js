/**
 * Write Autark into a tool's config, without destroying what is already there.
 *
 * THE RULE
 * --------
 * Never rewrite a config we do not fully understand. Three strategies, in order
 * of preference:
 *
 *   1. JSON  — parse, merge, write. Safe and reversible.
 *   2. YAML  — we do NOT have a YAML parser here (no dependencies), so we do a
 *              narrow, line-anchored insert that only ever ADDS a block. If the
 *              shape is not what we expect, we refuse and print the snippet.
 *   3. Anything else — print the snippet and say why we did not touch it.
 *
 * A config file is the user's, not ours. Corrupting one costs more trust than
 * the install saves, so refusing is always an acceptable outcome.
 */

import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

const home = homedir();

export const BASE_URL = "https://api.autark.ai/v1";
export const MODELS = [
  "autark-agent",
  "autark-pro",
  "autark-deep",
  "autark-agent-private",
  "autark-pro-private",
  "autark-deep-private",
];

/** Back up before the first write, once per run, so any edit is reversible. */
function backup(path) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = `${path}.autark-backup-${stamp}`;
  copyFileSync(path, dest);
  return dest;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${err.message}). Refusing to edit it.`);
  }
}

// ── OpenCode ──────────────────────────────────────────────────────────────

export function opencodeSnippet(apiKey) {
  return {
    provider: {
      autark: {
        npm: "@ai-sdk/openai-compatible",
        name: "Autark",
        options: { baseURL: BASE_URL, apiKey },
        models: {
          "autark-agent": { name: "Autark Agent" },
          "autark-pro": { name: "Autark Pro" },
          "autark-deep": { name: "Autark Deep" },
        },
      },
    },
    model: "autark/autark-agent",
  };
}

export function writeOpenCode(path, apiKey) {
  const existing = existsSync(path) ? readJson(path) : { $schema: "https://opencode.ai/config.json" };

  // Merge, do not replace. A user may already have other providers and a
  // chosen model; overwriting either would be destructive.
  const merged = {
    ...existing,
    provider: {
      ...(existing.provider || {}),
      autark: opencodeSnippet(apiKey).provider.autark,
    },
  };
  // Only set the default model if the user has not already chosen one.
  if (!existing.model) merged.model = "autark/autark-agent";

  const bak = existsSync(path) ? backup(path) : null;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(merged, null, 2) + "\n");
  return { path, backup: bak, changed: true };
}

// ── Hermes ────────────────────────────────────────────────────────────────

export function hermesSnippet() {
  return `providers:
  autark:
    base_url: ${BASE_URL}
    key_env: AUTARK_API_KEY
    models:
${MODELS.map((m) => `      - ${m}`).join("\n")}`;
}

/**
 * Insert an `autark:` provider into a Hermes config.yaml.
 *
 * Deliberately narrow. We do not parse YAML (no dependency), so instead of
 * rewriting the file we look for the exact structural anchors Hermes uses:
 *
 *   providers:            <- must exist, or we refuse
 *     <something>:        <- existing providers, which we must not disturb
 *
 * and append our block at the end of the `providers:` mapping. If `providers:`
 * is absent we refuse rather than guess where to put it, because a wrong
 * insertion produces a config Hermes silently ignores and the user blames us.
 *
 * The key goes in `key_env`, not inline, so the secret never lands in a file
 * people commit.
 *
 * INDENTATION IS THE WHOLE PROBLEM. A provider entry must sit at exactly two
 * spaces, one level under `providers:`. Getting it one level deeper makes it a
 * CHILD of the previous provider instead of a sibling — the config stays valid
 * YAML, so nothing errors, and Autark simply never appears. That is worse than
 * a crash because it looks like it worked.
 */
export function writeHermes(path) {
  const src = readFileSync(path, "utf8");
  const lines = src.split("\n");

  const providersIdx = lines.findIndex((l) => /^providers:\s*$/.test(l));
  if (providersIdx === -1) {
    return {
      path,
      backup: null,
      changed: false,
      reason: "no top-level `providers:` block found",
      snippet: hermesSnippet(),
    };
  }

  // Find the end of the providers block: the next top-level key, or EOF.
  let end = lines.length;
  for (let i = providersIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    if (/^\S/.test(line) && !line.startsWith("#")) {
      end = i;
      break;
    }
  }

  // Already present at the right level? Then do nothing.
  const blockLines = lines.slice(providersIdx + 1, end);
  if (blockLines.some((l) => /^ {2}autark:\s*$/.test(l))) {
    return { path, backup: null, changed: false, reason: "an `autark` provider already exists" };
  }

  // Insert after the last non-blank line of the block, so we do not land in the
  // middle of a provider's own nested keys.
  let insertAt = end;
  while (insertAt > providersIdx + 1 && lines[insertAt - 1].trim() === "") {
    insertAt--;
  }

  // The snippet is ALREADY correctly indented for insertion: its first line is
  // `providers:` at column 0 and every other line is one level deeper. Dropping
  // the `providers:` line leaves a block that is already right, so we add NO
  // extra indentation. Adding any here nests `autark:` under the previous
  // provider, which stays valid YAML and silently does nothing.
  const block = hermesSnippet().split("\n").slice(1).join("\n");

  const out = [...lines.slice(0, insertAt), block, ...lines.slice(insertAt)];
  const bak = backup(path);
  writeFileSync(path, out.join("\n"));
  return { path, backup: bak, changed: true };
}

// ── Cursor / Claude Code: instructions only ───────────────────────────────

export function cursorSteps(apiKey) {
  return `1. Cursor → Settings → Models → API Keys
2. Under "Custom models", add:  autark-agent, autark-pro, autark-deep
3. Enable the "OpenAI API Key" toggle
4. Paste your key:              ${apiKey || "autark_sk_YOUR_KEY"}
5. Enable "Override OpenAI Base URL"
6. Set the base URL:            ${BASE_URL}
7. Click Verify

NOTE: this override is GLOBAL. While it is on, every Cursor request goes to
Autark. Turn it off to go back to Cursor's own models.`;
}

export function claudeCodeSteps(apiKey) {
  return `Claude Code speaks the Anthropic API, so it needs a translation proxy.

  export OPENAI_BASE_URL=${BASE_URL}
  export OPENAI_API_KEY=${apiKey || "autark_sk_YOUR_KEY"}
  export OPENAI_MODEL=autark-agent
  python claude_connect.py

  # then point Claude Code at the proxy
  export ANTHROPIC_BASE_URL=http://localhost:8080
  export ANTHROPIC_API_KEY=dummy-key
  claude

The proxy is a separate script; see https://autark.ai/integrations/claude-code`;
}
