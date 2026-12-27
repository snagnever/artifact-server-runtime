import {typedFieldsSchema, type TypedField} from "@/review-frame/protocol";

/** How long Review waits for a page that does not answer. */
const readMilliseconds = 500;

/** Which page the values came from. Another file must not receive them. */
interface PageAddress {
  readonly artifactId: string;
  readonly path: string;
}

/**
 * What the person typed in the page that Review shows. Review reads it before
 * it opens a new version, and gives it to that version one time. The values
 * stay in the memory of this tab.
 */
export class PageTypedFields {
  #ask: ((port: MessagePort) => void) | null = null;
  #kept: {readonly fields: readonly TypedField[]; readonly page: PageAddress} | null = null;

  /** Connect the frame of the open page. Returns the end of the connection. */
  connect(ask: (port: MessagePort) => void): () => void {
    this.#ask = ask;
    return () => {
      if (this.#ask === ask) this.#ask = null;
    };
  }

  /** Read the open page and keep its values for the next version. */
  async keep(page: PageAddress): Promise<void> {
    this.#kept = null;
    const ask = this.#ask;
    if (ask === null) return;
    const {port1, port2} = new MessageChannel();
    const answer = await new Promise<unknown>((resolve) => {
      const timer = window.setTimeout(() => resolve([]), readMilliseconds);
      port1.addEventListener("message", ({data}: MessageEvent<unknown>) => {
        window.clearTimeout(timer);
        resolve(data);
      }, {once: true});
      port1.start();
      ask(port2);
    });
    port1.close();
    const fields = typedFieldsSchema.safeParse(answer);
    if (fields.success && fields.data.length > 0) this.#kept = {fields: fields.data, page};
  }

  /** Return the kept values of this page, and forget them. */
  take({artifactId, path}: PageAddress): readonly TypedField[] {
    const kept = this.#kept;
    this.#kept = null;
    return kept?.page.artifactId === artifactId && kept.page.path === path ? kept.fields : [];
  }
}
