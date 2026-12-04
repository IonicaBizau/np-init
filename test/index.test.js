"use strict";

const test = require("node:test")
    , assert = require("node:assert/strict")
    , fs = require("node:fs")
    , os = require("node:os")
    , path = require("node:path")
    , { execFileSync } = require("node:child_process")
    , init = require("../lib")
    ;

// Isolate from the user's ~/.np-init.js, ~/.packy and git config.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "np-init-home-"));
process.env.HOME = home;
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Test User";
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "test@example.com";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "np-init-"));

test("requires a name", async () => {
    await assert.rejects(init({}).promise, /name is mandatory/);
});

test("creates a package, emitting every step in order", async () => {
    const dirname = path.join(tmp(), "nested", "foo");
    const job = init({ name: "foo", description: "A test package", dirname });
    const steps = [];
    job.on("step", s => steps.push(s.id));

    const pack = await job.promise;

    assert.deepEqual(steps, init.STEPS.map(s => s.id));
    assert.equal(pack.name, "foo");
    assert.equal(pack.version, "1.0.0");
    assert.deepEqual(pack.keywords, ["foo", "a", "test", "package"]);
    assert.ok(fs.existsSync(path.join(dirname, "lib/index.js")));
    assert.ok(fs.existsSync(path.join(dirname, "example/index.js")));

    const log = execFileSync("git", ["log", "--oneline"], { cwd: dirname, encoding: "utf8" });
    assert.match(log, /Initial commit/);
    const files = execFileSync("git", ["ls-files"], { cwd: dirname, encoding: "utf8" }).trim().split("\n").sort();
    assert.deepEqual(files, ["example/index.js", "lib/index.js", "package.json"]);
});

test("works in an existing directory and supports callbacks", (t, done) => {
    init({ name: "bar", dirname: tmp(), pack: { repository: { url: "https://example.com/bar.git" } } }, (err, pack) => {
        assert.ifError(err);
        assert.equal(pack.description, undefined);
        assert.ok(!pack.keywords.includes("undefined"));
        done();
    });
});

test("the CLI runs non-interactively", () => {
    const cwd = tmp();
    const cli = path.join(__dirname, "../bin/np-init.js");
    execFileSync(process.execPath, [cli, "baz", "-d", "Baz it", "-y"], { cwd, stdio: "pipe" });
    const pack = JSON.parse(fs.readFileSync(path.join(cwd, "baz/package.json"), "utf8"));
    assert.equal(pack.description, "Baz it");
});
