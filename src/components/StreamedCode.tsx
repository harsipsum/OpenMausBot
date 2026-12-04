// Security: each line's markup is Shiki's generator-escaped output; nothing else reaches the DOM as HTML.
import { Fragment, memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { StreamedCode } from "@/lib/code-highlight";
import { colourStreaming, endStreaming } from "@/lib/code-highlight-client";

/**
 * The lines of a fence still being written, coloured off the main thread; null until the first colouring lands, and
 * always where no worker runs. One ask is in flight per block: updates meanwhile are folded into the next. Once the
 * fence closes the lines stay, coloured up to its last character, for the whole block's colouring to replace.
 */
export function useStreamedColour(open: boolean, code: string, lang: string, maxChars: number): StreamedCode | null {
  const block = useId();
  const [streamed, setStreamed] = useState<{ code: string; colour: StreamedCode } | null>(null);
  const finishing = !open && streamed !== null && streamed.code !== code && code.startsWith(streamed.code);
  const asking = open || finishing;
  const latest = useRef({ asking, code, lang });
  const busy = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    latest.current = { asking, code, lang };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      endStreaming(block);
    };
  }, [block]);
  useEffect(() => {
    if (!asking) return endStreaming(block);
    if (!code || code.length > maxChars || busy.current) return;
    const run = (sent: string, sentLang: string) => {
      busy.current = true;
      colourStreaming(block, sent, sentLang).then((colour) => {
        busy.current = false;
        if (!mounted.current || !colour) return;
        setStreamed({ code: sent, colour });
        const now = latest.current;
        if (now.asking && now.code !== sent && now.code.length <= maxChars) run(now.code, now.lang);
      }, () => {
        busy.current = false;
      });
    };
    run(code, lang);
  }, [asking, code, lang, block, maxChars]);
  if (!streamed) return null;
  return (open ? code.startsWith(streamed.code) : code === streamed.code) ? streamed.colour : null;
}

function styleObject(css: string): CSSProperties {
  const style: Record<string, string> = {};
  for (const rule of css.split(";")) {
    const at = rule.indexOf(":");
    if (at <= 0) continue;
    const name = rule.slice(0, at).trim().replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    style[name] = rule.slice(at + 1).trim();
  }
  return style;
}

const Line = memo(function Line({ html }: { html: string }) {
  return <span className="line" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function StreamedLines({ colour }: { colour: StreamedCode }) {
  return (
    <pre className={colour.pre.className} style={styleObject(colour.pre.style)}>
      <code>
        {colour.lines.map((html, index) => (
          <Fragment key={index}>{index > 0 && "\n"}<Line html={html} /></Fragment>
        ))}
      </code>
    </pre>
  );
}
