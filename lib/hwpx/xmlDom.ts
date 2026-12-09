import { DOMParser as XmlDomParser, XMLSerializer as XmlDomSerializer } from '@xmldom/xmldom';

export const DEFAULT_HP_NS = 'http://www.hancom.co.kr/hwpml/2011/paragraph';

export function parseXmlDocument(xmlText: string): Document {
  const parser = new XmlDomParser();
  return parser.parseFromString(xmlText, 'application/xml') as unknown as Document;
}

/**
 * Serializes an XML DOM Document while guaranteeing that any original XML declaration
 * (e.g. `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>`) is preserved intact.
 */
export function serializeXmlDocument(doc: Document, originalXml?: string): string {
  const serializer = new XmlDomSerializer();
  let serialized = serializer.serializeToString(
    doc as unknown as Parameters<XmlDomSerializer['serializeToString']>[0]
  );

  if (originalXml) {
    const origDeclMatch = originalXml.match(/^\uFEFF?\s*(<\?xml[\s\S]*?\?>)/);
    if (origDeclMatch) {
      const origDecl = origDeclMatch[1];
      const serializedDeclMatch = serialized.match(/^\uFEFF?\s*(<\?xml[\s\S]*?\?>)/);
      if (serializedDeclMatch) {
        serialized = serialized.replace(serializedDeclMatch[1], origDecl);
      } else {
        serialized = `${origDecl}\n${serialized}`;
      }
    }
  }

  return serialized;
}

export function getElementLocalName(node: Node | null | undefined): string {
  if (!node || node.nodeType !== 1) return '';
  const el = node as Element;
  if (el.localName) return el.localName;
  const parts = el.nodeName.split(':');
  return parts[parts.length - 1] || '';
}

export function getChildElements(parent: Node): Element[] {
  const result: Element[] = [];
  const children = parent.childNodes;
  if (!children) return result;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child && child.nodeType === 1) {
      result.push(child as Element);
    }
  }
  return result;
}

export function getChildElementsByLocalName(parent: Node, localName: string): Element[] {
  return getChildElements(parent).filter((el) => getElementLocalName(el) === localName);
}

export function hasChildElements(el: Element): boolean {
  const children = el.childNodes;
  if (!children) return false;
  for (let i = 0; i < children.length; i++) {
    if (children[i] && children[i].nodeType === 1) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the original `hp` namespace URI and prefix from an existing element or document root
 * so newly inserted <hp:t> or <hp:run> nodes match the original XML namespaces verbatim.
 */
export function resolveHpNamespace(
  doc: Document,
  contextEl?: Element | null
): { uri: string; prefix: string } {
  if (contextEl) {
    const local = getElementLocalName(contextEl);
    if (
      contextEl.namespaceURI &&
      (local === 'p' || local === 'run' || local === 't' || local === 'tc' || local === 'subList')
    ) {
      return {
        uri: contextEl.namespaceURI,
        prefix: contextEl.prefix || 'hp',
      };
    }
  }

  const root = doc.documentElement;
  if (root) {
    if (typeof root.lookupNamespaceURI === 'function') {
      const lookedUp = root.lookupNamespaceURI('hp');
      if (lookedUp) {
        return { uri: lookedUp, prefix: 'hp' };
      }
    }
    const attrUri = root.getAttribute?.('xmlns:hp');
    if (attrUri) {
      return { uri: attrUri, prefix: 'hp' };
    }
  }

  return { uri: DEFAULT_HP_NS, prefix: 'hp' };
}

/**
 * Natural sort for Contents/section0.xml, Contents/section1.xml, ..., Contents/section10.xml
 */
export function sortSectionPaths(paths: string[]): string[] {
  return [...paths].sort((a, b) => {
    const numA = parseInt(a.match(/section(\d+)\.xml$/i)?.[1] ?? '0', 10);
    const numB = parseInt(b.match(/section(\d+)\.xml$/i)?.[1] ?? '0', 10);
    return numA - numB;
  });
}

export function isSectionXmlPath(filePath: string): boolean {
  return /^Contents\/section\d+\.xml$/i.test(filePath);
}
