import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseFolder } from "../src/lib/picker.js";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

test("desktop pickers return literal selected folder paths or cancel without running repository commands", async () => {
  const folder = resolve("user $HOME with spaces");
  for (const [os, command] of [["darwin", "/usr/bin/osascript"], ["linux", "zenity"], ["win32", "powershell.exe"]]) {
    const selected = await chooseFolder(os, async (file, args, options) => {
      assert.equal(file, command);
      assert.ok(!args.join(" ").includes(folder));
      assert.equal(options.shell, undefined);
      assert.ok(options.timeout);
      return { stdout: folder + "\r\n" };
    });
    assert.equal(selected, folder);
    assert.equal(await chooseFolder(os, async () => ({ stdout: "\n" })), null);
    await assert.rejects(chooseFolder(os, async () => ({ stdout: "../bad" })), /No folder picker/);
  }
});
test("Linux can fall back to KDialog and handles missing tools without echoing host paths", async () => {
  const missing = () => { throw Object.assign(Error("/private/path"), { code: "ENOENT" }); };
  const result = await chooseFolder("linux", (cmd) => cmd === "zenity" ? missing() : { stdout: resolve("demo") });
  assert.equal(result, resolve("demo"));
  assert.equal(await chooseFolder("linux", async () => { throw { code: 1 }; }), null);
  await assert.rejects(chooseFolder("linux", missing), /^Error: No folder picker/);
});

test("macOS picker requests one existing directory, handles Unicode and ignores the URL on cancel", async () => {
  const path = resolve("مسار with spaces");
  for (const selected of [true, false]) {
    const picker = { runModal: selected ? 1 : 0, get URL() { assert.ok(selected); return { path }; } };
    const result = await chooseFolder("darwin", async (_, args) => {
      assert.deepEqual(args.slice(0, 3), ["-l", "JavaScript", "-e"]);
      const stdout = runInNewContext(args[3], {
        ObjC: { import: name => assert.equal(name, "AppKit"), unwrap: value => value },
        $: { NSApplication: { sharedApplication: { setActivationPolicy() {}, activateIgnoringOtherApps() {} } },
          NSOpenPanel: { openPanel: picker }, NSModalResponseOK: 1 },
      });
      return { stdout: stdout + "\n" };
    });
    assert.equal(result, selected ? path : null);
    assert.equal(picker.canChooseFiles, false);
    assert.equal(picker.canChooseDirectories, true);
    assert.equal(picker.allowsMultipleSelection, false);
    assert.equal(picker.canCreateDirectories, false);
  }
});
