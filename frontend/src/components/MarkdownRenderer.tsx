import { Component, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vs } from "react-syntax-highlighter/dist/cjs/styles/prism";
import { vscDarkPlus } from "react-syntax-highlighter/dist/cjs/styles/prism";
import { useTheme } from "../hooks/useTheme";

// ── rehype plugin: limit AST depth to prevent recursive overflow ──

const MAX_DEPTH = 32;
const MAX_CHILDREN = 200;

function truncateDeep(node: any, depth: number): void {
  if (depth >= MAX_DEPTH) {
    if (node.children) {
      node.children = [{ type: "text", value: "…" }];
    }
    return;
  }
  if (Array.isArray(node.children)) {
    if (node.children.length > MAX_CHILDREN) {
      node.children = node.children.slice(0, MAX_CHILDREN);
    }
    for (const child of node.children) {
      if (child.type === "element") {
        truncateDeep(child, depth + 1);
      }
    }
  }
}

function rehypeLimitDepth() {
  return (tree: any) => {
    truncateDeep(tree, 0);
    return tree;
  };
}

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "details",
    "summary",
    "video",
    "audio",
    "source",
    "iframe",
    "mark",
    "abbr",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className", "class"],
    video: ["controls", "width", "height", "poster", "muted", "autoplay", "loop"],
    audio: ["controls", "muted", "autoplay", "loop"],
    source: ["src", "type"],
    iframe: ["src", "width", "height", "sandbox", "title"],
    input: ["type", "disabled", "checked"],
    abbr: ["title"],
  },
};

// Plugin order: raw → limit depth → sanitize
const rehypePlugins = [rehypeRaw, rehypeLimitDepth, [rehypeSanitize, sanitizeSchema]] as any;

interface MarkdownErrorBoundaryState {
  hasError: boolean;
}

class MarkdownErrorBoundary extends Component<
  { children: ReactNode },
  MarkdownErrorBoundaryState
> {
  state: MarkdownErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MarkdownErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: "8px 12px",
            color: "#f87171",
            fontSize: 13,
            background: "rgba(248,113,113,0.08)",
            borderRadius: 4,
            border: "1px solid rgba(248,113,113,0.2)",
          }}
        >
          Failed to render markdown content
        </div>
      );
    }
    return this.props.children;
  }
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    return Promise.resolve();
  } catch {
    return Promise.reject();
  }
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const { isDark } = useTheme();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    copyText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      style={{
        position: "relative",
        marginTop: 4,
        marginBottom: 4,
        borderRadius: 6,
        overflow: "hidden",
        border: "1px solid var(--border)",
      }}
    >
      <div
        style={{
          padding: "3px 10px",
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border)",
          fontSize: 11,
          color: "var(--text-dim)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <span>{lang}</span>
        <button
          onClick={copy}
          style={{
            background: "none",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            fontSize: 11,
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <SyntaxHighlighter
        language={lang || "text"}
        style={isDark ? vscDarkPlus : vs}
        showLineNumbers
        lineNumberStyle={{ color: "var(--text-dim)", fontStyle: "normal" }}
        customStyle={{
          margin: 0,
          padding: "10px 12px",
          fontSize: 12.5,
          lineHeight: 1.6,
          borderRadius: 0,
          background: "var(--bg)",
        }}
        codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
      >
        {code}
      </SyntaxHighlighter>
    </div>
  );
}

interface MarkdownRendererProps {
  content: string;
  className?: string;
  style?: React.CSSProperties;
  syntaxHighlighting?: boolean;
}

export function MarkdownRenderer({
  content,
  className,
  style,
  syntaxHighlighting = false,
}: MarkdownRendererProps) {
  const { isDark } = useTheme();

  const components = syntaxHighlighting
    ? {
        code({ className, children, ...props }: any) {
          const lang = className?.replace("language-", "") ?? "";
          const raw = String(children);
          const isBlock = className?.includes("language-") || raw.includes("\n");
          if (isBlock) {
            return <CodeBlock code={raw.replace(/\n$/, "")} lang={lang} />;
          }
          return (
            <code
              style={{
                background: "var(--bg-selected)",
                padding: "1px 4px",
                borderRadius: 3,
                fontFamily: "var(--font-mono)",
                fontSize: "0.9em",
              }}
              {...props}
            >
              {children}
            </code>
          );
        },
        pre({ children }: any) {
          return <>{children}</>;
        },
      }
    : undefined;

  return (
    <MarkdownErrorBoundary>
      <div className={`markdown-html-content ${className ?? ""}`} style={style}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={rehypePlugins}
          components={components}
        >
          {content}
        </ReactMarkdown>
      </div>
    </MarkdownErrorBoundary>
  );
}
