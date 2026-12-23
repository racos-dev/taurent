import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// These lists record current platform-only registrations and are the only
// hand-maintained inventory. Shared command names are never listed here.
const platformOnly = {
  desktop: [
    'add_peers', 'save_torrent_file', 'transfer_rss_rules',
    'get_path_mappings', 'set_path_mappings', 'resolve_local_path', 'open_local_path',
    'reveal_local_item', 'sync_menu_state', 'sync_native_ui_labels',
    'exit_app', 'get_pending_torrent_files', 'get_pending_native_ui_actions',
    'get_pending_view_actions', 'set_view_listeners_ready', 'reset_view_listeners_ready',
    'get_download_completion_notifications_enabled', 'set_download_completion_notifications_enabled',
  ],
  mobile: [],
};

const platforms = Object.keys(platformOnly);
const lib = (platform) => `apps/${platform}/src-tauri/src/lib.rs`;
const sources = Object.fromEntries(platforms.map((platform) => [
  platform, readFileSync(new URL(`../../${lib(platform)}`, import.meta.url), 'utf8'),
]));

function registrations(platform, source) {
  const rust = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  const handlers = [...rust.matchAll(/\bgenerate_handler\s*!\s*\[/g)];
  assert.equal(handlers.length, 1, `Expected exactly one generate_handler![] in ${lib(platform)}`);

  const commands = new Map();
  let start = handlers[0].index + handlers[0][0].length;
  let depth = 1;
  for (let i = start; i < rust.length; i++) {
    if (rust[i] === '[') depth++;
    if (rust[i] === ']') depth--;
    if (depth !== 0 && !(depth === 1 && rust[i] === ',')) continue;

    const entry = rust.slice(start, i).trim();
    if (entry || depth) {
      const match = /^((?:#\s*\[[^\]]*\]\s*)*)(?:\w+\s*::\s*)*([a-zA-Z_]\w*)$/.exec(entry);
      assert.ok(match, `Unsupported registration in ${lib(platform)}: ${entry}`);
      const [, attributes, name] = match;
      const gated = /\[\s*cfg(?:_attr)?\b/.test(attributes);
      commands.set(name, commands.get(name) || !gated);
    }
    if (!depth) return commands;
    start = i + 1;
  }
  assert.fail(`Unclosed generate_handler![] in ${lib(platform)}`);
}

function checkParity(files) {
  const desktop = registrations('desktop', files.desktop);
  const mobile = registrations('mobile', files.mobile);
  for (const [platform, commands, other] of [['desktop', desktop, mobile], ['mobile', mobile, desktop]]) {
    for (const name of platformOnly[platform]) {
      assert.ok(commands.has(name), `Register ${name} in ${lib(platform)} or remove the stale platform-only entry`);
      assert.ok(!other.has(name), `${name} exists on both platforms. Remove it from the ${platform}-only list`);
      commands.delete(name);
    }
  }
  for (const name of new Set([...desktop.keys(), ...mobile.keys()])) {
    for (const [platform, commands] of Object.entries({ desktop, mobile })) {
      assert.ok(commands.get(name), `Register ${name} unconditionally in ${lib(platform)} or add it to the appropriate platform-only list`);
    }
  }
}

test('desktop and mobile register the same shared Tauri commands', () => checkParity(sources));

function checkMobileBridge(source) {
  const commands = registrations('mobile', source);
  for (const file of ['adapters/mobile-tauri.ts', 'sharedBridge.ts']) {
    const url = new URL(`../../packages/bridge/src/${file}`, import.meta.url);
    const bridge = ts.createSourceFile(file, readFileSync(url, 'utf8'), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'invoke') {
        const [command] = node.arguments;
        assert.ok(command && ts.isStringLiteralLike(command), `Expected a literal command in ${file}`);
        assert.ok(commands.get(command.text), `Register ${command.text} unconditionally in ${lib('mobile')}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(bridge);
  }
}

test('mobile registers every command invoked by its bridge', () => checkMobileBridge(sources.mobile));

for (const name of ['session_health_check', 'get_torrent_files']) {
  test(`detects a missing mobile bridge command: ${name}`, () => {
    const fixture = sources.mobile.replace(new RegExp(`(?:\\w+::)*${name},`), '');
    assert.throws(() => checkMobileBridge(fixture), new RegExp(`Register ${name} unconditionally`));
  });
}

for (const platform of platforms) {
  for (const [change, replacement] of Object.entries({
    removed: '',
    commented: '// $&',
    gated: '#[cfg(any(target_os = "linux", target_os = "android"))] $&',
  })) {
    test(`detects a ${change} shared command on ${platform}`, () => {
      const fixture = sources[platform].replace(/\b(?:\w+::)*get_torrent_list,/, replacement);
      assert.throws(() => checkParity({ ...sources, [platform]: fixture }),
        new RegExp(`Register get_torrent_list unconditionally in ${lib(platform)}`));
    });
  }
}
