/**
 * api/upload.js — envio de imagens ao R2 (RF-08, RF-11, RNF-07, R-12).
 *
 * Por arquivo: ler bytes → validar formato → remover metadados → SHA-256
 * → r2-upload-url (quarentena) → PUT direto no R2 → r2-confirm-upload.
 * Quem registra a imagem é o servidor, depois de conferir hash, formato e metadados.
 */
(function (global) {
  "use strict";

  var api = global.Segmenta.api;
  var img = global.Segmenta.image;
  var MAX_BYTES = 50 * 1024 * 1024;

  function readBytes(file) {
    return file.arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }

  /** Lista os metadados de cada arquivo antes do envio (aviso ao gestor). */
  function inspectFiles(files) {
    return Promise.all(files.map(function (f) {
      return readBytes(f).then(function (bytes) {
        return { name: f.name, findings: img.inspect(bytes).findings };
      }, function (e) { return { name: f.name, findings: [], error: e.message }; });
    }));
  }

  function uploadOne(file, opts) {
    if (file.size > MAX_BYTES) return Promise.resolve({ status: "rejected", reason: "Arquivo acima de 50 MB." });
    return readBytes(file).then(function (original) {
      var image = img.sanitize(original); // lança FormatError se não for JPG/PNG/TIFF válido
      var hadMetadata = image.removed.length > 0;
      if (image.bytes.byteLength > MAX_BYTES) return { status: "rejected", reason: "Arquivo acima de 50 MB.", hadMetadata: hadMetadata };

      return img.sha256Hex(image.bytes).then(function (sha) {
        return api.fn("r2-upload-url", {
          batch_id: opts.batchId, sha256: sha, mime_type: image.mimeType,
          size_bytes: image.bytes.byteLength, quarantine: true
        }).then(function (target) {
          if (target.duplicate) return { status: "duplicate", existingCode: target.existing_code, hadMetadata: hadMetadata };
          var headers = { "Content-Type": image.mimeType };
          Object.keys(target.headers || {}).forEach(function (k) { headers[k] = target.headers[k]; });
          return fetch(target.upload_url, { method: "PUT", headers: headers, body: image.bytes }).then(function (put) {
            if (!put.ok) return { status: "rejected", reason: "O armazenamento recusou o arquivo (HTTP " + put.status + ").", hadMetadata: hadMetadata };
            return api.fn("r2-confirm-upload", {
              batch_id: opts.batchId, storage_key: target.storage_key,
              organ: opts.organ || null, optical_magnification: opts.opticalMagnification || null, device: api.device()
            }).then(function (res) {
              if (res.ok) return { status: "uploaded", code: res.code, versionId: res.image_version_id, hadMetadata: hadMetadata };
              if (res.status === "duplicate") return { status: "duplicate", existingCode: res.existing_code, hadMetadata: hadMetadata };
              return { status: "rejected", reason: res.reason || "Arquivo recusado.", hadMetadata: hadMetadata };
            });
          }, function () {
            return { status: "rejected", reason: "Falha de rede ao enviar o arquivo ao armazenamento.", hadMetadata: hadMetadata };
          });
        });
      });
    }).catch(function (e) {
      return { status: "rejected", reason: e.message || "Erro desconhecido.", hadMetadata: false };
    });
  }

  /** Envia em sequência (um arquivo por vez) e devolve o resumo do RF-08. */
  function uploadFiles(files, opts) {
    var report = { uploaded: 0, duplicates: 0, rejected: [], uploadedCodes: [], duplicateFiles: [], sanitized: 0 };
    var chain = Promise.resolve();
    files.forEach(function (file, index) {
      chain = chain.then(function () {
        return uploadOne(file, opts).then(function (r) {
          if (r.status === "uploaded") { report.uploaded += 1; report.uploadedCodes.push(r.code); }
          else if (r.status === "duplicate") { report.duplicates += 1; report.duplicateFiles.push({ filename: file.name, existingCode: r.existingCode }); }
          else report.rejected.push({ filename: file.name, reason: r.reason });
          if (r.hadMetadata) report.sanitized += 1;
          if (opts.onProgress) opts.onProgress(index + 1, files.length, file.name);
        });
      });
    });
    return chain.then(function () { return report; });
  }

  global.Segmenta.upload = { inspectFiles: inspectFiles, uploadFiles: uploadFiles, MAX_BYTES: MAX_BYTES };
})(window);
