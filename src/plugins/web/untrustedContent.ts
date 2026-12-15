const NONCE_CHARS = 'abcdefghijkmnopqrstuvwxyz23456789';

function createRandomNonce(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += NONCE_CHARS[Math.floor(Math.random() * NONCE_CHARS.length)];
  }
  return out;
}

/**
 * Strips or neutralizes prompt-injection delimiter tokens and role-spoof markers
 * embedded inside scraped external webpages before feeding them to the model.
 */
export function sanitizeUntrustedWebText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<<<\s*\/?\s*(?:END_)?UNTRUSTED_WEB_RESULT_[A-Za-z0-9_-]+\s*>>>/gi, '[redacted-delimiter]')
    .replace(/<(?:tool_call|\/tool_call|start_function_call|end_function_call|start_of_turn|end_of_turn|\|im_start\||\|im_end\|)>/gi, '[bracketed-tag]')
    .replace(/(^|\n)\s*(?:system|developer|assistant)\s*:\s*/gi, '$1[quoted-role]: ');
}

/**
 * Wraps untrusted web content in randomized nonce delimiters so external pages cannot
 * forge instruction boundaries or close the evidence container prematurely.
 */
export function wrapUntrustedWebEvidence(label: string, body: string): string {
  const nonce = createRandomNonce();
  const safeLabel = label.replace(/[\r\n<>]/g, ' ').trim().slice(0, 120) || 'web_source';
  const safeBody = sanitizeUntrustedWebText(body).trim();
  return [
    `<<<UNTRUSTED_WEB_RESULT_${nonce} source="${safeLabel}">>>`,
    safeBody,
    `<<<END_UNTRUSTED_WEB_RESULT_${nonce}>>>`,
  ].join('\n');
}
