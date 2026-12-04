"use strict";

const fs = require("node:fs/promises")
    , os = require("node:os")
    , path = require("node:path")
    , { EventEmitter } = require("node:events")
    , { promisify } = require("node:util")
    , Gry = require("gry")
    , packy = require("packy")
    , jsTemplates = require("js-templates")
    , worder = require("worder")
    ;

const packyAsync = promisify(packy);

/**
 * The ordered list of steps `init` goes through. Each step emits a `step`
 * event (with `{ id, title, index, total }`) before it starts and its own
 * event name (e.g. `repo_created`) once it finished.
 */
const STEPS = [
    { id: "repo_created", title: "Creating the git repository" }
  , { id: "package_written", title: "Writing package.json" }
  , { id: "packy_done", title: "Applying package.json defaults" }
  , { id: "files_written", title: "Generating source files" }
  , { id: "after_init_handler", title: "Running the afterInit handler" }
  , { id: "git_add", title: "Staging files" }
  , { id: "git_commit", title: "Creating the initial commit" }
  , { id: "git_remote_add", title: "Adding the git remote" }
];

/**
 * Resolves a path, expanding a leading `~` to the home directory.
 */
const resolvePath = p => path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));

/**
 * Loads an optional user config module (e.g. `~/.np-init.js`). A missing file
 * is fine; any other error (e.g. a syntax error) is surfaced.
 */
const loadOptional = file => {
    try {
        return require(resolvePath(file));
    } catch (err) {
        if (err.code === "MODULE_NOT_FOUND" && String(err.message).includes(resolvePath(file))) {
            return {};
        }
        throw err;
    }
};

const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Deep-merges `defaults` into `obj` without overriding values already set in `obj`.
 */
const withDefaults = (obj = {}, defaults = {}) => {
    const out = { ...obj };
    for (const [key, value] of Object.entries(defaults)) {
        if (out[key] === undefined || out[key] === null) {
            out[key] = isPlainObject(value) ? withDefaults({}, value) : value;
        } else if (isPlainObject(out[key]) && isPlainObject(value)) {
            out[key] = withDefaults(out[key], value);
        }
    }
    return out;
};

const getFullName = async () => {
    try {
        const { default: fullname } = await import("fullname");
        return await fullname();
    } catch {
        return undefined;
    }
};

const writeFile = async (file, content) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
};

/**
 * Runs a user handler that either accepts a callback or returns a promise.
 */
const runHandler = (handler, ...args) => new Promise((resolve, reject) => {
    if (typeof handler !== "function") {
        return resolve();
    }
    const done = err => err ? reject(err) : resolve();
    try {
        const result = handler(...args, done);
        if (result && typeof result.then === "function") {
            result.then(() => resolve(), reject);
        } else if (handler.length <= args.length) {
            // The handler does not accept a callback.
            resolve();
        }
    } catch (err) {
        reject(err);
    }
});

const git = (repo, args) => new Promise((resolve, reject) => {
    repo.exec(args, (err, stdout) => err ? reject(err) : resolve(stdout));
});

/**
 * init
 * Inits a new `npm` package.
 *
 * @name init
 * @function
 * @param {Object} options An object containing the following fields:
 *
 *  - `name` (String): The package name. This is **required**.
 *  - `template` (String): The template name to be used (check out
 *    [`js-templates`](https://github.com/IonicaBizau/js-templates)). Defaults to `function-export`.
 *  - `exampleFile` (String): The example file path (default: `example/index.js`).
 *  - `exampleTemplate` (String): The example template (default: `"example"`).
 *  - `description` (String): The package description.
 *  - `dirname` (String): The path to the directory where to create the project (default: the current directory).
 *  - `pack` (Object): The `package.json` information.
 *
 * @param {Function} callback The callback function (optional), called with `(err, packageJson)`.
 * @returns {EventEmitter} An event emitter emitting the following events:
 *
 *  - `step` (step): Before each step starts: `{ id, title, index, total }`.
 *  - `repo_created` (data): After the repository was created.
 *  - `package_written` (data): After the package.json was written.
 *  - `packy_done` (data): After the defaults in `package.json` were set. Note you can do this using [`packy`](https://github.com/IonicaBizau/packy).
 *  - `files_written` (data): After the source and example files were generated.
 *  - `after_init_handler` (data): After the `afterInit` handler was executed.
 *  - `git_add` (data): After `git add .` was executed.
 *  - `git_commit` (data): After `git commit ...` was executed.
 *  - `git_remote_add` (data): After `git remote add ...` was executed (or skipped, when there is no repository url).
 *  - `done` (packageJson): When everything is done.
 *
 *  The returned emitter also has a `promise` property resolving with the final `package.json` content.
 */
module.exports = function init(options, callback) {
    const ev = new EventEmitter();

    ev.promise = run(options, ev);
    ev.promise.then(
        pack => {
            ev.emit("done", pack);
            if (callback) { callback(null, pack); }
        }
      , err => {
            if (callback) { return callback(err); }
            if (ev.listenerCount("error")) { ev.emit("error", err); }
        }
    );

    return ev;
};

module.exports.STEPS = STEPS;

async function run(options, ev) {
    options = withDefaults(options, {
        pack: {}
      , template: "function-export"
      , exampleFile: "example/index.js"
      , exampleTemplate: "example"
      , dirname: "."
    });

    // Let the event loop tick so listeners can be attached first.
    await Promise.resolve();

    if (!options.name) {
        throw new Error("The package name is mandatory.");
    }

    const handlers = loadOptional("~/.np-init.js");
    const cwd = resolvePath(options.dirname);
    const packagePath = path.join(cwd, "package.json");
    const repo = new Gry(cwd);

    let index = 0;
    const step = async (id, fn) => {
        const { title } = STEPS.find(s => s.id === id);
        ev.emit("step", { id, title, index: index++, total: STEPS.length });
        const data = await fn();
        ev.emit(id, data);
        return data;
    };

    // mkdir -p && git init (re-running `git init` in an existing repository is safe)
    await step("repo_created", async () => {
        await fs.mkdir(cwd, { recursive: true });
        return git(repo, ["init"]);
    });

    // npm init
    await step("package_written", async () => {
        const description = options.description || "";
        const keywords = [...new Set(
            worder(`${options.name} ${description}`).map(w => w.toLowerCase())
        )];

        const pack = withDefaults({
            name: options.name
          , description: options.description
          , keywords
          , license: "MIT"
          , ...options.pack
        }, {
            version: "1.0.0"
          , main: "lib/index.js"
          , scripts: {
                test: "echo \"Error: no test specified\" && exit 1"
            }
          , author: await getFullName()
        });

        await fs.writeFile(packagePath, `${JSON.stringify(pack, null, 2)}\n`);
        return pack;
    });

    // packy
    const pack = await step("packy_done", async () => {
        await packyAsync(packagePath, loadOptional("~/.packy"));
        return JSON.parse(await fs.readFile(packagePath, "utf8"));
    });
    repo.packageJson = pack;

    await step("files_written", async () => {
        const mainFile = path.join(cwd, pack.main || "index.js");
        const exampleFile = path.join(cwd, options.exampleFile);
        await writeFile(mainFile, jsTemplates(options.template, options.name, options.description) || "");
        await writeFile(exampleFile, jsTemplates(options.exampleTemplate, options.name) || "");
        return { files: [mainFile, exampleFile] };
    });

    await step("after_init_handler", () => runHandler(handlers.afterInit, repo));
    await step("git_add", () => git(repo, ["add", "."]));
    await step("git_commit", () => git(repo, ["commit", "-m", "Initial commit. :rocket:"]));

    await step("git_remote_add", async () => {
        const url = pack.repository && (typeof pack.repository === "string" ? pack.repository : pack.repository.url);
        if (typeof url !== "string" || !url) {
            return { skipped: true };
        }
        const remotes = (await git(repo, ["remote"])).split("\n");
        if (remotes.includes("origin")) {
            return { skipped: true, url };
        }
        await git(repo, ["remote", "add", "origin", url]);
        return { url };
    });

    return pack;
}
