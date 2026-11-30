/**
 * api/sanitizer.js — inspeção e remoção de metadados de imagem (LGPD).
 *
 * Porte em JavaScript puro de apps/mobile/src/utils/imageMetadata.ts. Roda no
 * navegador ANTES do upload, sem recodificar: os pixels ficam idênticos.
 *   JPEG: remove APP1 (EXIF/XMP), APP13 (IPTC), COM e APPn desconhecidos.
 *   PNG:  remove tEXt, zTXt, iTXt, eXIf e tIME.
 *   TIFF: zera tags de texto, XMP, IPTC e as sub-IFDs EXIF e GPS.
 * O servidor confere de novo (r2-confirm-upload) com a mesma regra: se mudar
 * algo aqui, o back end precisa mudar junto.
 */
(function (global) {
  "use strict";

  function FormatError(message) { this.name = "ImageFormatError"; this.message = message; }
  FormatError.prototype = Object.create(Error.prototype);

  var PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  var PNG_TEXT_CHUNKS = { tEXt: 1, zTXt: 1, iTXt: 1, eXIf: 1, tIME: 1 };
  var TIFF_TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
  var TIFF_TEXT_TAGS = {
    269: "DocumentName", 270: "ImageDescription", 271: "Make", 272: "Model", 285: "PageName",
    305: "Software", 306: "DateTime", 315: "Artist", 316: "HostComputer", 33432: "Copyright"
  };
  var TIFF_BLOB_TAGS = { 700: "XMP", 33723: "IPTC", 34377: "Photoshop" };
  var TIFF_SUB_IFDS = { 34665: "EXIF", 34853: "GPS", 40965: "Interoperabilidade" };

  function detectType(b) {
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
    if (b.length >= 8 && PNG_SIGNATURE.every(function (v, i) { return b[i] === v; })) return "image/png";
    if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) ||
                          (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42))) return "image/tiff";
    return null;
  }

  function requireType(bytes) {
    var t = detectType(bytes);
    if (!t) throw new FormatError("Formato não reconhecido: envie JPG, PNG ou TIFF.");
    return t;
  }

  function latin1(b, max) {
    var s = "";
    var n = Math.min(b.length, max || 200);
    for (var i = 0; i < n; i++) s += String.fromCharCode(b[i]);
    return s;
  }

  function preview(b) {
    var text = latin1(b).replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").trim();
    if (!text) return undefined;
    return text.length > 60 ? text.slice(0, 57) + "..." : text;
  }

  function startsWith(b, offset, ascii) {
    if (offset + ascii.length > b.length) return false;
    for (var i = 0; i < ascii.length; i++) if (b[offset + i] !== ascii.charCodeAt(i)) return false;
    return true;
  }

  function concat(parts) {
    var total = 0;
    parts.forEach(function (p) { total += p.length; });
    var out = new Uint8Array(total);
    var pos = 0;
    parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  function run(mime, bytes, strip) {
    var r = mime === "image/jpeg" ? processJpeg(bytes, strip)
      : mime === "image/png" ? processPng(bytes, strip)
      : processTiff(bytes, strip);
    if (!r.info.width || !r.info.height) throw new FormatError("Não foi possível ler as dimensões da imagem.");
    return r;
  }

  // --- JPEG -----------------------------------------------------------------

  function jpegFinding(marker, payload) {
    if (marker === 0xe0 || marker === 0xee) return null;
    if (marker === 0xe2 && startsWith(payload, 0, "ICC_PROFILE")) return null;
    if (marker === 0xe1) {
      if (startsWith(payload, 0, "Exif")) return { kind: "EXIF" };
      if (startsWith(payload, 0, "http://ns.adobe.com/xap/1.0/")) return { kind: "XMP", preview: preview(payload.subarray(29)) };
      return { kind: "APP1" };
    }
    if (marker === 0xed) return { kind: "IPTC/Photoshop" };
    if (marker === 0xfe) return { kind: "Comentário JPEG", preview: preview(payload) };
    if (marker >= 0xe0 && marker <= 0xef) return { kind: "APP" + (marker - 0xe0) };
    return null;
  }

  function processJpeg(b, strip) {
    var parts = [b.subarray(0, 2)];
    var findings = [];
    var width = 0, height = 0, pos = 2;

    while (pos < b.length) {
      if (b[pos] !== 0xff) throw new FormatError("JPEG corrompido.");
      var marker = b[pos + 1];
      if (marker === 0xff) { pos += 1; continue; }
      if (marker === 0xd9) { parts.push(b.subarray(pos)); break; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        parts.push(b.subarray(pos, pos + 2));
        pos += 2;
        continue;
      }
      if (pos + 4 > b.length) throw new FormatError("JPEG truncado.");
      var len = (b[pos + 2] << 8) | b[pos + 3];
      var end = pos + 2 + len;
      if (len < 2 || end > b.length) throw new FormatError("JPEG corrompido.");

      if (marker === 0xda) { parts.push(b.subarray(pos)); break; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        height = (b[pos + 5] << 8) | b[pos + 6];
        width = (b[pos + 7] << 8) | b[pos + 8];
      }
      var finding = jpegFinding(marker, b.subarray(pos + 4, end));
      if (finding) findings.push(finding);
      if (!(finding && strip)) parts.push(b.subarray(pos, end));
      pos = end;
    }
    return { bytes: strip ? concat(parts) : b, info: { width: width, height: height, findings: findings } };
  }

  // --- PNG ------------------------------------------------------------------

  function processPng(b, strip) {
    var view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    var parts = [b.subarray(0, 8)];
    var findings = [];
    var width = 0, height = 0, pos = 8;

    while (pos + 12 <= b.length) {
      var len = view.getUint32(pos);
      var type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
      var end = pos + 12 + len;
      if (end > b.length) throw new FormatError("PNG corrompido.");

      if (type === "IHDR") { width = view.getUint32(pos + 8); height = view.getUint32(pos + 12); }
      var removed = false;
      if (PNG_TEXT_CHUNKS[type]) {
        var data = b.subarray(pos + 8, pos + 8 + len);
        var nul = data.indexOf(0);
        var keyword = type === "eXIf" || type === "tIME" ? "" : latin1(data.subarray(0, nul < 0 ? Math.min(data.length, 79) : nul));
        findings.push({
          kind: "PNG " + type + (keyword ? ": " + keyword : ""),
          preview: type === "tEXt" && nul >= 0 ? preview(data.subarray(nul + 1)) : undefined
        });
        removed = strip;
      }
      if (!removed) parts.push(b.subarray(pos, end));
      pos = end;
      if (type === "IEND") break;
    }
    return { bytes: strip ? concat(parts) : b, info: { width: width, height: height, findings: findings } };
  }

  // --- TIFF -----------------------------------------------------------------

  function processTiff(original, strip) {
    var b = strip ? original.slice() : original;
    var view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    var le = b[0] === 0x49;
    function u16(o) { return view.getUint16(o, le); }
    function u32(o) { return view.getUint32(o, le); }
    var findings = [];
    var visited = {};
    var width = 0, height = 0;

    function inBounds(offset, size) { return offset >= 0 && size >= 0 && offset + size <= b.length; }
    function isBlank(offset, size) {
      for (var i = offset; i < offset + size; i++) if (b[i] !== 0) return false;
      return true;
    }
    function entryAt(entry) {
      var tag = u16(entry), type = u16(entry + 2), count = u32(entry + 4);
      var size = (TIFF_TYPE_SIZE[type] || 1) * count;
      return { tag: tag, type: type, size: size, dataOffset: size <= 4 ? entry + 8 : u32(entry + 8) };
    }
    function wipeIfd(offset) {
      if (!inBounds(offset, 2) || visited[offset]) return;
      visited[offset] = true;
      var n = u16(offset);
      var tableSize = 2 + n * 12 + 4;
      if (!inBounds(offset, tableSize)) return;
      for (var i = 0; i < n; i++) {
        var e = entryAt(offset + 2 + i * 12);
        if (TIFF_SUB_IFDS[e.tag] && e.size === 4) wipeIfd(u32(offset + 2 + i * 12 + 8));
        if (e.size > 4 && inBounds(e.dataOffset, e.size)) b.fill(0, e.dataOffset, e.dataOffset + e.size);
      }
      b.fill(0, offset, offset + tableSize);
    }

    if (b[2] === 43 || b[3] === 43) throw new FormatError("BigTIFF não é suportado.");
    var ifd = u32(4);
    var first = true;

    while (ifd && inBounds(ifd, 2) && !visited[ifd]) {
      visited[ifd] = true;
      var n = u16(ifd);
      if (!inBounds(ifd, 2 + n * 12 + 4)) throw new FormatError("TIFF corrompido.");

      for (var i = 0; i < n; i++) {
        var entry = ifd + 2 + i * 12;
        var e = entryAt(entry);
        if (first && (e.tag === 256 || e.tag === 257)) {
          var value = e.type === 3 ? u16(entry + 8) : u32(entry + 8);
          if (e.tag === 256) width = value; else height = value;
        }
        if (!inBounds(e.dataOffset, e.size) || e.size === 0) continue;

        var textName = TIFF_TEXT_TAGS[e.tag];
        var blobName = TIFF_BLOB_TAGS[e.tag];
        if ((textName || blobName) && !isBlank(e.dataOffset, e.size)) {
          findings.push({
            kind: "TIFF " + (textName || blobName),
            preview: textName ? preview(b.subarray(e.dataOffset, e.dataOffset + e.size)) : undefined
          });
          if (strip) b.fill(0, e.dataOffset, e.dataOffset + e.size);
        }
        var subName = TIFF_SUB_IFDS[e.tag];
        if (subName) {
          var sub = u32(entry + 8);
          if (inBounds(sub, 2) && u16(sub) > 0) {
            findings.push({ kind: "TIFF " + subName });
            if (strip) wipeIfd(sub);
          }
        }
      }
      first = false;
      ifd = u32(ifd + 2 + n * 12);
    }
    return { bytes: b, info: { width: width, height: height, findings: findings } };
  }

  // --- API pública ----------------------------------------------------------

  function inspect(bytes) {
    var mime = requireType(bytes);
    var info = run(mime, bytes, false).info;
    return { mimeType: mime, width: info.width, height: info.height, findings: info.findings };
  }

  function sanitize(bytes) {
    var mime = requireType(bytes);
    var result = run(mime, bytes, true);
    var after = run(mime, result.bytes, false).info;
    return {
      mimeType: mime, width: result.info.width, height: result.info.height,
      findings: after.findings, removed: result.info.findings,
      bytes: result.bytes, fullySanitized: after.findings.length === 0
    };
  }

  function sha256Hex(bytes) {
    return crypto.subtle.digest("SHA-256", bytes).then(function (d) {
      return Array.prototype.map.call(new Uint8Array(d), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    });
  }

  function sha256Base64(hex) {
    var s = "";
    for (var i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
    return btoa(s);
  }

  var exported = { FormatError: FormatError, detectType: detectType, inspect: inspect, sanitize: sanitize, sha256Hex: sha256Hex, sha256Base64: sha256Base64 };
  global.Segmenta = global.Segmenta || {};
  global.Segmenta.image = exported;
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
})(typeof window !== "undefined" ? window : globalThis);
