// Sambungan ke VS Code (dan turunannya: Cursor, Windsurf, Antigravity). Semua logika ada di ./core supaya bisa dites tanpa editor.
// Startup sengaja ringan: aktivasi hanya mendaftarkan perintah dan item status bar; pemeriksaan pertama baru jalan 3 detik kemudian.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import * as vscode from "vscode";
import { buildCommandLine } from "./core/cli-command";
import { checkNode } from "./core/node-check";
import { extractPairingUrl } from "./core/pair-output";
import { pairingHtml } from "./core/qr-html";
import { barState, fetchStatus, readControlToken } from "./core/status";

const DAEMON_PORT = Number(process.env.AGENTMON_PORT) || 47821;

/** Mematikan proses beserta anak-anaknya: dijalankan lewat shell, jadi di Windows kill() biasa hanya menghentikan cmd. */
function killTree(child: ChildProcess): void {
  if (process.platform === "win32" && child.pid !== undefined) execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
  else child.kill();
}

function nodeVersion(): Promise<string | undefined> {
  return new Promise((done) => execFile("node", ["--version"], { timeout: 5000, windowsHide: true }, (error, stdout) => done(error ? undefined : String(stdout))));
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("AgentMon");
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  bar.command = "agentmon.status";
  bar.text = "AgentMon";
  bar.show();
  context.subscriptions.push(output, bar);

  const cliSetting = () => vscode.workspace.getConfiguration("agentmon").get<string>("cliCommand", "npx -y @agentmon/bridge");

  const refresh = async () => {
    const token = readControlToken(process.env);
    const view = barState(token ? await fetchStatus(DAEMON_PORT, token) : undefined, token !== undefined);
    bar.text = view.text;
    bar.tooltip = view.tooltip;
    bar.backgroundColor = view.warning ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
  };
  const seconds = Math.max(2, vscode.workspace.getConfiguration("agentmon").get<number>("statusIntervalSeconds", 5));
  const first = setTimeout(() => void refresh(), 3000);
  const timer = setInterval(() => void refresh(), seconds * 1000);
  context.subscriptions.push({ dispose: () => (clearTimeout(first), clearInterval(timer)) });

  async function ensureNode(): Promise<boolean> {
    const check = checkNode(await nodeVersion());
    if (check.ok) return true;
    const open = "Buka nodejs.org";
    if ((await vscode.window.showErrorMessage(check.message, open)) === open) void vscode.env.openExternal(vscode.Uri.parse("https://nodejs.org"));
    return false;
  }

  function run(sub: "setup" | "pair", extra: string[], onOutput?: (text: string) => void): ChildProcess | undefined {
    const built = buildCommandLine(cliSetting(), sub, extra);
    if (!built.ok) {
      void vscode.window.showErrorMessage(built.message);
      return undefined;
    }
    output.show(true);
    output.appendLine(`> ${built.line.replace(/[0-9a-f]{64}/gi, "***")}`);
    const child = spawn(built.line, { shell: true, windowsHide: true });
    const handle = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      onOutput?.(text);
      // Alamat pairing memuat rahasia sekali pakai: tidak dicatat di log.
      output.append(text.replace(/https?:\/\/\S+#\S+/g, "[alamat pairing disembunyikan]"));
    };
    child.stdout?.on("data", handle);
    child.stderr?.on("data", handle);
    return child;
  }

  let activePair: vscode.WebviewPanel | undefined;

  context.subscriptions.push(
    vscode.commands.registerCommand("agentmon.setup", async () => {
      if (!(await ensureNode())) return;
      const child = run("setup", ["--no-pair"]);
      child?.on("close", (code) => {
        void (code === 0 ? vscode.window.showInformationMessage("AgentMon: setup selesai. Lanjutkan dengan \"AgentMon: Pair device\".") : vscode.window.showErrorMessage(`AgentMon: setup gagal (kode ${code}). Lihat panel keluaran AgentMon.`));
        void refresh();
      });
    }),
    vscode.commands.registerCommand("agentmon.pair", async () => {
      if (activePair) {
        activePair.reveal();
        return;
      }
      if (!(await ensureNode())) return;
      let collected = "";
      let panel: vscode.WebviewPanel | undefined;
      const child = run("pair", [], (text) => {
        collected += text;
        if (panel) return;
        const url = extractPairingUrl(collected);
        if (!url) return;
        panel = vscode.window.createWebviewPanel("agentmonPair", "AgentMon: Pair device", vscode.ViewColumn.Beside, { enableScripts: false });
        activePair = panel;
        panel.onDidDispose(() => {
          activePair = undefined;
          if (child) killTree(child);
        });
        void pairingHtml(url).then((html) => {
          if (panel) panel.webview.html = html;
        });
      });
      child?.on("close", (code) => {
        panel?.dispose();
        if (code === 0) void vscode.window.showInformationMessage("AgentMon: HP terpasang.");
        else if (!panel) void vscode.window.showErrorMessage("AgentMon: pairing gagal. Lihat panel keluaran AgentMon.");
      });
    }),
    vscode.commands.registerCommand("agentmon.status", async () => {
      await refresh();
      output.show(true);
      output.appendLine(String(bar.tooltip ?? bar.text));
    }),
  );
}

export function deactivate(): void {
  // Tidak ada yang perlu dibersihkan selain langganan di activate.
}
