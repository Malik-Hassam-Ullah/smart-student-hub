const slugifyLib = require('slugify');

function makeSlug(text, fallbackPrefix = 'item') {
  const base = slugifyLib(String(text || ''), {
    lower: true,
    strict: true,
    trim: true,
  });
  if (base) return base;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

async function ensureUniqueSlug(client, table, baseSlug, excludeId = null) {
  let candidate = makeSlug(baseSlug);
  let counter = 1;
  while (counter <= 50) {
    let query = client.from(table).select('id').eq('slug', candidate).limit(1);
    if (excludeId) {
      query = query.neq('id', excludeId);
    }
    const { data } = await query;
    if (!data || data.length === 0) {
      return candidate;
    }
    counter += 1;
    candidate = `${makeSlug(baseSlug)}-${counter}`;
  }
  return `${makeSlug(baseSlug)}-${Date.now().toString(36)}`;
}

module.exports = { makeSlug, ensureUniqueSlug };
