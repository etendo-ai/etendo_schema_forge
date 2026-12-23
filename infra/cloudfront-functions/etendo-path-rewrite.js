// CloudFront Function: viewer-request path rewrite for Etendo MCP / OAuth2.
//
// The SPA advertises clean, root-level URLs in its .well-known discovery docs
// (served by S3):
//   resource:              https://<host>/mcp
//   authorization_endpoint: https://<host>/authorize   (React Router, SPA route)
//   token_endpoint:         https://<host>/oauth2/token
//   registration_endpoint:  https://<host>/oauth2/register
//
// The backend (Etendo + NEO Headless) exposes them under the Tomcat context
// path `/etendo`:
//   /etendo/sws/mcp
//   /etendo/oauth2/*
//
// This function runs at viewer-request on the CloudFront behaviors attached to
// `/mcp` and `/oauth2/*`, rewriting the URI before it reaches the ALB origin so
// MCP clients and OAuth2 clients can use the short, context-agnostic URLs.
// `/authorize` is not rewritten here — it is an SPA route served by S3 fallback
// and handled by React Router client-side.
//
// Deploy with `aws cloudfront create-function` / `update-function`.

// ETP-6790: the public host must also refuse the backoffice login surface
// (/etendo/security/* and /etendo/sws/login); the backoffice host, which is IP
// restricted and does not go through this distribution, keeps serving it. So the
// same function is attached to the `/etendo/*` behavior, and the check runs both
// before and after the rewrite: `/oauth2/..;/security/Login` only turns into a
// login path once it is under /etendo and Tomcat normalizes it.
//
// The check only decides whether to refuse; a request that is let through is
// forwarded exactly as before. It reads the path the way Tomcat may read it
// (";" path parameters dropped before and after decoding, "//" collapsed, "."
// and ".." resolved) and is deliberately stricter: any letter case, backslashes
// and repeated percent-encoding are refused too.

var MAX_DECODE_ROUNDS = 3;

function stripPathParameters(path) {
  return path.replace(/;[^\/]*/g, '');
}

function percentDecode(path) {
  return path.replace(/%([0-9a-fA-F]{2})/g, function (match, hex) {
    return String.fromCharCode(parseInt(hex, 16));
  });
}

function normalizePath(path) {
  var parts = path.toLowerCase().replace(/\\/g, '/').split('/');
  var kept = [];
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === '..') {
      kept.pop();
    } else if (parts[i] !== '' && parts[i] !== '.') {
      kept.push(parts[i]);
    }
  }
  return '/' + kept.join('/') + '/';
}

function isBackofficeLoginPath(uri) {
  var readings = [uri];
  for (var round = 0; round <= MAX_DECODE_ROUNDS; round++) {
    var decoded = [];
    for (var i = 0; i < readings.length; i++) {
      var variants = [readings[i], stripPathParameters(readings[i])];
      for (var j = 0; j < variants.length; j++) {
        var path = normalizePath(variants[j]);
        if (path.indexOf('/etendo/security/') === 0 || path.indexOf('/etendo/sws/login/') === 0) {
          return true;
        }
        var next = percentDecode(variants[j]);
        if (next !== variants[j] && decoded.indexOf(next) === -1) {
          decoded.push(next);
        }
      }
    }
    readings = decoded;
  }
  return false;
}

function rewritePath(uri) {
  // /mcp  or  /mcp/anything  → /etendo/sws/mcp(/anything)
  if (uri === '/mcp' || uri.indexOf('/mcp/') === 0) {
    return '/etendo/sws' + uri;
  }

  // /oauth2/*  → /etendo/oauth2/*
  if (uri.indexOf('/oauth2/') === 0) {
    return '/etendo' + uri;
  }

  return uri;
}

function handler(event) {
  var request = event.request;
  var rewritten = rewritePath(request.uri);

  if (isBackofficeLoginPath(request.uri) || isBackofficeLoginPath(rewritten)) {
    return { statusCode: 404, statusDescription: 'Not Found' };
  }

  request.uri = rewritten;
  return request;
}
