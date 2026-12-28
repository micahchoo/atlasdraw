// SPDX-License-Identifier: MIT
// packages/data/src/geoxml.ts
// KML, KMZ and GPX → GeoJSON FeatureCollection.
//
// Pure module: bytes in, FeatureCollection out. @tmcw/togeojson
// (BSD-2-Clause) does the conversion. This module adds:
//   - XML parse with the global DOMParser, and errors that tell the user
//     what to fix;
//   - KML folders flattened, with the folder path in a `folder` property;
//   - a KML description in HTML read as plain text;
//   - KML bool fields read as the KML spec says ("false" and "0" are false);
//   - a count of features that cannot show on the map (no geometry, or a
//     KML GroundOverlay, which is an image);
//   - KMZ extraction with JSZip.
//
// The libraries load with import() when a parser runs, so an import of
// another format does not download them.
//
// The output can mix geometry kinds. Use `splitByGeometryKind` from
// ./geojson to make one layer per kind.

import type { F, Folder } from "@tmcw/togeojson";
import type { Feature, FeatureCollection } from "geojson";
import type JSZip from "jszip";

/** The file format that a `GeoXmlParseError` is about. */
export type GeoXmlFormat = "KML" | "KMZ" | "GPX";

/** Machine-readable failure modes for the KML, KMZ and GPX parsers. */
export type GeoXmlParseErrorCode =
  | "MALFORMED_XML" //   the text is not well-formed XML
  | "WRONG_FORMAT" //    well-formed XML, but not the format that was asked for
  | "NO_FEATURES" //     no feature in the file has coordinates
  | "BAD_ZIP" //         KMZ bytes are not a readable zip archive
  | "NO_KML_IN_KMZ"; //  the zip archive holds no .kml file

/**
 * Error type for KML, KMZ and GPX parse failures. `code` is the failure mode.
 * `format` is the format that the caller asked for. The message tells the
 * user what to do.
 */
export class GeoXmlParseError extends Error {
  readonly code: GeoXmlParseErrorCode;
  readonly format: GeoXmlFormat;
  constructor(
    format: GeoXmlFormat,
    code: GeoXmlParseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GeoXmlParseError";
    this.format = format;
    this.code = code;
  }
}

/** The result of a KML, KMZ or GPX parse. */
export interface GeoXmlImport {
  /** Features with a geometry. Geometry kinds can be mixed. */
  fc: FeatureCollection;
  /** Features in the file that are not in `fc`, because they cannot show. */
  droppedCount: number;
}

/** The name of the property that holds a KML feature's folder path. */
export const KML_FOLDER_PROPERTY = "folder";

/** The separator between folder names in the folder path. */
const FOLDER_SEPARATOR = " / ";

/**
 * Parse a GPX file. Waypoints become Points, routes become LineStrings and
 * tracks become LineStrings, or MultiLineStrings when a track has more than
 * one segment. Names, descriptions and times stay as properties.
 */
export async function parseGPX(blob: Blob): Promise<GeoXmlImport> {
  const text = await blob.text();
  const [{ gpx }, doc] = await Promise.all([
    import("@tmcw/togeojson"),
    parseXml(text, "GPX"),
  ]);
  requireRoot(doc, "GPX");
  return keepDrawable(gpx(doc).features, "GPX");
}

/**
 * Parse a KML file. Folders are flattened: each feature in a folder gets a
 * `folder` property with the folder path, for example "Parks / Trails". A
 * `folder` property that the file sets itself is kept.
 */
export async function parseKML(blob: Blob): Promise<GeoXmlImport> {
  return parseKmlText(await blob.text(), "KML");
}

/**
 * Parse a KMZ file: a zip archive that holds a KML file. The parser reads
 * `doc.kml` at the root of the archive. If there is no `doc.kml`, it reads
 * the first `.kml` file in the archive. Images and other files are ignored.
 */
export async function parseKMZ(blob: Blob): Promise<GeoXmlImport> {
  // Outside the try: a failed download is not a bad zip. The XML libraries
  // are for parseKmlText; ask for them now, not one round trip later.
  const [{ default: JSZipLib }] = await Promise.all([
    import("jszip"),
    import("@tmcw/togeojson"),
    typeof DOMParser === "undefined" ? import("@xmldom/xmldom") : undefined,
  ]);
  let zip: JSZip;
  try {
    zip = await JSZipLib.loadAsync(await blob.arrayBuffer());
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GeoXmlParseError(
      "KMZ",
      "BAD_ZIP",
      `The file is not a readable KMZ (zip) archive: ${detail}. ` +
        `Export it again, or unzip it and import the .kml file inside.`,
    );
  }
  const kmlEntries = Object.values(zip.files).filter(
    (entry) => !entry.dir && entry.name.toLowerCase().endsWith(".kml"),
  );
  const entry =
    kmlEntries.find((e) => e.name.toLowerCase() === "doc.kml") ?? kmlEntries[0];
  if (!entry) {
    throw new GeoXmlParseError(
      "KMZ",
      "NO_KML_IN_KMZ",
      "The KMZ archive holds no .kml file. A KMZ must contain a KML " +
        "document, usually named doc.kml.",
    );
  }
  return parseKmlText(await entry.async("string"), "KMZ");
}

// ---------------------------------------------------------------------------
// internal

async function parseKmlText(
  text: string,
  format: "KML" | "KMZ",
): Promise<GeoXmlImport> {
  const [{ kmlWithFolders }, doc] = await Promise.all([
    import("@tmcw/togeojson"),
    parseXml(text, format),
  ]);
  requireRoot(doc, "KML", format);
  readBoolFieldsAsKml(doc);
  const features: F[] = [];
  flattenFolders(kmlWithFolders(doc).children, [], features);
  return keepDrawable(features.map(readHtmlDescription), format);
}

/** KML's text for a false bool: "false" or "0" (KML 2.2, xsd:boolean). */
const KML_FALSE = /^\s*(false|0)\s*$/;

/**
 * togeojson reads a `bool` SimpleField with `Boolean(text)`, so "false" and
 * "0" become true. It reads empty text as false. Empty the text of every
 * false value of a bool field before togeojson reads the document.
 */
function readBoolFieldsAsKml(doc: Document): void {
  const boolFields = new Set(
    Array.from(doc.getElementsByTagName("SimpleField"))
      .filter((field) => field.getAttribute("type") === "bool")
      .map((field) => field.getAttribute("name") ?? ""),
  );
  if (boolFields.size === 0) {
    return;
  }
  for (const data of Array.from(doc.getElementsByTagName("SimpleData"))) {
    if (
      boolFields.has(data.getAttribute("name") ?? "") &&
      KML_FALSE.test(data.textContent ?? "")
    ) {
      data.textContent = "";
    }
  }
}

function flattenFolders(
  children: Array<Folder | F>,
  path: string[],
  out: F[],
): void {
  for (const child of children) {
    if (child.type === "folder") {
      const name = child.meta.name;
      const next =
        typeof name === "string" && name.trim() !== ""
          ? [...path, name.trim()]
          : path;
      flattenFolders(child.children, next, out);
      continue;
    }
    const properties = child.properties ?? {};
    if (path.length > 0 && !(KML_FOLDER_PROPERTY in properties)) {
      out.push({
        ...child,
        properties: {
          ...properties,
          [KML_FOLDER_PROPERTY]: path.join(FOLDER_SEPARATOR),
        },
      });
    } else {
      out.push(child);
    }
  }
}

/**
 * togeojson gives a description in a CDATA section as `{"@type": "html",
 * value}`. The app shows, searches and exports a property as text, so make it
 * text. HTML with no words in it, such as one image, gives no description.
 */
function readHtmlDescription(feature: F): F {
  const { description, ...rest } = feature.properties ?? {};
  if (description?.["@type"] !== "html") {
    return feature;
  }
  const text = htmlToText(description.value);
  // The popup shows the first few properties, so the note keeps its place.
  return {
    ...feature,
    properties:
      text === "" ? rest : { ...feature.properties, description: text },
  };
}

/** Named entities that notes use. The Latin-1 names are in code order. */
const HTML_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["ndash", "\u2013"],
  ["mdash", "\u2014"],
  ["lsquo", "\u2018"],
  ["rsquo", "\u2019"],
  ["ldquo", "\u201c"],
  ["rdquo", "\u201d"],
  ["bull", "\u2022"],
  ["hellip", "\u2026"],
  ["euro", "\u20ac"],
  ["trade", "\u2122"],
  ...(
    "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
    "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
    "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
    "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
    "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
    "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
  )
    .split(" ")
    .map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
]);

/**
 * One piece of HTML markup: a comment, an element whose content is not shown,
 * a doctype, or a tag with the space after it. As in a browser, a comment or
 * element that has no end goes on to the end of the text. A quoted attribute
 * can hold ">". "<https://...>" and "<name@host>" are not tags.
 */
const HTML_MARKUP =
  /<!--[\s\S]*?(?:-->|$)|<(style|script|title)(?=[\s/>])[\s\S]*?(?:<\/\1\s*>|$)|<[!?][^<>]*>|<(\/?)([a-z][\w-]*(?::[a-z][\w-]*)?)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*|[^<>]*)>(\s*)/gi;

const HTML_BLOCK =
  /^(?:address|article|aside|blockquote|body|center|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)$/i;

const HTML_HREF = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i;

/**
 * The words of an HTML text, with its line breaks and the addresses of its
 * links. A worker has no HTML parser, so this uses text rules. It is not a
 * sanitizer: the result can hold "<b>" as words. Show it as text only, never
 * as HTML.
 *
 * Entities are read once, after the tags are gone, so "&lt;b&gt;" stays "<b>".
 */
function htmlToText(html: string): string {
  let link: { href: string; start: number } | null = null;
  /** The address of the link that ends here, if its words do not hold it. */
  const endLink = (end: number): string => {
    if (!link) {
      return "";
    }
    const { href, start } = link;
    link = null;
    const words = htmlToText(html.slice(start, end));
    const bare = htmlToText(href).replace(/^(?:https?:\/\/|mailto:)|\/$/gi, "");
    if (words.includes(bare)) {
      return "";
    }
    const address = href.replace(/^mailto:/i, "");
    return words === "" ? ` ${address} ` : ` (${address})`;
  };
  const marked = html.replace(
    HTML_MARKUP,
    (all, _hidden, slash, name, attributes, space, offset) => {
      if (!name) {
        return "";
      }
      if (/^br$/i.test(name)) {
        return "\n";
      }
      if (HTML_BLOCK.test(name)) {
        return "\f"; // XML cannot hold a form feed, so the note has none.
      }
      if (slash && /^t[dh]$/i.test(name)) {
        return " ";
      }
      if (!/^a$/i.test(name)) {
        return space;
      }
      const address = endLink(offset);
      const href = slash ? null : HTML_HREF.exec(attributes);
      const target = (href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
      if (/^(?:https?:\/\/|mailto:)/i.test(target)) {
        link = { href: target, start: offset + all.length };
      }
      // A new link also ends the one before it. Keep their words apart.
      return address + (address && !slash ? " " : space);
    },
  );
  return (marked + endLink(html.length))
    .replace(/(?:\f[ \t]*)+/g, "\n")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
      if (name) {
        return HTML_ENTITIES.get(name) ?? all;
      }
      const code = dec ? Number(dec) : parseInt(hex, 16);
      const isCharacter =
        code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return isCharacter ? String.fromCodePoint(code) : all;
    })
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Remove the features that cannot show on the map, and count them: features
 * with no geometry, and KML GroundOverlays. togeojson gives a GroundOverlay
 * as a Polygon around the image; drawn as an area it would cover the map
 * with an empty box.
 */
function keepDrawable(
  features: Array<Feature | F>,
  format: GeoXmlFormat,
): GeoXmlImport {
  const kept: Feature[] = [];
  for (const f of features) {
    if (
      f.geometry !== null &&
      f.properties?.["@geometry-type"] !== "groundoverlay"
    ) {
      kept.push(f as Feature);
    }
  }
  if (kept.length === 0) {
    throw new GeoXmlParseError(
      format,
      "NO_FEATURES",
      format === "GPX"
        ? "The GPX file has no waypoints, routes or tracks with coordinates."
        : "The KML has no placemarks with coordinates. Network links, " +
          "overlays and styles alone do not import.",
    );
  }
  return {
    fc: { type: "FeatureCollection", features: kept },
    droppedCount: features.length - kept.length,
  };
}

async function parseXml(text: string, format: GeoXmlFormat): Promise<Document> {
  const malformed = (detail: string) =>
    new GeoXmlParseError(
      format,
      "MALFORMED_XML",
      `The file is not well-formed XML${detail ? ` (${detail})` : ""}. ` +
        `Repair the file, or export it again from the program that made it.`,
    );
  // A browser page has DOMParser. A Web Worker (where import runs) and Node
  // do not, so they use xmldom, which togeojson also accepts.
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    const error = doc.getElementsByTagName("parsererror")[0];
    if (error) {
      throw malformed((error.textContent ?? "").trim().split("\n")[0]);
    }
    return doc;
  }
  const { DOMParser: XmlDomParser } = await import("@xmldom/xmldom");
  // xmldom reports an unclosed tag only as a warning; a browser refuses the
  // file. Refuse it here too, so both paths agree.
  let problem: string | null = null;
  const doc = new XmlDomParser({
    errorHandler: {
      warning: (msg: string) => {
        problem ??= msg;
      },
      error: (msg: string) => {
        problem ??= msg;
      },
      fatalError: (msg: string) => {
        problem ??= msg;
      },
    },
  }).parseFromString(text, "application/xml");
  if (problem !== null || !doc.documentElement) {
    const detail = String(problem ?? "")
      .replace(/^\[xmldom \w+\]\s*/, "")
      .trim()
      .split("\n")[0];
    throw malformed(detail);
  }
  return doc as unknown as Document;
}

/** Make sure that the root element is `<kml>` or `<gpx>`. */
function requireRoot(
  doc: Document,
  expected: "KML" | "GPX",
  format: GeoXmlFormat = expected,
): void {
  const root = (doc.documentElement?.localName ?? "").toLowerCase();
  if (root === expected.toLowerCase()) {
    return;
  }
  const hint =
    root === "gpx"
      ? " It is a GPX file: rename it to .gpx and import it again."
      : root === "kml"
      ? " It is a KML file: rename it to .kml and import it again."
      : "";
  throw new GeoXmlParseError(
    format,
    "WRONG_FORMAT",
    `Expected a <${expected.toLowerCase()}> root element, got <${root}>.${hint}`,
  );
}
