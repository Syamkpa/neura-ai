// Server-sent events to the browser: events are `meta`, `delta`, `source`, `done`, `error`.
import { HttpError } from "./util.js";

export function sseResponse(corsHeaders, run) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let closed = false;
  const send = async (event, data) => {
    if (closed) return;
    try {
      await writer.write(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    } catch {
      closed = true;
    }
  };
  const done = (async () => {
    try {
      await run(send);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      await send("error", { error: err instanceof HttpError ? err.message : "Something went wrong. Please try again.", code: err?.code ?? "internal", status });
      if (!(err instanceof HttpError)) console.error(err);
    } finally {
      closed = true;
      try {
        await writer.close();
      } catch {
        /* ignore */
      }
    }
  })();
  return {
    response: new Response(readable, {
      headers: { ...corsHeaders, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
    }),
    done,
  };
}

/** Strips coach control markers like [[NEXT]] or [[EXERCISE]] from streamed text, even when split across chunks. */
export class MarkerFilter {
  constructor() {
    this.buf = "";
    this.markers = [];
  }
  push(text) {
    this.buf += text;
    let out = "";
    for (;;) {
      const i = this.buf.indexOf("[[");
      if (i < 0) {
        // keep a trailing "[" in case it starts a marker
        const keep = this.buf.endsWith("[") ? 1 : 0;
        out += this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        break;
      }
      out += this.buf.slice(0, i);
      const j = this.buf.indexOf("]]", i);
      if (j < 0) {
        this.buf = this.buf.slice(i);
        if (this.buf.length > 80) {
          out += this.buf;
          this.buf = "";
        }
        break;
      }
      this.markers.push(this.buf.slice(i + 2, j).trim().toUpperCase());
      this.buf = this.buf.slice(j + 2);
    }
    return out;
  }
  flush() {
    const rest = this.buf;
    this.buf = "";
    return rest.startsWith("[[") ? "" : rest;
  }
}
