import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";

const root = new URL("../src/", import.meta.url);
export const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

// Resolve the project's TypeScript modules and JSON aliases in this test process.
export const registerProject = () => registerHooks({
  resolve(id, ctx, next) {
    if (id.startsWith("@/config/")) {
      return { url: new URL(id.slice(2), root).href, importAttributes: { type: "json" }, shortCircuit: true };
    }
    if (ctx.parentURL?.startsWith(root.href) && (id.startsWith("./") || id.startsWith("../"))) {
      return { url: new URL(id + (id === "./store" ? ".tsx" : ".ts"), ctx.parentURL).href, shortCircuit: true };
    }
    return next(id, ctx);
  },
  load(url, ctx, next) {
    if (!url.startsWith(root.href) || !/\.tsx?$/.test(url)) return next(url, ctx);
    const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
      fileName: url,
    }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
});
