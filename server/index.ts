// Section 3 of RFC 9112 recommends supporting at least 8000 bytes of the
// request line, so that seems like a sufficient URL size limit.
const MAX_REQUEST_URL_LENGTH = 8000;

const DEFAULT_WEIGHT = 1;

/**
 * Matches any valid percent encoding that `URLSearchParams` can't produce.
 *
 * This is the inverse of the `application/x-www-form-urlencoded` percent-encode
 * set defined by the WHATWG URL Standard.
 */
const USELESS_PERCENT_ENCODING = /%(?:2[ade]|3\d|[46][1-9a-f]|5[\daf]|7[\da])/i;

const CORS_HEADERS = {
  // Use permissive CORS headers to pass CORS burden to the redirect location.
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Origin": "*",
};

function error(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export default {
  fetch(request): Response {
    // Other request methods are generally sent from clients that can implement
    // their own randomization logic. They don't need this service and may cause
    // excessive automated traffic, so there's little reason to allow them.
    if (request.method !== "GET" && request.method !== "HEAD") {
      const headers = { Allow: "GET, HEAD, OPTIONS" };

      if (request.method !== "OPTIONS") {
        return new Response(null, { status: 405, headers });
      }

      Object.assign(headers, CORS_HEADERS, {
        "Access-Control-Max-Age": "86400",
      });

      return new Response(null, { status: 204, headers });
    }

    try {
      return redirect(request);
    } catch (error) {
      if (error instanceof Response) {
        return error;
      }

      throw error;
    }
  },
} satisfies ExportedHandler<Env>;

function redirect(request: Request): Response {
  // These URLs can get very long, so limiting them mitigates potential
  // interoperability issues.
  if (request.url.length > MAX_REQUEST_URL_LENGTH) {
    throw error(
      413,
      `The request URL must not exceed ${MAX_REQUEST_URL_LENGTH} characters`,
    );
  }

  const requestUrl = new URL(request.url);

  // Let people strip off the end of the URL to reach the homepage.
  if (requestUrl.searchParams.size === 0) {
    return new Response(null, {
      status: 308,
      headers: { Location: "/" },
    });
  }

  // This service is intended for randomized redirects, not deterministic
  // redirects. Deterministic redirect services (especially link shorteners)
  // are far more likely to be abused for phishing.
  if (requestUrl.searchParams.size < 2) {
    throw error(400, "At least 2 locations are required");
  }

  // Prevent phishers from obfuscating locations with excessive percent
  // encoding, like `%65%78%61%6D%70%6C%65%2E%63%6F%6D` instead of
  // `example.com`.
  if (USELESS_PERCENT_ENCODING.test(requestUrl.search)) {
    throw error(400, "The URL query must not be excessively percent-encoded");
  }

  const weightsByUrl = new Map<string, number>();
  let totalWeight = 0;

  let previousLocation: string | undefined;
  let previousPrefix: string | undefined;

  for (const [queryKey, queryValue] of requestUrl.searchParams) {
    const { normalizedUrl, location, prefix } = getLocationAndPrefix(
      queryKey,
      previousLocation,
      previousPrefix,
    );

    previousLocation = location;
    previousPrefix = prefix;

    // Duplicates usually result from user error and would bypass the minimum
    // location count requirement.
    if (weightsByUrl.has(normalizedUrl.href)) {
      throw error(400, "A location must not be duplicated");
    }

    const weight = parseWeight(queryValue);

    weightsByUrl.set(normalizedUrl.href, weight);
    totalWeight += weight;
  }

  let remainingWeight = Math.floor(Math.random() * totalWeight);

  for (const [url, weight] of weightsByUrl) {
    if (remainingWeight >= weight) {
      remainingWeight -= weight;
      continue;
    }

    return new Response(null, {
      status: 307,
      headers: {
        Location: url,
        ...CORS_HEADERS,
      },
    });
  }

  throw error(500, "Internal error: entered unreachable code");
}

interface LocationAndPrefix {
  normalizedUrl: URL;
  location: string;
  prefix: string | undefined;
}

function getLocationAndPrefix(
  queryKey: string,
  previousLocation: string | undefined,
  previousPrefix: string | undefined,
): LocationAndPrefix {
  const queryKeySpaceIndex = queryKey.indexOf(" ");

  let location = queryKey.slice(queryKeySpaceIndex + 1);
  let prefix: string | undefined;

  if (queryKeySpaceIndex !== -1) {
    const prefixLengthString = queryKey.slice(0, queryKeySpaceIndex);

    prefix = getLocationPrefix(
      prefixLengthString,
      previousLocation,
      previousPrefix,
    );

    location = prefix + location;
  }

  return {
    normalizedUrl: parseLocation(location),
    location,
    prefix,
  };
}

function getLocationPrefix(
  prefixLengthString: string,
  previousLocation: string | undefined,
  previousPrefix: string | undefined,
): string {
  if (previousLocation === undefined) {
    throw error(400, "The first location cannot be prefixed by a previous one");
  }

  const prefixLength = parseLocationPrefixLength(prefixLengthString);

  if (prefixLength === undefined) {
    if (previousPrefix === undefined) {
      throw error(
        400,
        "A location prefix's length must not be omitted when the previous location isn't prefixed",
      );
    }

    return previousPrefix;
  }

  if (prefixLength > previousLocation.length) {
    throw error(
      400,
      "A location's prefix length must not exceed the length of the previous location",
    );
  }

  return previousLocation.slice(0, prefixLength);
}

function parseLocationPrefixLength(
  prefixLengthString: string,
): number | undefined {
  if (prefixLengthString === "") {
    return undefined;
  }

  if (!/^[1-9]\d{0,3}$/.test(prefixLengthString)) {
    throw error(
      400,
      "A location's prefix length must be an integer 1 to 9999 if present (no leading zeros)",
    );
  }

  return Number.parseInt(prefixLengthString);
}

function parseLocation(location: string): URL {
  // Omitting `https://` saves characters towards the URL size limit.
  const rawUrl = "https://" + location;

  let normalizedUrl: URL;
  try {
    normalizedUrl = new URL(rawUrl);
  } catch {
    throw error(400, "A location must be a valid URL (omitting 'https://')");
  }

  // Requiring normalized URLs makes the service more secure and
  // future-proof since JavaScript's URL parser accepts some URLs that are
  // technically invalid, such as `https:////example.com`.
  if (rawUrl !== normalizedUrl.href) {
    throw error(
      400,
      "A location must be a valid, normalized URL (omitting 'https://')",
    );
  }

  // Credentials make phishing easier, allowing custom text before a domain
  // such as `https://example.com:urgent-document.pdf@evil.com/`, which just
  // redirects to `https://evil.com/`.
  if (normalizedUrl.username || normalizedUrl.password) {
    throw error(400, "A location must not contain credentials");
  }

  return normalizedUrl;
}

function parseWeight(queryValue: string): number {
  if (queryValue === "") {
    return DEFAULT_WEIGHT;
  }

  if (!/^[1-9]\d{0,2}$/.test(queryValue)) {
    throw error(
      400,
      "A weight must be an integer 1 to 999 if set (no leading zeros)",
    );
  }

  return Number.parseInt(queryValue);
}
