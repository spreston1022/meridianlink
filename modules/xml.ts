/**
 * Minimal, dependency-free XML parser for the gateway runtime.
 *
 * Enough for request validation: checks well-formedness and returns a tree
 * shaped like fast-xml-parser's output (namespace prefixes removed,
 * attributes as "@_name", repeated elements as arrays, text as "#text").
 */

export type XmlNode = { [key: string]: XmlValue };
export type XmlValue = string | XmlNode | XmlValue[];

export class XmlError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

const local = (name: string) => name.split(":").pop()!;

export function parseXml(xml: string): XmlNode {
  let i = 0;
  const lineAt = (pos: number) => xml.slice(0, pos).split("\n").length;
  const fail = (msg: string): never => {
    throw new XmlError(msg, lineAt(i));
  };

  const root: XmlNode = {};
  const stack: { name: string; node: XmlNode; parent: XmlNode }[] = [];
  let seenRoot = false;

  const addChild = (parent: XmlNode, name: string, value: XmlValue) => {
    const existing = parent[name];
    if (existing === undefined) parent[name] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else parent[name] = [existing, value];
  };

  while (i < xml.length) {
    if (xml[i] !== "<") {
      const end = xml.indexOf("<", i);
      const text = xml.slice(i, end === -1 ? xml.length : end).trim();
      if (text) {
        if (!stack.length) fail(`Text outside the root element: "${text.slice(0, 20)}"`);
        const top = stack[stack.length - 1].node;
        top["#text"] = ((top["#text"] as string) ?? "") + text;
      }
      i = end === -1 ? xml.length : end;
      continue;
    }

    if (xml.startsWith("<?", i)) {
      const end = xml.indexOf("?>", i);
      if (end === -1) fail("Unterminated processing instruction");
      i = end + 2;
    } else if (xml.startsWith("<!--", i)) {
      const end = xml.indexOf("-->", i);
      if (end === -1) fail("Unterminated comment");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", i)) {
      const end = xml.indexOf("]]>", i);
      if (end === -1) fail("Unterminated CDATA section");
      if (!stack.length) fail("CDATA outside the root element");
      const top = stack[stack.length - 1].node;
      top["#text"] = ((top["#text"] as string) ?? "") + xml.slice(i + 9, end);
      i = end + 3;
    } else if (xml.startsWith("<!", i)) {
      const end = xml.indexOf(">", i);
      if (end === -1) fail("Unterminated declaration");
      i = end + 1;
    } else if (xml.startsWith("</", i)) {
      const end = xml.indexOf(">", i);
      if (end === -1) fail("Unterminated closing tag");
      const name = xml.slice(i + 2, end).trim();
      const open = stack.pop();
      if (!open) fail(`Unexpected closing tag </${name}>`);
      if (open!.name !== name) fail(`Closing tag </${name}> does not match <${open!.name}>`);
      addChild(open!.parent, local(name), simplify(open!.node));
      i = end + 1;
    } else {
      const m = /^<([A-Za-z_][\w.\-:]*)((?:\s+[A-Za-z_][\w.\-:]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(
        xml.slice(i),
      );
      if (!m) fail("Malformed start tag");
      const [whole, name, attrs, selfClose] = m!;
      if (!stack.length && seenRoot) fail("Multiple root elements");
      seenRoot = true;
      const node: XmlNode = {};
      for (const a of attrs.matchAll(/([A-Za-z_][\w.\-:]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (a[1] === "xmlns" || a[1].startsWith("xmlns:")) continue;
        node[`@_${local(a[1])}`] = a[2] ?? a[3];
      }
      const parent = stack.length ? stack[stack.length - 1].node : root;
      if (selfClose) addChild(parent, local(name), simplify(node));
      else stack.push({ name, node, parent });
      i += whole.length;
    }
  }

  if (stack.length) fail(`Unclosed element <${stack[stack.length - 1].name}>`);
  if (!seenRoot) fail("No root element");
  return root;
}

/** Leaf elements with only text become plain strings (like fast-xml-parser). */
function simplify(node: XmlNode): XmlValue {
  const keys = Object.keys(node);
  if (keys.length === 0) return "";
  if (keys.length === 1 && keys[0] === "#text") return node["#text"] as string;
  return node;
}
