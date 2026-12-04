## Documentation

You can see below the API reference of this module.

### STEPS

The ordered list of steps `init` goes through. Each step emits a `step`
event (with `{ id, title, index, total }`) before it starts and its own
event name (e.g. `repo_created`) once it finished.

### resolvePath

Resolves a path, expanding a leading `~` to the home directory.

### loadOptional

Loads an optional user config module (e.g. `~/.np-init.js`). A missing file
is fine; any other error (e.g. a syntax error) is surfaced.

### withDefaults

Deep-merges `defaults` into `obj` without overriding values already set in `obj`.

### runHandler

Runs a user handler that either accepts a callback or returns a promise.

### `init(options, callback)`
Inits a new `npm` package.

#### Params
- **Object** `options`: An object containing the following fields:
 - `name` (String): The package name. This is **required**.
 - `template` (String): The template name to be used (check out
   [`js-templates`](https://github.com/IonicaBizau/js-templates)). Defaults to `function-export`.
 - `exampleFile` (String): The example file path (default: `example/index.js`).
 - `exampleTemplate` (String): The example template (default: `"example"`).
 - `description` (String): The package description.
 - `dirname` (String): The path to the directory where to create the project (default: the current directory).
 - `pack` (Object): The `package.json` information.
- **Function** `callback`: The callback function (optional), called with `(err, packageJson)`.

#### Return
- **EventEmitter** An event emitter emitting the following events:
 - `step` (step): Before each step starts: `{ id, title, index, total }`.
 - `repo_created` (data): After the repository was created.
 - `package_written` (data): After the package.json was written.
 - `packy_done` (data): After the defaults in `package.json` were set. Note you can do this using [`packy`](https://github.com/IonicaBizau/packy).
 - `files_written` (data): After the source and example files were generated.
 - `after_init_handler` (data): After the `afterInit` handler was executed.
 - `git_add` (data): After `git add .` was executed.
 - `git_commit` (data): After `git commit ...` was executed.
 - `git_remote_add` (data): After `git remote add ...` was executed (or skipped, when there is no repository url).
 - `done` (packageJson): When everything is done.

 The returned emitter also has a `promise` property resolving with the final `package.json` content.

