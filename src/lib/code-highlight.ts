// Security: Shiki's output is generator-escaped; nothing else reaches the DOM as HTML.
import type { GrammarState, HighlighterCore } from "shiki/core";
// Shiki's package entry registers every grammar and theme (hundreds of chunks), so each one is imported on its own.
const LIGHT_THEME = "github-light-default";
const DARK_THEME = "github-dark-default";
const grammarLoaders = {
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  json5: () => import("shiki/langs/json5.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  fish: () => import("shiki/langs/fish.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  sass: () => import("shiki/langs/sass.mjs"),
  less: () => import("shiki/langs/less.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  mdx: () => import("shiki/langs/mdx.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  proto: () => import("shiki/langs/proto.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  wasm: () => import("shiki/langs/wasm.mjs"),
};
type GrammarFile = keyof typeof grammarLoaders;
const grammarAlias: Record<string, GrammarFile> = {
  js: "javascript", node: "javascript",
  ts: "typescript",
  sh: "bash", zsh: "bash", shell: "bash",
  ps1: "powershell",
  py: "python",
  htm: "html",
  yml: "yaml",
  md: "markdown",
  svg: "xml",
  "c++": "cpp", cc: "cpp", cxx: "cpp",
  cs: "csharp", "c#": "csharp",
  rs: "rust",
  golang: "go",
  rb: "ruby",
  kt: "kotlin",
  gql: "graphql",
  protobuf: "proto",
  docker: "dockerfile",
  make: "makefile",
};
const PLAIN_LANGS = new Set(["", "text", "txt", "plaintext", "plain"]);
let highlighterPromise: Promise<HighlighterCore> | undefined;
const grammarLoading = new Map<string, Promise<void>>();

function grammarFile(lang: string): GrammarFile | undefined {
  const alias = grammarAlias[lang];
  if (alias) return alias;
  return Object.prototype.hasOwnProperty.call(grammarLoaders, lang) ? lang as GrammarFile : undefined;
}

function getHighlighter(): Promise<HighlighterCore> {
  if (highlighterPromise) return highlighterPromise;
  const created = (async () => {
    const { createHighlighterCore } = await import("shiki/core");
    const { createJavaScriptRegexEngine } = await import("shiki/engine/javascript");
    return createHighlighterCore({
      themes: [
        import("shiki/themes/github-light-default.mjs").then((mod) => mod.default),
        import("shiki/themes/github-dark-default.mjs").then((mod) => mod.default),
      ],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })().catch((error: unknown) => {
    highlighterPromise = undefined;
    throw error;
  });
  highlighterPromise = created;
  return created;
}

function loadGrammar(highlighter: HighlighterCore, file: GrammarFile): Promise<void> {
  const pending = grammarLoading.get(file);
  if (pending) return pending;
  const next = grammarLoaders[file]().then((mod) => highlighter.loadLanguage(mod.default)).catch((error: unknown) => {
    grammarLoading.delete(file);
    throw error;
  });
  grammarLoading.set(file, next);
  return next;
}

/** The highlighter with the fence's grammar loaded, and the language name Shiki knows it by. */
async function ready(lang: string): Promise<{ highlighter: HighlighterCore; lang: string }> {
  const highlighter = await getHighlighter();
  const requested = lang.trim().toLowerCase();
  const plain = PLAIN_LANGS.has(requested);
  const file = plain ? undefined : grammarFile(requested);
  if (!plain && !file) throw new Error(`No bundled grammar for ${requested}`);
  if (file) await loadGrammar(highlighter, file);
  return { highlighter, lang: file ?? "text" };
}

const renderOptions = (lang: string) => ({
  lang,
  themes: { light: LIGHT_THEME, dark: DARK_THEME },
  defaultColor: "light-dark()" as const,
});

export async function highlightFence(code: string, lang: string): Promise<string> {
  const loaded = await ready(lang);
  return loaded.highlighter.codeToHtml(code, renderOptions(loaded.lang));
}

/** Loads the highlighter and, when named, a grammar, so the first block that needs them does not wait. */
export async function warmHighlighter(lang?: string): Promise<void> {
  await (lang ? ready(lang) : getHighlighter());
}

/** A streaming block drawn as its `<pre>` shell and each line's inner HTML, so lines already drawn keep their markup. */
export interface StreamedCode {
  pre: { className: string; style: string };
  lines: string[];
}

/**
 * Colours a fence that is still being written, one call per update. Lines that ended keep the markup they were given;
 * only the line being written is tokenized again, from the grammar state the ended lines left. Text that does not
 * extend the previous update, or holds a carriage return, starts over.
 */
export async function createIncrementalHighlight(lang: string): Promise<(code: string) => StreamedCode> {
  const [{ highlighter, lang: known }, { hastToHtml }] = await Promise.all([ready(lang), import("shiki/core")]);
  const options = renderOptions(known);
  const preOf = (root: ReturnType<HighlighterCore["codeToHast"]>) => {
    const element = root.children[0];
    return element?.type === "element" ? element : undefined;
  };
  const shell = preOf(highlighter.codeToHast("", options))?.properties ?? {};
  const pre = { className: String(shell.class ?? "shiki"), style: String(shell.style ?? "") };
  const colourLine = (line: string, from: GrammarState | undefined) => {
    const root = highlighter.codeToHast(line, from ? { ...options, grammarState: from } : options);
    const code = preOf(root)?.children[0];
    const span = code?.type === "element" ? code.children[0] : undefined;
    return { html: span?.type === "element" ? hastToHtml({ type: "root", children: span.children }) : "", state: highlighter.getLastGrammarState(root) };
  };
  let previous = "";
  let state: GrammarState | undefined;
  const ended: string[] = [];

  return (code: string) => {
    if (code.includes("\r") || !code.startsWith(previous)) {
      state = undefined;
      ended.length = 0;
    }
    const lines = code.split("\n");
    for (let index = ended.length; index < lines.length - 1; index++) {
      const line = colourLine(lines[index]!, state);
      state = line.state;
      ended.push(line.html);
    }
    previous = code.slice(0, code.lastIndexOf("\n") + 1);
    return { pre, lines: [...ended, colourLine(lines.at(-1) ?? "", state).html] };
  };
}
