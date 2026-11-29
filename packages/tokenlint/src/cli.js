import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditDirectory } from './scanner.js';
import { startUiServer } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.resolve(__dirname, '..', 'package.json');

function getVersion() {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  return pkg.version;
}

export function formatHelp() {
  return `tokenlint v${getVersion()}
Design system token, dark-mode parity, and WCAG 2.1 contrast auditor.

Usage:
  tokenlint check [dir] [--strict] [--json]
  tokenlint ui [dir] [--port 4325]
  tokenlint --help | --version

Commands:
  check [dir]   Audit CSS, Tailwind themes, tokens.json, and components (default dir: .)
  ui [dir]      Serve localhost swatch matrix and live WCAG contrast inspector

Options:
  --strict      Treat warnings (hardcoded colors, missing dark tokens) as exit code 2
  --json        Output structured JSON audit report
  --port <n>    Port for tokenlint ui on 127.0.0.1 (default: 4325, use 0 for random port)
  -h, --help    Show this help output
  -v, --version Show package version

Exit codes:
  0             Audit passed (or warnings only without --strict)
  1             Invalid CLI arguments or missing target directory
  2             Audit failed (errors found, or warnings found with --strict)
`;
}

function formatHumanReport(report, strict) {
  const lines = [];
  lines.push(`tokenlint report: ${report.directory}`);
  lines.push(
    `Scanned ${report.filesScanned} file(s) | Tokens: ${report.summary.declaredTokens} (${report.summary.colorTokens} color) | Dark parity: ${report.summary.darkParityCount}/${report.summary.rootColorTokens} | Pairs: ${report.summary.pairsChecked - report.summary.pairsFailed}/${report.summary.pairsChecked} AA pass`
  );

  if (report.issues.length === 0) {
    lines.push('No token or contrast issues found.');
    return lines.join('\n');
  }

  lines.push('');
  for (const issue of report.issues) {
    const tag = issue.severity === 'error' ? 'ERROR' : 'WARN ';
    lines.push(`  [${tag}] ${issue.file}:${issue.line}:${issue.column || 1} (${issue.rule}) ${issue.message}`);
  }
  lines.push('');
  lines.push(
    `Summary: ${report.summary.errors} error(s), ${report.summary.warnings} warning(s)${strict ? ' [strict mode]' : ''}`
  );
  return lines.join('\n');
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout || ((msg) => process.stdout.write(`${msg}\n`));
  const stderr = io.stderr || ((msg) => process.stderr.write(`${msg}\n`));

  const args = [...argv];
  if (args.includes('--help') || args.includes('-h')) {
    stdout(formatHelp().trimEnd());
    return { exitCode: 0 };
  }
  if (args.includes('--version') || args.includes('-v')) {
    stdout(getVersion());
    return { exitCode: 0 };
  }

  let command = 'check';
  if (args[0] === 'check' || args[0] === 'ui') {
    command = args.shift();
  }

  let targetDir = '.';
  let strict = false;
  let json = false;
  let port = 4325;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--strict') {
      strict = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--port') {
      const next = args[i + 1];
      if (next === undefined) {
        stderr('Missing numeric value for --port');
        return { exitCode: 1 };
      }
      port = Number(next);
      i += 1;
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg.startsWith('-')) {
      stderr(`Unknown flag: ${arg}`);
      return { exitCode: 1 };
    } else {
      targetDir = arg;
    }
  }

  try {
    if (command === 'ui') {
      const handle = await startUiServer(targetDir, { port, host: '127.0.0.1' });
      stdout(`tokenlint UI listening at ${handle.url}`);
      return { exitCode: 0, serverHandle: handle };
    }

    const report = auditDirectory(targetDir);
    const failed = report.summary.errors > 0 || (strict && report.summary.warnings > 0);
    if (json) {
      stdout(JSON.stringify({ ...report, strict, passed: !failed }, null, 2));
    } else {
      stdout(formatHumanReport(report, strict));
    }
    return { exitCode: failed ? 2 : 0, report };
  } catch (err) {
    stderr(err instanceof Error ? err.message : String(err));
    return { exitCode: 1 };
  }
}
