// A small, strict-enough XML reader for the parts of Office files (word/document.xml,
// ppt/slides/slideN.xml and their neighbours). It builds a plain tree, so the converters run the
// same in the browser and in unit tests without a DOM. It expands only the five predefined
// entities and character references: a DOCTYPE is skipped, never interpreted, so no entity
// expansion attack applies. Text is document data and is never interpreted (invariant 11).

export interface XmlElement {
  /** The qualified name as written, such as "w:p". */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED[ref] ?? whole;
  });
}

const ATTRIBUTE = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function readAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1];
    if (name) attrs[name] = decodeEntities(match[3] ?? match[4] ?? "");
  }
  return attrs;
}

/**
 * Index of the ">" that closes the tag opened at `start`, skipping quoted values and (for a
 * DOCTYPE) its bracketed internal subset.
 */
function tagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  let brackets = 0;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      brackets += 1;
    } else if (ch === "]" && brackets > 0) {
      brackets -= 1;
    } else if (ch === ">" && brackets === 0) {
      return i;
    }
  }
  return -1;
}

/** Nesting deeper than this is flattened, so a hostile file cannot exhaust the stack later. */
const MAX_DEPTH = 512;

/**
 * Parses XML into a tree under a synthetic "#document" element. Tolerant: an unmatched end tag
 * closes the nearest open element with that name, and unclosed elements end with the input.
 */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: "#document", attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let i = 0;
  const top = () => stack[stack.length - 1] as XmlElement;

  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    const textEnd = lt === -1 ? xml.length : lt;
    if (textEnd > i) top().children.push(decodeEntities(xml.slice(i, textEnd)));
    if (lt === -1) break;

    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      top().children.push(xml.slice(lt + 9, end === -1 ? xml.length : end));
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      i = end === -1 ? xml.length : end + 2;
      continue;
    }
    if (xml.startsWith("<!", lt)) {
      // DOCTYPE and other declarations: skipped, never expanded.
      const end = tagEnd(xml, lt + 2);
      i = end === -1 ? xml.length : end + 1;
      continue;
    }

    const end = tagEnd(xml, lt + 1);
    if (end === -1) break;
    const inner = xml.slice(lt + 1, end);
    i = end + 1;

    if (inner.startsWith("/")) {
      const name = inner.slice(1).trim();
      for (let s = stack.length - 1; s > 0; s--) {
        if ((stack[s] as XmlElement).name === name) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = inner.endsWith("/");
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const nameMatch = /^[^\s/>]+/.exec(body);
    if (!nameMatch) continue;
    const element: XmlElement = {
      name: nameMatch[0],
      attrs: readAttributes(body.slice(nameMatch[0].length)),
      children: [],
    };
    top().children.push(element);
    if (!selfClosing && stack.length < MAX_DEPTH) stack.push(element);
  }
  return root;
}

/** The name without its namespace prefix: "w:p" -> "p". */
export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

export function isElement(node: XmlNode | undefined): node is XmlElement {
  return typeof node === "object" && node !== null;
}

/** Child elements with this local name. */
export function childElements(element: XmlElement, local?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of element.children) {
    if (isElement(child) && (local === undefined || localName(child.name) === local)) {
      out.push(child);
    }
  }
  return out;
}

export function firstChild(element: XmlElement, local: string): XmlElement | undefined {
  for (const child of element.children) {
    if (isElement(child) && localName(child.name) === local) return child;
  }
  return undefined;
}

/** The first element with this local name, depth first, or undefined. */
export function findFirst(element: XmlElement, local: string): XmlElement | undefined {
  const queue: XmlElement[] = [element];
  while (queue.length > 0) {
    const next = queue.shift() as XmlElement;
    for (const child of next.children) {
      if (!isElement(child)) continue;
      if (localName(child.name) === local) return child;
      queue.push(child);
    }
  }
  return undefined;
}

/** Every element with this local name, in document order (not descending into matches). */
export function findAll(element: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  const visit = (node: XmlElement) => {
    for (const child of node.children) {
      if (!isElement(child)) continue;
      if (localName(child.name) === local) out.push(child);
      else visit(child);
    }
  };
  visit(element);
  return out;
}

/** An attribute by local name ("w:val" or "val"). */
export function attr(element: XmlElement | undefined, local: string): string | undefined {
  if (!element) return undefined;
  for (const [name, value] of Object.entries(element.attrs)) {
    if (localName(name) === local) return value;
  }
  return undefined;
}
