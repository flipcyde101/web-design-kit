import { renderProjectCards, startPreviewServer } from './index.js';

export const VERSION = '0.1.0';

const HELP_TEXT = `ogforge v${VERSION} - Social preview card generator (SVG + pure-Node PNG)

Usage:
  ogforge render [projectDir] [options]
  ogforge preview [projectDir] [--port 4324]
  ogforge --help | --version

Render Options:
  --preset <github|og|hero>           Card dimensions preset (default: github)
                                      github=1280x640, og=1200x630, hero=1600x900
  --theme <midnight|ember|emerald|slate>
                                      Visual palette theme (default: midnight)
  --title <text>                      Override card title (defaults to package.json name)
  --subtitle <text>                   Override subtitle (defaults to package.json description)
  --cmd <cliCmd>                      Override CLI command snippet
  --badge <text>                      Override badge label (defaults to package.json version)
  --out-dir <dir>                     Output directory (defaults to projectDir)
  --json                              Print structured JSON summary

Preview Options:
  --port <number>                     Local studio HTTP port (default: 4324, 0 for random)
`;

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const valueFlags = new Set([
    '--preset',
    '--theme',
    '--title',
    '--subtitle',
    '--cmd',
    '--badge',
    '--out-dir',
    '--port'
  ]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '--version' || arg === '-v') {
      flags.version = true;
      continue;
    }
    if (arg === '--json') {
      flags.json = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const k = arg.slice(0, eqIdx);
        const v = arg.slice(eqIdx + 1);
        flags[k.slice(2)] = v;
        continue;
      }
      if (valueFlags.has(arg)) {
        if (i + 1 >= argv.length) {
          throw new Error(`Missing value for flag ${arg}`);
        }
        flags[arg.slice(2)] = argv[++i];
        continue;
      }
      throw new Error(`Unknown option: ${arg}`);
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

export async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    io.stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  const { positionals, flags } = parsed;

  if (flags.version) {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }

  if (flags.help || positionals.length === 0) {
    io.stdout.write(HELP_TEXT);
    return 0;
  }

  const command = positionals[0];
  const projectDir = positionals[1] || '.';

  try {
    if (command === 'render') {
      const result = renderProjectCards({
        projectDir,
        outDir: flags['out-dir'],
        preset: flags.preset || 'github',
        theme: flags.theme || 'midnight',
        title: flags.title,
        subtitle: flags.subtitle,
        cmd: flags.cmd,
        badge: flags.badge
      });

      if (flags.json) {
        io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        io.stdout.write(
          `Rendered ${result.name} (${result.preset} ${result.width}x${result.height}, theme=${result.theme})\n` +
          `  SVG: ${result.svgPath} (${result.svgBytes} B)\n` +
          `  PNG: ${result.pngPath} (${result.pngBytes} B)\n`
        );
      }
      return 0;
    }

    if (command === 'preview') {
      const port = flags.port !== undefined ? Number(flags.port) : 4324;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid --port value: ${flags.port}`);
      }
      const studio = await startPreviewServer({
        projectDir,
        port,
        overrides: {
          title: flags.title,
          subtitle: flags.subtitle,
          cmd: flags.cmd,
          badge: flags.badge
        }
      });
      io.stdout.write(`ogforge studio listening at ${studio.url}\n`);

      await new Promise((resolve) => {
        const shutdown = async () => {
          await studio.close();
          resolve();
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      });
      return 0;
    }

    io.stderr.write(`Unknown command "${command}". Run "ogforge --help" for usage.\n`);
    return 1;
  } catch (err) {
    io.stderr.write(`Error: ${err.message}\n`);
    return 1;
  }
}
