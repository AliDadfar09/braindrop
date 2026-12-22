import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";

// The native chooser supplies the path. No browser-controlled paths or script text.
export async function chooseFolder(platform = process.platform, run = promisify(execFile)) {
  const commands = {
    darwin: [["/usr/bin/osascript", "-e",
      'try\nreturn POSIX path of (choose folder with prompt "Choose a repository to inspect in Braindrop")\non error number -128\nreturn ""\nend try']],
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
