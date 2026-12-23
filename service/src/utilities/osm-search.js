const crypto = require('crypto');
const { performance } = require('node:perf_hooks');
const request = require('superagent');
const { toFeatures } = require('./osm-geometry');
const { normalizeArea } = require('./osm-area');

const ATTRIBUTION = '© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright';
// Public operators require an identifiable application, not a generic HTTP client.
// Do not include usernames, event names, credentials or installation identifiers.
const USER_AGENT = 'MAGE-OSM-Search (+https://github.com/ngageoint/mage-server)';
const TTL = 10 * 60 * 1000;
const MAX_DEGREES = 5;
const MAX_AREA_KM2 = 100000;
const SEARCH_DEADLINE_MS = 25000;
const RESPONSE_TIMEOUT_MS = 22000;
const RETRY_DELAY_MS = 750;
const GATEWAY_STATUSES = [502, 503, 504];
const DEFAULT_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const aliases = {
  hospital: 'amenity=hospital', school: 'amenity=school', restaurant: 'amenity=restaurant',
  cafe: 'amenity=cafe', pharmacy: 'amenity=pharmacy', fire_station: 'amenity=fire_station',
  police: 'amenity=police', drinking_water: 'amenity=drinking_water', supermarket: 'shop=supermarket'
};
function fail(status, message) { const error = new Error(message); error.status = status; throw error; }

function retryAfterMs(value, now) {
  if (typeof value !== 'string') return;
  const time = value.trim();
  if (/^\d+$/.test(time)) {
    // Avoid overflow even if a provider supplies an extremely long delay.
    return Math.min(Number(time) * 1000, Number.MAX_SAFE_INTEGER - now);
  }
  if (!/GMT$/i.test(time)) return;
  const date = Date.parse(time);
  if (Number.isFinite(date)) return Math.max(0, date - now);
}

function providerFailure(error) {
  const status = Number(error.status || error.statusCode);
  const kind = GATEWAY_STATUSES.includes(status) ? 'gateway'
    : status === 429 ? 'throttled'
    : error.osmKind || (error.timeout || error.code === 'ETIMEDOUT' ? 'network-timeout' : 'connection');
  // Discard the transport error, which can contain URL, query and response body.
  return { kind, status: status >= 300 && status <= 599 ? status : undefined };
}

function buildQuery(input) {
  if (!input || typeof input.search !== 'string') fail(400, 'Enter a keyword or key=value tag.');
  const drawnArea = normalizeArea(input.area);
  const bounds = drawnArea ? drawnArea.bounds : input.bounds;
  if (!bounds || !['south', 'west', 'north', 'east'].every(k => typeof bounds[k] === 'number' && Number.isFinite(bounds[k]))) {
    fail(400, 'Provide finite numeric map bounds.');
  }
  const { south, west, north, east } = bounds;
  if (south < -85 || north > 85 || west < -180 || east > 180 || south >= north || west >= east) {
    fail(400, 'Invalid bounds. Areas crossing the date line or poles are not supported.');
  }
  const area = (north - south) * (east - west) * 111.32 * 111.32 * Math.cos((north + south) * Math.PI / 360);
  if (north - south > MAX_DEGREES || east - west > MAX_DEGREES || area > MAX_AREA_KM2) {
    fail(422, `Search up to ${MAX_DEGREES}° per side and ${MAX_AREA_KM2.toLocaleString('en-US')} km². Zoom in slightly or use a smaller area.`);
  }
  let search = input.search.trim();
  if (!search || search.length > 64) fail(400, 'Use 1–64 characters.');
  const alias = search.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(aliases, alias)) search = aliases[alias];
  let filter;
  if (/^[a-zA-Z0-9_:]{1,40}=\*$/.test(search)) {
    filter = `[${JSON.stringify(search.slice(0, -2))}]`;
  } else if (search.includes('=')) {
    const match = /^([a-zA-Z0-9_:]{1,40})=([a-zA-Z0-9_: .\/-]{1,60})$/.exec(search);
    if (!match) fail(400, 'Use a simple literal tag such as amenity=hospital; query syntax is not allowed.');
    filter = `[${JSON.stringify(match[1])}=${JSON.stringify(match[2])}]`;
  } else {
    if (!/^[\p{L}\p{N} _:-]+$/u.test(search)) fail(400, 'Use a simple keyword, tag key, or key=value tag.');
    // Presence of a tag key is explicit via a trailing =*; words search names.
    filter = `["name"~${JSON.stringify(search)},i]`;
  }
  // No rounding: even tiny visible extents retain their exact coordinates.
  return `[out:json][timeout:20][maxsize:8388608];nwr${filter}${drawnArea ? drawnArea.filter : `(${south},${west},${north},${east})`};out geom 501;`;
}

class OsmSearch {
  constructor(options = {}) {
    const customEndpoint = options.endpoint || process.env.MAGE_OVERPASS_URL;
    // Never send a private/custom provider's queries to a public fallback.
    this.endpoints = customEndpoint ? [customEndpoint] : DEFAULT_ENDPOINTS;
    this.endpoint = this.endpoints[0];
    for (const endpoint of this.endpoints) {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('MAGE_OVERPASS_URL must be an HTTPS URL without credentials.');
    }
    this.transport = options.transport || (async (endpoint, query, timeout) => {
      const response = await request.post(endpoint).set('User-Agent', USER_AGENT).redirects(0)
        .type('form').send({ data: query }).timeout(timeout)
        // Parse only successful responses as JSON. Gateways and rate limiters
        // can return HTML even when they advertise application/json.
        .maxResponseSize(6 * 1024 * 1024).accept('json').buffer(true).parse(request.parse.text);
      try { return JSON.parse(response.text); } catch { return null; }
    });
    this.wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.fetch = options.fetch || (query => this.fetchAvailable(query));
    this.now = options.now || Date.now;
    this.elapsedNow = options.elapsedNow || (() => performance.now());
    this.cooldowns = new Map();
    this.entries = new Map();
    this.users = new Map();
    this.active = 0;
    this.exports = 0;
  }

  async fetchAvailable(query) {
    const deadline = this.elapsedNow() + SEARCH_DEADLINE_MS;
    let last;
    const retryEndpoint = this.endpoints[0];
    // All attempts and backoff share one budget. Don't start another query if
    // it won't have the normal response window in which to finish.
    for (const [attempt, endpoint] of [...this.endpoints, retryEndpoint].entries()) {
      const retry = attempt === this.endpoints.length;
      if (retry && !(['gateway', 'throttled', 'network-timeout'].includes(last?.kind) || last?.status === 500)) break;
      const cooldown = this.cooldowns.get(endpoint);
      if (cooldown && cooldown.until > this.now()) {
        const delay = cooldown.until - this.now();
        last = cooldown.failure;
        // Don't make a new search wait on a cooling provider. For an ongoing
        // retry, only wait if the provider delay still leaves a full attempt.
        if (!retry || delay + RESPONSE_TIMEOUT_MS > deadline - this.elapsedNow()) continue;
        await this.wait(Math.max(RETRY_DELAY_MS, delay));
        if (cooldown.until > this.now()) continue;
      } else if (retry) {
        if (RETRY_DELAY_MS + RESPONSE_TIMEOUT_MS > deadline - this.elapsedNow()) break;
        await this.wait(RETRY_DELAY_MS);
      }
      // Another user may have received Retry-After while this attempt waited.
      const latest = this.cooldowns.get(endpoint);
      if (latest && latest.until > this.now()) { last = latest.failure; continue; }
      const remaining = Math.floor(deadline - this.elapsedNow());
      if (remaining < RESPONSE_TIMEOUT_MS) break;
      try {
        const data = await this.transport(endpoint, query, { response: RESPONSE_TIMEOUT_MS, deadline: remaining });
        if (!data || data.remark || !Array.isArray(data.elements)) {
          const error = new Error('Incomplete provider response');
          error.osmKind = /timed?\s*out|timeout/i.test(String(data?.remark || '')) ? 'query-timeout' : 'incomplete';
          throw error;
        }
        return data;
      } catch (error) {
        last = providerFailure(error);
        const now = this.now();
        const guidance = retryAfterMs(error.response?.headers?.['retry-after'], now);
        const cooldownMs = last.kind === 'throttled' ? (guidance ?? 60000) : last.status === 503 ? guidance : undefined;
        if (cooldownMs > 0 && now + cooldownMs > (this.cooldowns.get(endpoint)?.until ?? 0)) {
          this.cooldowns.set(endpoint, { until: now + cooldownMs, failure: last });
        }
        // Invalid queries and authentication failures are not provider outages.
        if ([400, 401, 403].includes(last.status) || last.kind === 'query-timeout') break;
      }
    }
    const error = new Error('No configured Overpass provider completed the request');
    error.osmKind = last?.kind;
    error.upstreamStatus = last?.status;
    throw error;
  }

  prune() {
    const now = this.now();
    for (const [id, entry] of this.entries) if (entry.expiry <= now) this.entries.delete(id);
    for (const [id, time] of this.users) if (time + 60000 <= now) this.users.delete(id);
  }

  async search(userId, input) {
    const query = buildQuery(input);
    this.prune();
    const now = this.now();
    if (this.users.has(userId) && this.users.get(userId) + 5000 > now) fail(429, 'Wait five seconds between searches.');
    if (this.users.size >= 1000 && !this.users.has(userId)) fail(503, 'Search is busy. Try again shortly.');
    this.users.set(userId, now);
    // Cache exact user-owned searches only; bounds are never quantized.
    const cached = [...this.entries.values()].find(e => e.userId === userId && e.query === query);
    if (cached) {
      // Keep recently reused searches; capacity is not an availability limit.
      this.entries.delete(cached.result.searchId);
      this.entries.set(cached.result.searchId, cached);
      return cached.result;
    }
    if (this.active >= 2) fail(503, 'Search is busy. Try again shortly.');
    this.active++;
    try {
      let data;
      try { data = await this.fetch(query); }
      catch (error) {
        if (error.osmKind === 'gateway') {
          const status = error.upstreamStatus;
          const problem = status === 504 ? 'gateway timed out' : 'service or gateway is unavailable';
          fail(status, `The Overpass provider ${problem} (HTTP ${status}). Wait and retry; if it persists, ask your administrator to check the configured provider.`);
        }
        if (error.osmKind === 'query-timeout') fail(504, 'Overpass reported that the query timed out. Try a smaller area or a more specific tag, then retry.');
        if (error.osmKind === 'network-timeout') fail(504, 'MAGE did not receive a complete response from Overpass in time. Retry later; if it persists, ask your administrator to check the provider connection.');
        if (error.osmKind === 'throttled') fail(503, 'The Overpass provider is rate-limited. Wait before retrying, or ask your administrator if it persists.');
        if (error.upstreamStatus) fail(502, `The OSM provider rejected the request (HTTP ${error.upstreamStatus}). Retry later; if this persists, ask your administrator to check outbound access and the configured Overpass provider.`);
        if (error.osmKind === 'incomplete') fail(502, 'The Overpass provider returned incomplete data. Retry later.');
        fail(502, 'Unable to connect to an OSM search provider. Check the server’s internet access or configured Overpass provider, then retry.');
      }
      if (!data || data.remark || !Array.isArray(data.elements)) fail(502, 'Overpass returned incomplete or invalid data. Try a smaller area.');
      if (data.elements.length > 500) fail(422, 'More than 500 results. Zoom in or use a more specific tag.');
      const converted = toFeatures(data.elements, ATTRIBUTION);
      const searchId = crypto.randomBytes(24).toString('hex');
      const expiry = this.now() + TTL;
      const result = { searchId, type: 'FeatureCollection', ...converted, attribution: ATTRIBUTION,
        expiresAt: new Date(expiry).toISOString() };
      // Evict least recently used results, including at concurrent completions,
      // instead of refusing ordinary searches until the ten-minute TTL elapses.
      while (this.entries.size >= 20) this.entries.delete(this.entries.keys().next().value);
      this.entries.set(searchId, { userId, query, expiry, result });
      return result;
    } finally { this.active--; }
  }

  selected(userId, input) {
    this.prune();
    const entry = input && this.entries.get(input.searchId);
    if (!entry || entry.userId !== userId) fail(410, 'Search expired or is unavailable. Search the map again.');
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 ||
      input.ids.some(id => typeof id !== 'string') || new Set(input.ids).size !== input.ids.length) {
      fail(400, 'Select 1–500 unique search results.');
    }
    const selected = entry.result.features.filter(f => input.ids.includes(f.id));
    if (selected.length !== input.ids.length) fail(400, 'Selection contains a result not in this search.');
    return selected;
  }
}

module.exports = { OsmSearch, buildQuery, ATTRIBUTION, fail, MAX_DEGREES, MAX_AREA_KM2 };
