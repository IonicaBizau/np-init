#!/usr/bin/env node
"use strict";

const path = require("node:path")
    , readline = require("node:readline/promises")
    , { parseArgs, styleText } = require("node:util")
    , init = require("../lib")
    , { version } = require("../package.json")
    ;

const out = process.stderr;
const isTTY = Boolean(out.isTTY) && !process.env.CI;
const color = (style, text) => styleText(style, text, { stream: out });

const HELP = `
${color("bold", "np-init")} ${color("dim", `v${version}`)} — easily start a npm package from scratch.

${color("bold", "Usage")}
  $ np-init [name] [options]

${color("bold", "Options")}
  -d, --description <text>  The package description
  -D, --dir <path>          Where to create the project (default: ./<name>)
  -t, --template <name>     Main file template: function-export, class-export
                            (default: function-export)
  -y, --yes                 Don't prompt, use the defaults
  -h, --help                Show this help
  -v, --version             Show the version

${color("bold", "Examples")}
  $ np-init
  $ np-init my-package -d "Does amazing things"
  $ np-init my-package --dir . --template class-export
`;

const symbols = {
    ok: color("green", "✔")
  , fail: color("red", "✖")
  , skip: color("yellow", "↷")
  , frames: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
};

/**
 * A tiny step renderer: an animated spinner on TTYs, plain lines otherwise.
 */
class StepReporter {
    constructor () {
        this.current = null;
        this.timer = null;
        this.frame = 0;
        this.startedAt = 0;
    }

    start (title, index, total) {
        this.current = { title, counter: color("dim", `[${index + 1}/${total}]`) };
        this.startedAt = Date.now();
        if (!isTTY) { return; }
        this.render();
        this.timer = setInterval(() => this.render(), 80);
    }

    render () {
        const frame = color("cyan", symbols.frames[this.frame++ % symbols.frames.length]);
        out.write(`\r\x1b[2K${frame} ${this.current.counter} ${this.current.title}…`);
    }

    stop (symbol, note) {
        if (!this.current) { return; }
        clearInterval(this.timer);
        const ms = Date.now() - this.startedAt;
        const extra = note ? ` ${color("dim", note)}` : ms > 250 ? ` ${color("dim", `${ms}ms`)}` : "";
        out.write(`${isTTY ? "\r\x1b[2K" : ""}${symbol} ${this.current.counter} ${this.current.title}${extra}\n`);
        this.current = null;
    }
}

const ask = async (rl, question, def) => {
    const hint = def ? color("dim", ` (${def})`) : "";
    const answer = (await rl.question(`${color("cyan", "?")} ${color("bold", question)}${hint} `)).trim();
    return answer || def || "";
};

const validName = name => /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name) && name.length <= 214;

async function prompt (values) {
    const rl = readline.createInterface({ input: process.stdin, output: out });
    rl.on("SIGINT", () => {
        out.write(`\n${color("dim", "Aborted.")}\n`);
        process.exit(130);
    });
    try {
        let name = values.name;
        while (!name || !validName(name)) {
            if (name) {
                out.write(`  ${color("red", "Invalid npm package name:")} ${name} ${color("dim", "(lowercase, no spaces)")}\n`);
            }
            name = await ask(rl, "Package name:", values.name ? undefined : path.basename(process.cwd()).toLowerCase());
        }
        const description = values.description ?? await ask(rl, "Description:");
        const dir = values.dir ?? await ask(rl, "Directory:", `./${name.replace(/^@[^/]+\//, "")}`);
        return { ...values, name, description, dir };
    } finally {
        rl.close();
    }
}

async function main () {
    let parsed;
    try {
        parsed = parseArgs({
            allowPositionals: true
          , options: {
                description: { type: "string", short: "d" }
              , dir: { type: "string", short: "D" }
              , template: { type: "string", short: "t", default: "function-export" }
              , yes: { type: "boolean", short: "y", default: false }
              , help: { type: "boolean", short: "h", default: false }
              , version: { type: "boolean", short: "v", default: false }
            }
        });
    } catch (err) {
        out.write(`${symbols.fail} ${err.message}\n${color("dim", "Run `np-init --help` for usage.")}\n`);
        return 2;
    }

    const { values, positionals } = parsed;
    if (values.help) { process.stdout.write(HELP); return 0; }
    if (values.version) { process.stdout.write(`${version}\n`); return 0; }

    let opts = { ...values, name: positionals[0] };
    const interactive = !values.yes && process.stdin.isTTY && out.isTTY;

    out.write(`\n${color(["bold", "magenta"], "np-init")} ${color("dim", `v${version}`)}\n\n`);

    if (interactive) {
        try {
            opts = await prompt(opts);
        } catch (err) {
            if (err.name !== "AbortError") { throw err; }
            out.write(`\n${color("dim", "Aborted.")}\n`);
            return 130;
        }
        out.write("\n");
    } else if (!opts.name) {
        out.write(`${symbols.fail} A package name is required. ${color("dim", "Usage: np-init <name> [options]")}\n`);
        return 2;
    } else if (!validName(opts.name)) {
        out.write(`${symbols.fail} Invalid npm package name: ${opts.name}\n`);
        return 2;
    }

    const dirname = path.resolve(opts.dir || opts.name.replace(/^@[^/]+\//, ""));
    const reporter = new StepReporter();
    const startedAt = Date.now();

    const job = init({
        name: opts.name
      , description: opts.description || undefined
      , template: opts.template
      , dirname
    });

    job.on("step", ({ title, index, total }) => reporter.start(title, index, total));
    for (const { id } of init.STEPS) {
        job.on(id, data => {
            if (data && data.skipped) {
                return reporter.stop(symbols.skip, data.url ? "origin already set" : "no repository url");
            }
            reporter.stop(symbols.ok, id === "git_remote_add" && data ? data.url : "");
        });
    }

    try {
        const pack = await job.promise;
        const rel = path.relative(process.cwd(), dirname) || ".";
        const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
        out.write(`\n${color(["bold", "green"], "Done!")} Created ${color("bold", pack.name)} in ${color("cyan", rel)} ${color("dim", `(${secs}s)`)}\n`);
        out.write(`\n${color("dim", "Next steps:")}\n`);
        if (rel !== ".") { out.write(`  ${color("cyan", `cd ${rel}`)}\n`); }
        out.write(`  ${color("cyan", `$EDITOR ${pack.main || "index.js"}`)}\n\n`);
        return 0;
    } catch (err) {
        reporter.stop(symbols.fail);
        out.write(`\n${color(["bold", "red"], "Error:")} ${err.message}\n`);
        if (process.env.DEBUG) { out.write(`${color("dim", err.stack)}\n`); }
        return 1;
    }
}

main().then(code => { process.exitCode = code; });
