const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type',
  'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, Content-Range, Accept-Ranges',
  'X-Content-Type-Options': 'nosniff'
};
const VIMM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MAX_VIMM_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_VIMM_REDIRECTS = 7;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }
  });
}
function htmlDecode(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}
function readAttributes(tag) {
  const attrs = Object.create(null);
  const re = /([a-z_:][a-z0-9_:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gi;
  let match;
  while ((match = re.exec(String(tag || '')))) {
    attrs[match[1].toLowerCase()] = htmlDecode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}
function findOpeningTag(markup, tagName, id) {
  const re = new RegExp('<' + tagName + '\\b[^>]*>', 'gi');
  let match;
  while ((match = re.exec(markup))) {
    const attrs = readAttributes(match[0]);
    if (String(attrs.id || '').toLowerCase() === String(id).toLowerCase()) {
      return { tag: match[0], attrs, index: match.index, end: re.lastIndex };
    }
  }
  return null;
}
function innerMarkup(markup, tagName, opening) {
  if (!opening) return '';
  const close = markup.toLowerCase().indexOf('</' + tagName.toLowerCase(), opening.end);
  return close < 0 ? '' : markup.slice(opening.end, close);
}
function formInputValue(formMarkup, fieldName) {
  const re = /<input\b[^>]*>/gi;
  let match;
  while ((match = re.exec(formMarkup))) {
    const attrs = readAttributes(match[0]);
    if (String(attrs.name || '').toLowerCase() === fieldName.toLowerCase()) return String(attrs.value || '');
  }
  return '';
}
function selectedVersionValue(markup) {
  const select = findOpeningTag(markup, 'select', 'dl-version');
  if (!select) return '';
  const content = innerMarkup(markup, 'select', select);
  const options = [...content.matchAll(/<option\b[^>]*>/gi)];
  if (!options.length) return '';
  let selected = options.find(option => Object.prototype.hasOwnProperty.call(readAttributes(option[0]), 'selected'));
  if (!selected) selected = options[0];
  return String(readAttributes(selected[0]).value || '');
}
function isVimmUrl(url) {
  return url.protocol === 'https:' &&
    (url.hostname === 'vimm.net' || url.hostname.endsWith('.vimm.net')) &&
    !url.username && !url.password && !url.port;
}
function safeArchiveName(value, id, format) {
  let base = String(value || 'Vimm-' + id)
    .replace(/[\\/]/g, '_')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  if (!base) base = 'Vimm-' + id;
  base = base.replace(/\.(?:7z|zip|iso)$/i, '');
  return base + (format === 'iso' ? '.dec.iso.7z' : '.jb-folder.7z');
}
function responseCookies(headers) {
  let values = [];
  try {
    if (typeof headers.getSetCookie === 'function') values = headers.getSetCookie();
  } catch (_) {}
  if (!values.length) {
    const single = headers.get('Set-Cookie');
    if (single) values = [single];
  }
  return values.map(value => String(value).split(';', 1)[0]).filter(Boolean).join('; ');
}
function mergeCookies(existing, headers) {
  const incoming = responseCookies(headers);
  if (!incoming) return existing;
  return [existing, incoming].filter(Boolean).join('; ');
}
function vimmFailure(reason, status = 502) {
  return json({ error: 'vimm_download_failed', reason }, status);
}

async function vimmDownload(request, params) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD, OPTIONS' });
  }
  const id = String(params.get('vimm') || '').trim();
  const formatRaw = String(params.get('format') || 'folder').toLowerCase();
  if (!/^\d{1,8}$/.test(id)) return json({ error: 'invalid_vimm_id' }, 400);
  if (!['folder', 'iso', '0', '1'].includes(formatRaw)) return json({ error: 'invalid_vimm_format' }, 400);
  const format = formatRaw === 'iso' || formatRaw === '1' ? 'iso' : 'folder';
  const fileName = safeArchiveName(params.get('name'), id, format);
  const pageUrl = 'https://vimm.net/vault/' + id;

  let pageResponse;
  try {
    pageResponse = await fetch(pageUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': VIMM_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://vimm.net/vault/PS3',
        'Cache-Control': 'no-cache'
      }
    });
  } catch (_) {
    return vimmFailure('vimm_item_fetch_failed');
  }
  let finalPageUrl;
  try {
    finalPageUrl = new URL(pageResponse.url || pageUrl);
  } catch (_) {
    await pageResponse.body?.cancel();
    return vimmFailure('vimm_item_redirect_invalid');
  }
  if (!pageResponse.ok || !isVimmUrl(finalPageUrl)) {
    await pageResponse.body?.cancel();
    return vimmFailure('vimm_item_http_' + pageResponse.status, pageResponse.status === 404 ? 404 : 502);
  }

  let html = '';
  try {
    const length = Number(pageResponse.headers.get('Content-Length') || 0);
    if (Number.isFinite(length) && length > MAX_VIMM_PAGE_BYTES) throw Error('page_too_large');
    html = await pageResponse.text();
  } catch (_) {
    return vimmFailure('vimm_item_read_failed');
  }
  if (!html || html.length > MAX_VIMM_PAGE_BYTES) return vimmFailure('vimm_item_invalid');
  if (/cf-chl-|challenge-platform|Just a moment\.\.\./i.test(html)) return vimmFailure('vimm_verification_required', 503);
  if (/Download unavailable/i.test(html)) return vimmFailure('vimm_title_unavailable', 404);

  const form = findOpeningTag(html, 'form', 'dl-form');
  if (!form) return vimmFailure('vimm_download_form_missing');
  const formMarkup = innerMarkup(html, 'form', form);
  const method = String(form.attrs.method || 'GET').toUpperCase();
  if (method !== 'POST') return vimmFailure('vimm_form_method_unsupported');
  let action;
  try {
    action = new URL(form.attrs.action || pageUrl, finalPageUrl);
  } catch (_) {
    return vimmFailure('vimm_form_action_invalid');
  }
  if (!isVimmUrl(action)) return vimmFailure('vimm_form_action_untrusted');

  let mediaId = String(formInputValue(formMarkup, 'mediaId') || '').trim();
  const selectedMediaId = selectedVersionValue(html);
  if (/^\d{1,8}$/.test(selectedMediaId)) mediaId = selectedMediaId;
  const token = String(formInputValue(formMarkup, 'token') || '').trim();
  if (!/^\d{1,8}$/.test(mediaId) || !/^[A-Za-z0-9+/=_-]{20,512}$/.test(token)) {
    return vimmFailure('vimm_form_credentials_invalid');
  }

  const postBody = new URLSearchParams({ mediaId, alt: format === 'iso' ? '1' : '0', token }).toString();
  let cookieJar = responseCookies(pageResponse.headers);
  const headers = new Headers({
    'User-Agent': VIMM_UA,
    'Accept': '*/*',
    'Origin': 'https://vimm.net',
    'Referer': pageUrl,
    'Content-Type': 'application/x-www-form-urlencoded'
  });
  if (cookieJar) headers.set('Cookie', cookieJar);

  const range = request.headers.get('Range');
  let currentUrl = action;
  let methodNow = 'POST';
  let bodyNow = postBody;
  let upstreamResponse = null;

  for (let hop = 0; hop <= MAX_VIMM_REDIRECTS; hop++) {
    if (methodNow === 'GET' && range) headers.set('Range', range);
    try {
      upstreamResponse = await fetch(currentUrl.href, {
        method: methodNow,
        headers,
        body: methodNow === 'GET' || methodNow === 'HEAD' ? undefined : bodyNow,
        redirect: 'manual'
      });
    } catch (_) {
      return vimmFailure('vimm_post_or_stream_failed');
    }
    cookieJar = mergeCookies(cookieJar, upstreamResponse.headers);
    if (cookieJar) headers.set('Cookie', cookieJar);

    if ([301, 302, 303, 307, 308].includes(upstreamResponse.status)) {
      const location = upstreamResponse.headers.get('Location');
      await upstreamResponse.body?.cancel();
      if (!location || hop === MAX_VIMM_REDIRECTS) return vimmFailure('vimm_redirect_invalid');
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch (_) {
        return vimmFailure('vimm_redirect_invalid');
      }
      if (!isVimmUrl(nextUrl)) return vimmFailure('vimm_redirect_untrusted');
      if (methodNow === 'POST' && [301, 302, 303].includes(upstreamResponse.status)) {
        methodNow = request.method === 'HEAD' ? 'HEAD' : 'GET';
        bodyNow = null;
        headers.delete('Content-Type');
        headers.delete('Origin');
      }
      headers.set('Referer', currentUrl.href);
      currentUrl = nextUrl;
      continue;
    }
    break;
  }

  if (!upstreamResponse) return vimmFailure('vimm_empty_response');
  if (![200, 206].includes(upstreamResponse.status)) {
    await upstreamResponse.body?.cancel();
    return vimmFailure('vimm_download_http_' + upstreamResponse.status, upstreamResponse.status === 404 ? 404 : 502);
  }
  const contentType = String(upstreamResponse.headers.get('Content-Type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    await upstreamResponse.body?.cancel();
    return vimmFailure('vimm_returned_non_file_response');
  }

  const out = new Headers(CORS);
  out.set('Content-Type', 'application/octet-stream');
  out.set('Content-Disposition', 'attachment; filename="' + fileName + '"');
  out.set('Cache-Control', 'no-store, no-transform');
  for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const value = upstreamResponse.headers.get(name);
    if (value) out.set(name, value);
  }
  if (request.method === 'HEAD') {
    await upstreamResponse.body?.cancel();
    return new Response(null, { status: upstreamResponse.status, headers: out });
  }
  return new Response(upstreamResponse.body, { status: upstreamResponse.status, headers: out });
}

export default {
  async fetch(request) {
    const params = new URL(request.url).searchParams;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (params.has('vimm')) {
      return vimmDownload(request, params);
    }

    let target = params.get('url');
    const name = params.get('name');
    if (!target || !name) return new Response('Missing params', { status: 400 });

    if (target.includes('dropbox.com') && target.includes('dl=0')) {
      target = target.replace('dl=0', 'dl=1');
    }

    const rangeHeader = request.headers.get('Range');
    const response = await fetch(target, {
      redirect: 'follow',
      headers: {
        'Range': rangeHeader || '',
        'User-Agent': VIMM_UA
      }
    });
    const newHeaders = new Headers(response.headers);
    newHeaders.set('Content-Type', 'application/octet-stream');
    newHeaders.set('Content-Disposition', 'attachment; filename="' + String(name).replace(/["\r\n\\/]/g, '_') + '"');
    newHeaders.set('X-Content-Type-Options', 'nosniff');
    newHeaders.set('Access-Control-Allow-Origin', '*');
    newHeaders.set('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    return new Response(response.body, { status: response.status, headers: newHeaders });
  }
};
