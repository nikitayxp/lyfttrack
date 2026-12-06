const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

module.exports = function createSourceLoader(replacements = {}, globals = {}, workspace = 'app') {
  const cache = new Map();
  const root = path.resolve(__dirname, '../..');
  const aliasRoot = path.join(root, workspace, 'src');

  function load(file) {
    const requested = path.resolve(root, file);
    const absolutePath = ['', '.ts', '.tsx'].map(extension => requested + extension)
      .find(candidate => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) ?? requested;
    if (cache.has(absolutePath)) return cache.get(absolutePath).exports;
    const source = fs.readFileSync(absolutePath, 'utf8');
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const sourceModule = { exports: {} };
    cache.set(absolutePath, sourceModule);

    function sourceRequire(name) {
      if (Object.hasOwn(replacements, name)) return replacements[name];
      if (name.startsWith('@/')) {
        return load(path.join(aliasRoot, name.slice(2)));
      }
      if (name.startsWith('.')) {
        return load(path.resolve(path.dirname(absolutePath), name));
      }
      return require(name);
    }

    vm.runInNewContext(compiled, {
      require: sourceRequire,
      module: sourceModule,
      exports: sourceModule.exports,
      console,
      Error,
      window: globals.window,
      URL,
      URLSearchParams,
      __DEV__: globals.__DEV__ ?? false,
      process: globals.process ?? process,
      Date: globals.Date ?? Date,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      ...globals,
    }, { filename: absolutePath });
    return sourceModule.exports;
  }

  return load;
};
