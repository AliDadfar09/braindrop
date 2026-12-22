import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";

// Call AppKit directly so osascript needs no scripting additions or Finder automation.
const macPicker = `
ObjC.import("AppKit");
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
const picker = $.NSOpenPanel.openPanel;
picker.message = "Choose a repository to inspect in Braindrop";
picker.canChooseFiles = false;
picker.canChooseDirectories = true;
picker.canCreateDirectories = false;
picker.allowsMultipleSelection = false;
app.activateIgnoringOtherApps(true);
picker.runModal === $.NSModalResponseOK ? ObjC.unwrap(picker.URL.path) : "";
`;

// The native chooser supplies the path. No browser-controlled paths or script text.
export async function chooseFolder(platform = process.platform, run = promisify(execFile)) {
  const commands = {
    darwin: [["/usr/bin/osascript", "-l", "JavaScript", "-e", macPicker]],
    win32: [["powershell.exe", "-NoProfile", "-NoLogo", "-STA", "-Command",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose a repository for Braindrop'; $d.ShowNewFolderButton = $false; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }"]],
    linux: [
      ["zenity", "--file-selection", "--directory", "--title=Choose a repository for Braindrop"],
      ["kdialog", "--getexistingdirectory", ".", "--title", "Choose a repository for Braindrop"],
    ],
  };
  for (const [file, ...args] of commands[platform] ?? []) {
    try {
      const { stdout } = await run(file, args, { timeout: 120000, maxBuffer: 32768, windowsHide: true });
      const path = stdout.replace(/\r?\n$/, "");
      if (path === "") return null;
      if (!isAbsolute(path) || /[\r\n\0]/.test(path)) throw Error("Invalid directory");
      return path;
    } catch (err) {
      if (platform === "linux" && err.code === 1 && !err.stderr?.trim()) return null;
      if (err.code !== "ENOENT") break;
    }
  }
  throw Error("No folder picker available. Pass folder paths to braindrop serve.");
}
