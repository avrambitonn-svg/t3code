import type { ArtifactKind } from "./artifacts";

/**
 * Builds the page an artifact runs in. The page is shown from a blob URL in a sandboxed frame, so
 * it inherits the app's content security policy: scripts may be inline but not loaded by URL, and
 * nothing may be evaluated from a string. Everything a page needs from a CDN is therefore fetched
 * here and written into the page, and React code is compiled here, not in the frame.
 */

const REACT_URL = "https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js";
const REACT_DOM_URL =
  "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js";
const TAILWIND_URL = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.4/dist/index.global.js";
const PROP_TYPES_URL = "https://unpkg.com/prop-types@15.8.1/prop-types.min.js";

/** Libraries a React artifact may import, loaded only when it does. */
const OPTIONAL_LIBRARIES: ReadonlyArray<{
  readonly module: string;
  readonly global: string;
  readonly urls: ReadonlyArray<string>;
}> = [
  {
    module: "lucide-react",
    global: "LucideReact",
    urls: ["https://unpkg.com/lucide-react@0.453.0/dist/umd/lucide-react.min.js"],
  },
  {
    module: "recharts",
    global: "Recharts",
    urls: [PROP_TYPES_URL, "https://unpkg.com/recharts@2.13.3/umd/Recharts.js"],
  },
];

const fetched = new Map<string, Promise<string>>();

function fetchText(url: string): Promise<string> {
  const known = fetched.get(url);
  if (known) return known;
  const request = fetch(url, { credentials: "omit" }).then((response) => {
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response.text();
  });
  fetched.set(url, request);
  request.catch(() => fetched.delete(url));
  return request;
}

/** Inline script text must not close its own tag. */
function scriptSafe(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

function inlineScript(code: string): string {
  return `<script>${scriptSafe(code)}</script>`;
}

function absoluteUrl(value: string): string | null {
  if (value.startsWith("//")) return `https:${value}`;
  return /^https?:\/\//i.test(value) ? value : null;
}

export const ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE = "__t3_artifact_error";
const MAX_REPORTED_ERROR_LENGTH = 500;

export function parseArtifactPreviewErrorMessage(
  data: unknown,
  expectedToken: string,
): string | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (
    record.type !== ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE ||
    typeof record.token !== "string" ||
    record.token !== expectedToken ||
    typeof record.message !== "string"
  ) {
    return null;
  }
  const trimmed = record.message.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_REPORTED_ERROR_LENGTH);
}

function errorReporterScript(frameToken: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- inline JavaScript injected into the artifact preview iframe
  return `
(function () {
  var frameToken = ${JSON.stringify(frameToken)};
  function show(message) {
    var text = String(message);
    try {
      window.parent.postMessage(
        { type: ${JSON.stringify(ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE)}, token: frameToken, message: text },
        "*",
      );
    } catch (_) {}
    try {
      var box = document.getElementById("__artifact_error");
      if (!box) {
        box = document.createElement("pre");
        box.id = "__artifact_error";
        box.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;margin:0;padding:12px 14px;max-height:45%;overflow:auto;white-space:pre-wrap;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#7f1d1d;background:#fef2f2;border:1px solid #fca5a5;border-radius:10px;z-index:2147483647";
        (document.body || document.documentElement).appendChild(box);
      }
      box.textContent = text;
    } catch (_) {}
  }
  window.__artifactError = show;
  window.addEventListener("error", function (event) {
    show(event.error && event.error.stack ? event.error.stack : event.message);
  });
  window.addEventListener("unhandledrejection", function (event) {
    show(event.reason && event.reason.stack ? event.reason.stack : event.reason);
  });
})();
`;
}

async function buildHtmlDocument(code: string, frameToken: string): Promise<string> {
  const doc = new DOMParser().parseFromString(code, "text/html");
  if (!doc.querySelector("meta[charset]")) {
    const charset = doc.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    doc.head.prepend(charset);
  }
  if (!doc.querySelector("meta[name=viewport]")) {
    const viewport = doc.createElement("meta");
    viewport.setAttribute("name", "viewport");
    viewport.setAttribute("content", "width=device-width, initial-scale=1");
    doc.head.append(viewport);
  }
  const reporter = doc.createElement("script");
  reporter.textContent = scriptSafe(errorReporterScript(frameToken));
  doc.head.prepend(reporter);

  await Promise.all([
    ...[...doc.querySelectorAll("script[src]")].map(async (script) => {
      const url = absoluteUrl(script.getAttribute("src") ?? "");
      if (!url) return;
      try {
        const text = await fetchText(url);
        script.removeAttribute("src");
        script.removeAttribute("integrity");
        script.removeAttribute("crossorigin");
        script.removeAttribute("defer");
        script.removeAttribute("async");
        script.textContent = scriptSafe(text);
      } catch {
        // Left as is: the frame reports what the page then misses.
      }
    }),
    ...[...doc.querySelectorAll('link[rel~="stylesheet"][href]')].map(async (link) => {
      const url = absoluteUrl(link.getAttribute("href") ?? "");
      if (!url) return;
      try {
        const style = doc.createElement("style");
        style.textContent = (await fetchText(url)).replace(/<\/style/gi, "<\\/style");
        link.replaceWith(style);
      } catch {
        // A missing stylesheet leaves the page unstyled, not broken.
      }
    }),
  ]);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function buildSvgDocument(code: string, dark: boolean): string {
  const background = dark ? "#17181c" : "#f6f5f2";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:${background};padding:24px;box-sizing:border-box}
svg{max-width:100%;max-height:100%;height:auto}
</style></head><body>${code.replace(/<\?xml[^>]*\?>/i, "")}</body></html>`;
}

function exportedComponent(code: string): string {
  if (/export\s+default\b/.test(code)) return code;
  const name =
    /(?:function|const)\s+(App)\b/.exec(code)?.[1] ??
    [...code.matchAll(/(?:function|const)\s+([A-Z]\w*)/g)].at(-1)?.[1];
  return name ? `${code}\nexport default ${name};` : code;
}

const REACT_RUNNER = `
(function () {
  var modules = {
    react: window.React,
    "react-dom": window.ReactDOM,
    "react-dom/client": window.ReactDOM,
    "prop-types": window.PropTypes,
    "lucide-react": window.LucideReact,
    recharts: window.Recharts,
  };
  function require(name) {
    if (modules[name]) return modules[name];
    throw new Error('This artifact imports "' + name + '", which is not available here. Available: react, react-dom, lucide-react, recharts, and Tailwind classes.');
  }
  var module = { exports: {} };
  try {
    window.__artifactModule(require, module, module.exports);
    var exported = module.exports;
    var Component = exported.default || exported.App;
    if (!Component) {
      for (var key in exported) if (typeof exported[key] === "function") { Component = exported[key]; break; }
    }
    var root = document.getElementById("root");
    if (!Component) {
      if (!root.hasChildNodes()) throw new Error("This artifact exports no component to show. Add \\"export default\\" to the component.");
      return;
    }
    var React = window.React;
    class Boundary extends React.Component {
      constructor(props) { super(props); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error: error }; }
      componentDidCatch(error) { window.__artifactError(error && error.stack ? error.stack : error); }
      render() { return this.state.error ? null : this.props.children; }
    }
    window.ReactDOM.createRoot(root).render(
      React.createElement(Boundary, null, React.createElement(Component)),
    );
  } catch (error) {
    window.__artifactError(error && error.stack ? error.stack : error);
  }
})();
`;

async function buildReactDocument(
  code: string,
  language: string,
  frameToken: string,
): Promise<string> {
  const wanted = OPTIONAL_LIBRARIES.filter((library) =>
    new RegExp(`from\\s+["']${library.module}["']|require\\(["']${library.module}["']\\)`).test(
      code,
    ),
  );
  const [{ transform }, react, reactDom, tailwind, ...libraries] = await Promise.all([
    import("sucrase"),
    fetchText(REACT_URL),
    fetchText(REACT_DOM_URL),
    fetchText(TAILWIND_URL).catch(() => ""),
    ...wanted.flatMap((library) => library.urls).map((url) => fetchText(url)),
  ]);
  const compiled = transform(exportedComponent(code), {
    transforms: language === "jsx" ? ["jsx", "imports"] : ["jsx", "typescript", "imports"],
    jsxRuntime: "classic",
    production: true,
  }).code;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<style>html,body,#root{min-height:100%}html{height:100%}body{margin:0;background:#fff;color:#111827;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}</style>",
    inlineScript(errorReporterScript(frameToken)),
    inlineScript(react),
    inlineScript(reactDom),
    // Some UMD builds look for React under its package name.
    inlineScript("window.react = window.React;"),
    ...libraries.map(inlineScript),
    '</head><body><div id="root"></div>',
    inlineScript(
      `window.__artifactModule = function (require, module, exports) {\n${compiled}\n};`,
    ),
    inlineScript(REACT_RUNNER),
    tailwind ? inlineScript(tailwind) : "",
    "</body></html>",
  ].join("\n");
}

export function buildArtifactDocument(input: {
  readonly kind: Exclude<ArtifactKind, "markdown">;
  readonly code: string;
  readonly language: string;
  readonly dark: boolean;
  readonly frameToken?: string;
}): Promise<string> {
  const frameToken = input.frameToken ?? "";
  if (input.kind === "svg") return Promise.resolve(buildSvgDocument(input.code, input.dark));
  if (input.kind === "react") return buildReactDocument(input.code, input.language, frameToken);
  return buildHtmlDocument(input.code, frameToken);
}
