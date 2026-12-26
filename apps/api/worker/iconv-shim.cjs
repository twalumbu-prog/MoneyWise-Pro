// Workers have TextDecoder built in, so body-parser does not need the real iconv-lite.
exports.encodingExists = (e) => { try { new TextDecoder(e); return true; } catch { return false; } };
exports.decode = (buf, enc) => new TextDecoder(enc || 'utf-8').decode(buf);
exports.encode = (s) => Buffer.from(new TextEncoder().encode(s));
exports.getDecoder = (enc) => {
  const d = new TextDecoder(enc || 'utf-8');
  return { write: (buf) => d.decode(buf, { stream: true }), end: () => { const r = d.decode(); return r || undefined; } };
};
